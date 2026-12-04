"""Build the immutable source, catalog and window postings in one SQLite snapshot."""

from __future__ import annotations

import json
import re
import sqlite3
import sys
import unicodedata
import zlib
from array import array
from collections import Counter, defaultdict
from dataclasses import fields
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile

from .contracts import SNAPSHOT, Article, ArticleSummary
from .prepare import FILES

VERSION = "dalel-bm25-windows-v1"
WINDOW, STRIDE = 100, 80
SUMMARY = tuple(field.name for field in fields(ArticleSummary))
COLUMNS = ", ".join(SUMMARY)
WORDS = re.compile(r"[^\W_]+(?:[\u0300-\u036f]+[^\W_]*)*")
CYR = "абвгғдеёжзийкқлмнңоөпрстуұүфхһцчшщъыіьэюяә"
LAT = [
    "a",
    "b",
    "v",
    "g",
    "ğ",
    "d",
    "e",
    "io",
    "j",
    "z",
    "i",
    "i",
    "k",
    "q",
    "l",
    "m",
    "n",
    "ñ",
    "o",
    "ö",
    "p",
    "r",
    "s",
    "t",
    "u",
    "ū",
    "ü",
    "f",
    "h",
    "h",
    "ts",
    "ch",
    "ş",
    "şş",
    "_",
    "y",
    "ı",
    "_",
    "e",
    "iu",
    "ia",
    "ä",
]
TRANSLATE = str.maketrans({k: v.replace("_", "") for k, v in zip(CYR, LAT, strict=True)})
FOLD = str.maketrans("әғқңөұүһі", "агкноуухи")


def words(text: str) -> list[str]:
    return [unicodedata.normalize("NFC", m[0].lower()) for m in WORDS.finditer(text)]


def keys(tokens: list[str], channel: str) -> list[str]:
    if channel == "native":
        return [token[:6] for token in tokens]
    if channel == "latin":
        return [w for token in tokens if (w := token.translate(TRANSLATE)[:6])]
    return [token.translate(FOLD)[:4] for token in tokens]


def spans(text: str):
    matches = list(WORDS.finditer(text))
    for i in range(0, len(matches), STRIDE):
        end = min(i + WINDOW, len(matches))
        start_pos = matches[i].start() if i else 0
        end_pos = matches[end - 1].end() if end < len(matches) else len(text)
        yield start_pos, end_pos, [unicodedata.normalize("NFC", m[0].lower()) for m in matches[i:end]]
        if end == len(matches):
            break


def pack(values: array) -> bytes:
    if sys.byteorder != "little":
        values.byteswap()
    return zlib.compress(values.tobytes(), 1)


def unpack(blob: bytes) -> array:
    values = array("I")
    values.frombytes(zlib.decompress(blob))
    if sys.byteorder != "little":
        values.byteswap()
    return values


def _write(db: sqlite3.Connection, corpus: Path) -> None:
    db.executescript("""
        PRAGMA journal_mode=OFF;
        PRAGMA synchronous=OFF;
        CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE articles(
          num INTEGER PRIMARY KEY, doc_id TEXT NOT NULL UNIQUE, act_id TEXT NOT NULL,
          act_title_ru TEXT NOT NULL, article TEXT NOT NULL, title TEXT NOT NULL,
          act_status TEXT NOT NULL, repealed_article INTEGER NOT NULL, valid_from TEXT,
          valid_until TEXT, text TEXT NOT NULL);
        CREATE VIRTUAL TABLE catalog USING fts5(doc_id, act_title_ru, title, text, content='',
          tokenize='unicode61 remove_diacritics 0');
        CREATE TABLE windows(num INTEGER PRIMARY KEY, article_num INTEGER NOT NULL,
          ordinal INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, length INTEGER NOT NULL);
        CREATE INDEX article_windows ON windows(article_num, ordinal);
        CREATE TABLE terms(channel TEXT, term TEXT, payload BLOB NOT NULL,
          PRIMARY KEY(channel,term)) WITHOUT ROWID;
    """)
    postings = {channel: defaultdict(lambda: array("I")) for channel in ("native", "latin", "fold")}
    digest = sha256()
    window_id = 0
    article_num = 0
    with corpus.open("rb") as stream:
        for line in stream:
            digest.update(line)
            if not line.strip():
                continue
            row = json.loads(line)
            item = Article(**{f.name: row[f.name] for f in fields(Article)})
            if (
                not item.doc_id
                or not isinstance(item.text, str)
                or not isinstance(item.repealed_article, bool)
            ):
                raise ValueError(f"Invalid article on input row {article_num + 1}")
            article_num += 1
            db.execute(
                f"INSERT INTO articles(num,{COLUMNS},text) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (article_num, *(getattr(item, name) for name in SUMMARY), item.text),
            )
            db.execute(
                "INSERT INTO catalog(rowid,doc_id,act_title_ru,title,text) VALUES(?,?,?,?,?)",
                (article_num, item.doc_id, item.act_title_ru, item.title, item.text),
            )
            title = words(item.title)
            for ordinal, (start, end, body) in enumerate(spans(item.text)):
                raw = title + body
                db.execute(
                    "INSERT INTO windows VALUES(?,?,?,?,?,?)",
                    (window_id, article_num, ordinal, start, end, len(raw)),
                )
                for channel, index in postings.items():
                    for term, count in Counter(keys(raw, channel)).items():
                        index[term].extend((window_id, count))
                window_id += 1
    if article_num == 0:
        raise ValueError("Cannot index an empty corpus")
    for channel, index in postings.items():
        db.executemany(
            "INSERT INTO terms VALUES(?,?,?)",
            ((channel, term, pack(counts)) for term, counts in index.items()),
        )
        index.clear()
    db.execute("INSERT INTO catalog(catalog) VALUES('optimize')")
    db.executemany(
        "INSERT INTO meta VALUES(?,?)",
        {
            "version": VERSION,
            "corpus_sha256": digest.hexdigest(),
            "snapshot": SNAPSHOT if digest.hexdigest() == FILES[0][2] else "custom:" + digest.hexdigest(),
            "articles": str(article_num),
            "windows": str(window_id),
            "window": str(WINDOW),
            "stride": str(STRIDE),
            "bm25_k1": "0.9",
            "bm25_b": "0.4",
        }.items(),
    )
    db.commit()
    if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        raise ValueError("Integrity check of the newly built index failed")


def build_index(corpus: str | Path, index: str | Path) -> None:
    """The previous working index survives input errors and interrupted builds."""
    corpus, index = Path(corpus).resolve(), Path(index).resolve()
    if corpus == index:
        raise ValueError("Corpus and index must be separate files")
    index.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=index.parent, prefix=index.name + ".", suffix=".building", delete=False) as f:
        temp = Path(f.name)
    try:
        db = sqlite3.connect(temp)
        try:
            _write(db, corpus)
        finally:
            db.close()
        temp.replace(index)
    finally:
        temp.unlink(missing_ok=True)
