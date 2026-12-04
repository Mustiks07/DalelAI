"""Capture retrieval rankings and the exact cited-norm availability before generation."""
import argparse
import json
from collections import defaultdict
from pathlib import Path

from dalel.answer import AnswerService
from dalel.retrieval import LegalIndex
from .references import load_cases


def summarize(rows, rankings):
    grouped = defaultdict(list)
    hits = {}
    for row in rows:
        gold = set(row["gold_articles"])
        ranks = rankings[row["id"]]
        hit = bool(gold.intersection(ranks[:5]))
        hits[row["id"]] = hit
        rr = next((1 / i for i, doc in enumerate(ranks, 1) if doc in gold), 0)
        grouped["noise" if row.get("noise_type") else "original"].append((hit, len(gold.intersection(ranks[:5])) / len(gold), rr))
    result = {k: {"hit_at_5": sum(x[0] for x in v), "n": len(v), "mean_recall_at_5": sum(x[1] for x in v) / len(v),
                  "mrr_at_10": sum(x[2] for x in v) / len(v)} for k, v in grouped.items()}
    noisy = [row["id"] for row in rows if row.get("noise_type")]
    result["stable_pairs"] = [sum(hits[i] and hits[i.split("_")[0]] for i in noisy), len(noisy)]
    return result


def capture(index_path, questions, diagnostics):
    rows = [json.loads(line) for line in questions.read_text(encoding="utf-8").splitlines() if line.strip()]
    cases = load_cases()
    custom = [*cases, *json.loads(diagnostics.read_bytes())["diagnostics"]]
    with LegalIndex(index_path) as index:
        service = AnswerService(index, None)
        result = {"official": {}, "diagnostics": {}}
        for mode in ("B", "C"):
            rankings = {row["id"]: [p.doc_id for p in index.search(row["question"], mode=mode, limit=10)] for row in rows}
            result["official"][mode] = {"metrics": summarize(rows, rankings), "rankings": rankings}
        for row in custom:
            context = service.context(row["question"], "C")
            eligible = [ev for source in context.sources if source.passage.chunk_id in context.citable for _, ev in source.units]
            ids = [p.doc_id for p in context.found]
            result["diagnostics"][row["id"]] = {
                "top10": ids, "sent": [s.passage.chunk_id for s in context.sources],
                "expected_rank": {d: ids.index(d) + 1 if d in ids else None for d in row.get("expected", [])},
                "exact_basis_sent": {p["key"]: any(ev.doc_id == p["doc_id"] and p["quote"] in ev.quote for ev in eligible)
                                     for p in row.get("parts", [])},
            }
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, default=Path("data/search.sqlite3"))
    parser.add_argument("--questions", type=Path, default=Path("data/evaluation/dev_questions.jsonl"))
    parser.add_argument("--diagnostics", type=Path, default=Path(__file__).parent / "cases/attendance_probe.json")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    data = capture(args.index, args.questions, args.diagnostics)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2)
    print(json.dumps({m: v["metrics"] for m, v in data["official"].items()}))
