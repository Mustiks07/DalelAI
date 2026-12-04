"""Export the offline, article-level search experiment displayed in the expert lab.

Run from the repository root: python -m evaluation.search_explorer
"""

from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

from dalel.contracts import SNAPSHOT
from dalel.retrieval import LegalIndex
from .common import atomic_write_json, sha256_file
from .gold import DEFAULT_GOLD, gold_provenance, load_gold, pairs
from .metrics import all_hit, any_hit, pair_stability, ranked_articles


def export(index_path: Path, gold_path: Path) -> dict:
    gold = load_gold(gold_path)
    variants = {row.id: {"question": row.question} for row in gold}
    titles = {}
    summary = {}
    with LegalIndex(index_path) as index:
        for mode in ("B", "C"):
            predictions = {}
            for row in gold:
                found = index.search(row.question, mode=mode, limit=10)
                first = {}
                for passage in found:
                    first.setdefault(passage.doc_id, passage)
                prediction = {"retrieved": [passage.doc_id for passage in found]}
                predictions[row.id] = prediction
                entries = []
                for doc_id in ranked_articles(prediction)[:5]:
                    passage = first[doc_id]
                    titles[doc_id] = passage.title
                    entries.append({"doc_id": doc_id, "start": passage.start, "end": passage.end})
                variants[row.id][mode] = entries
            summary[mode] = {"stable": pair_stability(gold, predictions)["all"]["stable"]["numerator"],
                             "questions_hit": sum(any_hit(predictions[row.id], row) for row in gold),
                             "all_sources": sum(all_hit(predictions[row.id], row) for row in gold)}
        for doc_id in {doc for row in gold for doc in row.gold_articles} - titles.keys():
            article = index.article(doc_id)
            if article is None:
                raise ValueError(f"Reference article missing from index: {doc_id}")
            titles[doc_id] = article.title
        corpus_hash = index.metadata["corpus_sha256"]
    sources = Path(__file__).resolve().parents[1] / "dalel"
    fingerprint = hashlib.sha256()
    for name in ("retrieval.py", "search_storage.py", "search_refinement.py"):
        fingerprint.update(name.encode() + b"\0" + (sources / name).read_text(encoding="utf-8").encode())
    return {"format": "dalel-search-pairs/1", "snapshot": SNAPSHOT, "corpus_sha256": corpus_hash,
            "gold_sha256": gold_provenance(gold_path)["sha256"], "search_sha256": fingerprint.hexdigest(),
            "index_sha256": sha256_file(index_path), "summary": summary, "titles": dict(sorted(titles.items())),
            "pairs": [{"id": clean.id, "noise": noisy.noise_type, "targets": list(clean.gold_articles),
                       "clean": variants[clean.id], "noisy": variants[noisy.id]} for clean, noisy in pairs(gold)]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, default=Path("data/search.sqlite3"))
    parser.add_argument("--gold", type=Path, default=DEFAULT_GOLD)
    parser.add_argument("--out", type=Path, default=Path("web/public/examples/search-pairs.json"))
    args = parser.parse_args()
    data = export(args.index, args.gold)
    atomic_write_json(args.out, data)
    print(len(data["pairs"]), data["summary"])


if __name__ == "__main__":
    main()
