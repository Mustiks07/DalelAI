"""Read-only local article search. Build with python -m dalel.retrieval."""

from __future__ import annotations

import argparse
import bisect
import math
import re
import sqlite3
import threading
import zlib
from collections import Counter, defaultdict
from contextlib import closing
from datetime import date
from functools import lru_cache
from pathlib import Path

from .contracts import Article, ArticleSummary, Passage
from .search_refinement import attendance_topic, grounds_span, grounds_topic, question_parts, refine
from .search_storage import COLUMNS, VERSION, build_index, keys, unpack, words

DOC_ID = re.compile(r"(?<![\w:])([A-Za-z][A-Za-z0-9_]*:\d+(?:[-.]\d+)*)(?![\w:])")
REFERENCE = re.compile(
    r"(?:осы\s+(?:кодекстің|заңның)|настоящего\s+(?:кодекса|закона))\s+(\d+(?:-\d+)?)[- ](?:ба[бп]|стать)",
    re.IGNORECASE,
)
HISTORIC = re.compile(r"\b(?:19|20)\d{2}\b|бұрынғы|ескі|күшін жой|утративш|прежн|историч", re.IGNORECASE)
STOP = {
    "мен",
    "және",
    "да",
    "де",
    "та",
    "те",
    "ба",
    "бе",
    "па",
    "пе",
    "ма",
    "ме",
    "не",
    "үшін",
    "қалай",
    "қандай",
    "қанша",
    "кім",
    "қай",
    "неге",
    "болады",
    "бола",
    "маған",
    "менің",
    "ғана",
    "ала",
    "аламын",
    "оның",
    "керек",
    "бойынша",
    "болып",
    "әрі",
    "немесе",
}


class IndexError(RuntimeError):
    """Invalid index, distinct from an empty search result."""


def _latin(text: str) -> bool:
    chars = [char for char in text if char.isalpha()]
    return bool(chars) and sum(ord(char) < 592 for char in chars) > len(chars) / 2


def _parts(question: str) -> list[str]:
    parts = [p.strip() for p in re.split(r"[?!.;]+\s+|[?!.;]+$", question) if len(words(p)) >= 2]
    if len(parts) < 2:
        parts = re.split(
            r"\s+(?:ал|және|сондай-ақ|жане|jäne|al)\s+", question, flags=re.IGNORECASE, maxsplit=2
        )
        if len(parts) < 2 or min(len(words(p)) for p in parts) < 4:
            return []
    return parts[:5]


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
            names = {r[0] for r in self._db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {"articles", "catalog", "meta", "terms", "windows"}.issubset(names):
                raise IndexError("Incomplete search index schema")
            if not re.fullmatch(r"[0-9a-f]{64}", self.metadata.get("corpus_sha256", "")):
                raise IndexError("Invalid search index corpus digest")
            if self._db.execute("PRAGMA quick_check(1)").fetchone()[0] != "ok":
                raise IndexError("Search index failed SQLite integrity check")
            self._windows = list(
                self._db.execute("SELECT article_num,ordinal,start,end,length FROM windows ORDER BY num")
            )
            article_rows = list(
                self._db.execute(
                    "SELECT num,doc_id,act_status,repealed_article,valid_from,valid_until,act_id FROM articles ORDER BY num"
                )
            )
            if len(self._windows) != int(self.metadata["windows"]) or len(article_rows) != int(
                self.metadata["articles"]
            ):
                raise IndexError("Incomplete search index")
            self._active = {row[0]: row[2] == "in_force" and not row[3] for row in article_rows}
            self._act_for_article = {row[0]: row[6] for row in article_rows}
            self._dates = {r[0]: (r[4], r[5]) for r in article_rows}
            self._id_to_num = {row[1]: row[0] for row in article_rows}
            self._first = {}
            for n, row in enumerate(self._windows):
                self._first.setdefault(row[0], n)
            avg = sum(row[4] for row in self._windows) / max(1, len(self._windows))
            self._norms = [0.9 * (0.6 + 0.4 * row[4] / avg) for row in self._windows]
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

    def _catalog_filter(self, query, status):
        conditions, params = [], []
        if status == "active":
            conditions.append("act_status='in_force' AND repealed_article=0")
        elif status == "repealed":
            conditions.append("(act_status='repealed' OR repealed_article=1)")
        elif status != "all":
            raise ValueError("Unknown catalogue status")
        raw = query.strip()
        if raw in self._id_to_num:
            conditions.append("doc_id=?")
            params.append(raw)
        elif raw:
            expr = _fts(words(raw), all_terms=True)
            if not expr:
                conditions.append("0")
            else:
                conditions.append("num IN (SELECT rowid FROM catalog WHERE catalog MATCH ?)")
                params.append(expr)
        return (" WHERE " + " AND ".join(conditions) if conditions else ""), params

    def _catalog_rows(self, where, params, offset, limit):
        if offset < 0 or limit < 0:
            raise ValueError("Catalog offset and limit must be nonnegative")
        rows = self._query(f"SELECT {COLUMNS} FROM articles{where} ORDER BY act_id,num LIMIT ? OFFSET ?",
                           (*params, limit, offset))
        return [ArticleSummary(**_summary(row)) for row in rows]

    def catalog(self, query: str = "", *, offset: int = 0, limit: int = 20) -> list[ArticleSummary]:
        where, params = self._catalog_filter(query, "all")
        return self._catalog_rows(where, params, offset, limit)

    def catalog_page(self, query: str, *, status: str, offset: int, limit: int):
        where, params = self._catalog_filter(query, status)
        rows = self._catalog_rows(where, params, offset, limit)
        total, acts = self._query(f"SELECT count(*),count(DISTINCT act_id) FROM articles{where}", params)[0]
        return rows, total, acts

    def quote_candidates(self, quote, offset=0, limit=8):
        """All literal article matches, or a shortlist for the reader's word-by-word comparison."""
        exact = self._query(
            "SELECT doc_id FROM articles WHERE instr(text, ?) > 0 "
            "ORDER BY (act_status='in_force' AND repealed_article=0) DESC, num", (quote,)
        )
        if exact:
            return [row[0] for row in exact[offset:offset + limit]], len(exact)

        # Overlapping phrases survive a changed word, number or punctuation. Rank only
        # by the article text. An FTS hit is a candidate, never a verified quotation.
        tokens = words(quote)
        width = 3 if len(tokens) >= 6 else 1
        phrases = list(dict.fromkeys(" ".join(tokens[i:i + width]) for i in range(len(tokens) - width + 1)))
        if not phrases or offset:
            return [], 0
        if len(phrases) > 32:
            phrases = [phrases[i * (len(phrases) - 1) // 31] for i in range(32)]
        expr = "text : (" + " OR ".join('"' + phrase + '"' for phrase in phrases) + ")"
        rows = self._query(
            "SELECT a.doc_id FROM catalog JOIN articles a ON a.num=catalog.rowid "
            "WHERE catalog MATCH ? ORDER BY rank, a.num LIMIT ?", (expr, limit)
        )
        return [row[0] for row in rows], 0

    def _read_postings(self, channel, term):
        rows = self._query("SELECT payload FROM terms WHERE channel=? AND term=?", (channel, term))
        if not rows:
            return ()
        try:
            posting = unpack(rows[0][0])
            if len(posting) % 2 or (posting and posting[-2] >= len(self._windows)):
                raise ValueError("Posting has an invalid window reference")
            return posting
        except (ValueError, zlib.error) as e:
            raise IndexError(f"Corrupted posting list in {channel}") from e

    def _window_search(self, query: str, channel: str, limit=100):
        scores = defaultdict(float)
        for term in sorted(set(keys(words(query), channel))):
            posting = self._post(channel, term)
            df = len(posting) // 2
            idf = math.log1p((len(self._windows) - df + 0.5) / (df + 0.5))
            numbers = iter(posting)
            for pid, count in zip(numbers, numbers):
                scores[pid] += idf * count * 1.9 / (count + self._norms[pid])
        best = {}
        for wid, score in scores.items():
            aid = self._windows[wid][0]
            prev = best.get(aid)
            if prev is None or score > prev[0] or (score == prev[0] and wid < prev[1]):
                best[aid] = (score, wid)
        return sorted(
            ((aid, value[1], value[0]) for aid, value in best.items()), key=lambda r: (-r[2], r[0])
        )[:limit]

    def _best_window(self, aid, query):
        start = self._first.get(aid)
        if start is None:
            return None
        end = start + 1
        while end < len(self._windows) and self._windows[end][0] == aid:
            end += 1
        if end == start + 1:
            return start
        channel = "latin" if _latin(query) else "native"
        scores = Counter()
        for term in sorted(set(keys(words(query), channel))):
            post = self._post(channel, term)
            # Binary search pairs of (window number, term frequency).
            left = bisect.bisect_left(range(len(post) // 2), start, key=lambda i: post[2 * i])
            for i in range(left, len(post) // 2):
                wid, tf = post[2 * i], post[2 * i + 1]
                if wid >= end:
                    break
                scores[wid] += (
                    math.log1p(len(self._windows) / (1 + len(post) // 2)) * tf / (tf + self._norms[wid])
                )
        return max(range(start, end), key=lambda n: scores[n])

    def _passage(self, aid, wid, score):
        _, ordinal, start, end, _ = self._windows[wid]
        row = self._query(
            """SELECT doc_id,title,act_status,repealed_article,valid_from,valid_until,
                              text FROM articles WHERE num=?""",
            (aid,),
        )[0]
        data = _summary(row)
        data["text"] = data["text"][start:end]
        return Passage(**data, chunk_id=f"{row['doc_id']}#{ordinal}", start=start, end=end, score=score)

    def _base(self, query, limit):
        expr = _fts(words(query))
        rows = self._query(
            """SELECT rowid,-rank AS score FROM catalog
            WHERE catalog MATCH ? AND rank MATCH 'bm25(0.0,0.0,1.0,1.0)'
            AND EXISTS (SELECT 1 FROM windows WHERE article_num=catalog.rowid)
            ORDER BY rank,rowid LIMIT ?""",
            (expr, limit),
        )
        result = []
        for aid, score in rows:
            if (wid := self._best_window(aid, query)) is not None and score > 0:
                result.append(self._passage(aid, wid, score))
                if len(result) == limit:
                    break
        return result

    def search(self, question: str, *, mode: str = "C", limit: int = 10) -> list[Passage]:
        if mode not in {"B", "C"}:
            raise ValueError("Search mode must be B or C")
        if limit < 0:
            raise ValueError("Search limit must be nonnegative")
        if not limit or not words(question):
            return []
        if mode == "B":
            return self._base(question, limit)
        # Exact source IDs and dated questions keep the deterministic or time-aware path.
        if DOC_ID.search(question) or HISTORIC.search(question):
            return self._improved(question, limit)
        parts = question_parts(question)
        if not parts and (topic := grounds_topic(question)):
            hits = self._improved(question, limit)
            return [self._grounds_window(hit, topic) for hit in hits]
        if not parts:
            if not attendance_topic(question):
                return self._improved(question, limit)
            parts = [question]
        initial = self._improved(question, max(limit, 8))
        return refine(self, parts, initial, limit)

    def _grounds_window(self, hit, topic):
        # Change only the cited window of an already retrieved article. Trial removals
        # operate on this frozen search result and never rerun window selection.
        aid = self._id_to_num[hit.doc_id]
        first = self._first[aid]
        if first + 1 == len(self._windows) or self._windows[first + 1][0] != aid:
            return hit
        article = self.article(hit.doc_id)
        span = grounds_span(topic, article.text)
        if not span or hit.start <= span[0] <= span[1] <= hit.end:
            return hit
        for wid in range(first, len(self._windows)):
            owner, _, start, end, _ = self._windows[wid]
            if owner != aid or start > span[0]:
                break
            if end >= span[1]:
                return self._passage(aid, wid, hit.score)
        return hit

    def _temporal(self, aid, question_date, historic):
        since, until = self._dates[aid]
        if question_date:
            if (since and question_date < since) or (until and question_date >= until):
                return 0.55
            if since and (until or self._active[aid]):
                return 1.18
        if historic:
            return 1.0
        return 1.12 if self._active[aid] else 0.80

    def _improved(self, question, limit):
        exact = DOC_ID.fullmatch(question.strip())
        if exact:
            aid = self._id_to_num.get(exact[1])
            if aid not in self._first:
                return []
            wid = self._first[aid]
            return [self._passage(aid, wid, 1.0)]
        channel = "latin" if _latin(question) else "native"
        limit_candidates = max(100, limit)
        historic = bool(HISTORIC.search(question))
        dates = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", question)
        question_date = None
        if len(dates) == 1:
            try:
                question_date = date.fromisoformat(dates[0]).isoformat()
            except ValueError:
                pass

        combined = defaultdict(float)
        windows, strongest = {}, {}

        facets = []

        def fuse(ranked, weight, facet=None):
            if not ranked:
                return
            best_score = ranked[0][2]
            for rank, (aid, wid, score) in enumerate(ranked, 1):
                # Score magnitude and position both help when lists have different lengths or scripts.
                rel = weight * (score / best_score) * (10 / (9 + rank))
                combined[aid] += rel
                if facet is not None:
                    facet[aid] += rel
                if rel > strongest.get(aid, 0):
                    strongest[aid], windows[aid] = rel, wid

        main = self._window_search(question, channel, limit_candidates)
        fuse(main, 1.0)
        if channel == "native":
            # Short, diacritic-folded stems recover common keyboard and inflection variants.
            fuse(
                self._window_search(question, "fold", limit_candidates),
                0.55 if not re.search("[әғқңөұүһі]", question, re.IGNORECASE) else 0.25,
            )
        parts = _parts(question)
        # Coordinated terms inside a single question can describe one legal condition.
        # Reserve coverage slots only when the resident explicitly asks multiple questions.
        explicit_parts = question.count("?") >= 2
        for part in parts:
            tokens = [token for token in words(part) if token not in STOP]
            if not tokens:
                continue
            content = " ".join(tokens)
            lang = "latin" if _latin(part) else "native"
            facet = defaultdict(float)
            available = sum(bool(self._post(lang, term)) for term in set(keys(tokens, lang)))
            missing_fraction = 1 - available / max(1, len(set(keys(tokens, lang))))
            fuse(self._window_search(content, lang, 45), 0.82, facet)
            if lang == "native":
                # A missing long stem can still have a shorter spelling in the corpus.
                fuse(
                    self._window_search(content, "fold", 30),
                    0.30 + (missing_fraction if explicit_parts else 0.0),
                    facet,
                )
            if facet:
                strongest_facet = max(facet.values())
                facets.append({aid: v / strongest_facet for aid, v in facet.items()})

        for aid in combined:
            combined[aid] *= self._temporal(aid, question_date, historic)
        if parts:
            # A statute can send the reader to another article of the same act.
            # Use only explicit self-references from retrieved text, then open the target's own span.
            parent_order = sorted(combined, key=lambda a: (-combined[a], a))[:5]
            links = {}
            for aid in parent_order:
                parent = self._passage(aid, windows[aid], combined[aid])
                act = parent.doc_id.partition(":")[0]
                for number in dict.fromkeys(REFERENCE.findall(parent.text)):
                    target = self._id_to_num.get(f"{act}:{number}")
                    if target is None or target == aid or target not in self._first:
                        continue
                    weight = 0.42 * combined[aid] * self._temporal(target, question_date, historic)
                    links[target] = max(links.get(target, 0), weight)
            for aid, weight in links.items():
                combined[aid] += weight
                if aid not in windows:
                    windows[aid] = self._best_window(aid, question)

        explicit = list(dict.fromkeys(DOC_ID.findall(question)))
        priority = max(combined.values(), default=0.0) + len(explicit) + 1
        for rank, key in enumerate(explicit):
            aid = self._id_to_num.get(key)
            if aid in self._first:
                windows[aid] = self._best_window(aid, question)
                combined[aid] = priority - rank
        if not explicit_parts or len(facets) < 2:
            order = sorted(combined, key=lambda aid: (-combined[aid], aid))[:limit]
            return [self._passage(aid, windows[aid], combined[aid]) for aid in order]

        # In a multipart request, new coverage matters most before a facet has a strong source.
        remaining = set(combined)
        covered = [0.0] * len(facets)
        result = []

        def value(aid, previous):
            gain = sum(max(0, facet.get(aid, 0) - seen) for facet, seen in zip(facets, previous))
            return combined[aid] + 0.55 * gain

        for _ in range(min(limit, len(remaining))):
            best = max(remaining, key=lambda aid: (value(aid, covered), -aid))
            result.append(self._passage(best, windows[best], value(best, covered)))
            remaining.remove(best)
            covered = [max(seen, facet.get(best, 0)) for seen, facet in zip(covered, facets)]
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus", type=Path, required=True)
    parser.add_argument("--index", type=Path, required=True)
    args = parser.parse_args()
    build_index(args.corpus, args.index)
    with LegalIndex(args.index) as index:
        print(
            f"Indexed {index.metadata['articles']} articles and {index.metadata['windows']} windows"
            f" | corpus SHA-256 {index.metadata['corpus_sha256']}"
        )


if __name__ == "__main__":
    main()
