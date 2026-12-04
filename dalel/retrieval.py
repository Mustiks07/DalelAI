"""Read-only local article search. Build with python -m dalel.retrieval."""
from __future__ import annotations

from collections import Counter, defaultdict
from contextlib import closing
from dataclasses import asdict
from functools import lru_cache
from pathlib import Path
import argparse
import bisect
import math
import re
import sqlite3
import threading

from .contracts import Article, ArticleSummary, Passage
from .search_storage import COLUMNS, VERSION, build_index, keys, spans, unpack, words

DOC_ID = re.compile(r"(?<![\w:])([A-Za-z][A-Za-z0-9_]*:\d+(?:[-.]\d+)*)(?![\w:])")
REFERENCE = re.compile(r"(?:осы\s+(?:кодекстің|заңның)|настоящего\s+(?:кодекса|закона))\s+(\d+(?:-\d+)?)[- ](?:ба[бп]|стать)", re.I)
HISTORIC = re.compile(r"\b(?:19|20)\d{2}\b|бұрынғы|ескі|күшін жой|утративш|прежн|историч", re.I)
STOP = set("мен және да де та те ба бе па пе ма ме не үшін қалай қандай қанша кім қай неге бар жоқ болады бола маған менің ғана ғана ала аламын оның керек тиіс бойынша болып үшін әрі немесе".split())


class IndexError(RuntimeError):
    """Invalid index, distinct from an empty search result."""


def _latin(text: str) -> bool:
    chars = [char for char in text if char.isalpha()]
    return bool(chars) and sum(ord(char) < 592 for char in chars) > len(chars) / 2


def _parts(question: str) -> list[str]:
    parts = [p.strip() for p in re.split(r"[?!.;]+\s+|[?!.;]+$", question) if len(words(p)) >= 2]
    return parts[:5] if len(parts) >= 2 else []


def _fts(tokens: list[str], *, all_terms: bool = False) -> str:
    connector = " AND " if all_terms else " OR "
    return connector.join('"' + token + '"' for token in dict.fromkeys(tokens))


def _summary(row) -> dict:
    data = dict(row)
    data["repealed_article"] = bool(data["repealed_article"])
    return data


class LegalIndex:
    def __init__(self, index_path: str | Path):
        self.path = Path(index_path).resolve()
        self._lock = threading.RLock()
        self._db = None
        try:
            self._db = sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True, check_same_thread=False)
            self._db.row_factory = sqlite3.Row
            self._db.execute("PRAGMA query_only=ON")
            self.metadata = dict(self._db.execute("SELECT key,value FROM meta"))
            if self.metadata.get("version") != VERSION:
                raise IndexError("Unsupported search index version; rebuild with dalel.retrieval")
            if self._db.execute("PRAGMA quick_check(1)").fetchone()[0] != "ok":
                raise IndexError("Search index failed SQLite integrity check")
            self._windows = list(self._db.execute("SELECT article_num,ordinal,start,end,length FROM windows ORDER BY num"))
            article_rows = list(self._db.execute("SELECT num,doc_id,act_status,repealed_article FROM articles ORDER BY num"))
            if len(self._windows) != int(self.metadata["windows"]) or len(article_rows) != int(self.metadata["articles"]):
                raise IndexError("Incomplete search index")
            self._active = {row[0]: row[2] == "in_force" and not row[3] for row in article_rows}
            self._id_to_num = {row[1]: row[0] for row in article_rows}
            self._first = {}
            for n, row in enumerate(self._windows):
                self._first.setdefault(row[0], n)
            avg = sum(row[4] for row in self._windows) / max(1, len(self._windows))
            self._norms = [0.9 * (0.6 + 0.4 * row[4]/avg) for row in self._windows]
            self._post = lru_cache(maxsize=512)(self._read_postings)
        except (OSError, sqlite3.Error, ValueError, KeyError, IndexError) as error:
            if self._db:
                self._db.close()
            if isinstance(error, IndexError):
                raise
            raise IndexError(f"Cannot open search index {self.path}: {error}") from error

    def _query(self, sql, params=()):
        with self._lock:
            try:
                with closing(self._db.execute(sql, params)) as cursor:
                    return cursor.fetchall()
            except sqlite3.DatabaseError as e:
                raise IndexError(f"Cannot read search index: {e}") from e

    def close(self):
        with self._lock:
            self._post.cache_clear()
            self._db.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def article(self, doc_id: str) -> Article | None:
        rows = self._query(f"SELECT {COLUMNS},text FROM articles WHERE doc_id=?", (doc_id,))
        return Article(**_summary(rows[0])) if rows else None

    def catalog(self, query: str = "", *, offset: int = 0, limit: int = 20) -> list[ArticleSummary]:
        if offset < 0 or limit < 0:
            raise ValueError("Catalog offset and limit must be nonnegative")
        raw = query.strip()
        if raw in self._id_to_num:
            rows = self._query(f"SELECT {COLUMNS} FROM articles WHERE doc_id=? LIMIT ? OFFSET ?", (raw,limit,offset))
        elif raw:
            expr = _fts(words(raw), all_terms=True)
            if not expr:
                return []
            rows = self._query(f"""SELECT {COLUMNS} FROM articles WHERE num IN (
                SELECT rowid FROM catalog WHERE catalog MATCH ?)
                ORDER BY act_id, num LIMIT ? OFFSET ?""", (expr,limit,offset))
        else:
            rows = self._query(f"SELECT {COLUMNS} FROM articles ORDER BY act_id,num LIMIT ? OFFSET ?", (limit,offset))
        return [ArticleSummary(**_summary(row)) for row in rows]

    def _read_postings(self, channel, term):
        rows = self._query("SELECT payload FROM terms WHERE channel=? AND term=?", (channel,term))
        if not rows:
            return ()
        try:
            return unpack(rows[0][0])
        except (ValueError, Exception) as e:
            raise IndexError(f"Corrupted posting list in {channel}") from e

    def _window_search(self, query: str, channel: str, limit=100):
        scores = defaultdict(float)
        for term in sorted(set(keys(words(query),channel))):
            posting = self._post(channel,term)
            df = len(posting)//2
            idf = math.log1p((len(self._windows)-df+0.5)/(df+0.5))
            numbers = iter(posting)
            for pid, count in zip(numbers, numbers):
                scores[pid] += idf * count * 1.9 / (count+self._norms[pid])
        best = {}
        for wid,score in scores.items():
            aid = self._windows[wid][0]
            prev = best.get(aid)
            if prev is None or score > prev[0] or (score == prev[0] and wid < prev[1]):
                best[aid] = (score,wid)
        return sorted(((aid,value[1],value[0]) for aid,value in best.items()),key=lambda r:(-r[2],r[0]))[:limit]

    def _best_window(self, aid, query):
        start = self._first.get(aid)
        if start is None:
            return None
        end = start+1
        while end < len(self._windows) and self._windows[end][0] == aid:
            end += 1
        if end == start+1:
            return start
        channel = "latin" if _latin(query) else "native"
        scores = Counter()
        for term in sorted(set(keys(words(query),channel))):
            post = self._post(channel,term)
            # Binary search pairs of (window number, term frequency).
            left = bisect.bisect_left(range(len(post)//2), start, key=lambda i:post[2*i])
            for i in range(left, len(post)//2):
                wid,tf = post[2*i],post[2*i+1]
                if wid >= end:
                    break
                scores[wid] += math.log1p(len(self._windows)/(1+len(post)//2))*tf/(tf+self._norms[wid])
        return max(range(start,end),key=lambda n:scores[n])

    def _passage(self, aid, wid, score):
        _, ordinal, start, end, _ = self._windows[wid]
        row = self._query("""SELECT doc_id,title,act_status,repealed_article,valid_from,valid_until,
                              substr(text,?,?) AS text FROM articles WHERE num=?""", (start+1,end-start,aid))[0]
        data = _summary(row)
        return Passage(**data,chunk_id=f"{row['doc_id']}#{ordinal}",start=start,end=end,score=score)

    def _base(self, query, limit):
        expr = _fts(words(query))
        rows = self._query("""SELECT rowid,-rank AS score FROM catalog
            WHERE catalog MATCH ? AND rank MATCH 'bm25(0.0,0.0,1.0,1.0)'
            ORDER BY rank,rowid LIMIT ?""", (expr, limit+20))
        result = []
        for aid,score in rows:
            if (wid := self._best_window(aid,query)) is not None and score > 0:
                result.append(self._passage(aid,wid,score))
                if len(result) == limit:
                    break
        return result

    def search(self, question: str, *, mode: str = "C", limit: int = 10) -> list[Passage]:
        if mode not in {"B","C"}:
            raise ValueError("Search mode must be B or C")
        if limit < 0:
            raise ValueError("Search limit must be nonnegative")
        if not limit or not words(question):
            return []
        if mode == "B":
            return self._base(question,limit)
        return self._improved(question,limit)

    def _improved(self, question, limit):
        channel = "latin" if _latin(question) else "native"
        ranked = self._window_search(question,channel,max(100,limit))
        scores = {aid:score for aid,_,score in ranked}
        windows = {aid:wid for aid,wid,_ in ranked}
        for key in DOC_ID.findall(question):
            aid = self._id_to_num.get(key)
            if aid in self._first:
                windows[aid] = self._best_window(aid,question)
                scores[aid] = max(scores.values(),default=0.0) + 100.0
        order = sorted(scores,key=lambda aid:(-scores[aid],aid))[:limit]
        return [self._passage(aid,windows[aid],scores[aid]) for aid in order]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus", type=Path, required=True)
    parser.add_argument("--index", type=Path, required=True)
    args = parser.parse_args()
    build_index(args.corpus,args.index)
    with LegalIndex(args.index) as index:
        print(f"Indexed {index.metadata['articles']} articles and {index.metadata['windows']} windows"
              f" | corpus SHA-256 {index.metadata['corpus_sha256']}")


if __name__ == "__main__":
    main()
