"""Retrieval-only probe of the two-source cases through the public LegalIndex.

    python -m evaluation.retrieval_probe --index data/search.sqlite3 --out runs/retrieval-probe.json

Shows where each reference article lands among the first ten articles for B and
C. It is a search diagnostic: it says nothing about generated answers, and the
two-source trial itself must go through `/api/v1/trials` (evaluation.trials).
The index sees only the question text.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

from .common import atomic_write_json, sha256_file
from .references import TWO_SOURCE, load_cases


def probe(index_path: Path, cases_path: Path = TWO_SOURCE, limit: int = 10) -> dict:
    from dalel.retrieval import LegalIndex  # public product contract; imported only when probing

    rows = []
    with LegalIndex(index_path) as index:
        for case in load_cases(cases_path):
            for mode in ("B", "C"):
                started = time.perf_counter()
                passages = index.search(case["question"], mode=mode, limit=limit)
                elapsed = time.perf_counter() - started
                articles = list(dict.fromkeys(p.doc_id for p in passages))
                ranks = {part["key"]: (articles.index(part["doc_id"]) + 1 if part["doc_id"] in articles else None)
                         for part in case["parts"]}
                rows.append({"case": case["id"], "mode": mode, "ranks": ranks, "top5": articles[:5],
                             "both_in_top5": all(r is not None and r <= 5 for r in ranks.values()),
                             "missed": [k for k, r in ranks.items() if r is None], "search_s": round(elapsed, 3)})
    return {"kind": "retrieval-only diagnostic", "index": str(index_path), "index_sha256": sha256_file(index_path),
            "limit": limit, "rows": rows}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--index", type=Path, default=Path("data/search.sqlite3"))
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    result = probe(args.index, limit=args.limit)
    if args.out:
        atomic_write_json(args.out, result)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
