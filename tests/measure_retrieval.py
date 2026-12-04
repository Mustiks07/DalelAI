"""Manual retrieval-only benchmark on the partner's questions (no generation).

python -m tests.measure_retrieval --index ... --questions ... (or run by file).
"""

import argparse
import json
import statistics
import sys
import time
from collections import defaultdict
from pathlib import Path

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from dalel.retrieval import LegalIndex


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--index", required=True)
    p.add_argument("--questions", type=Path, required=True)
    p.add_argument("--output", type=Path)
    args = p.parse_args()
    with args.questions.open(encoding="utf-8-sig") as f:
        inputs = [json.loads(line) for line in f if line.strip()]
    predictions = {}
    latency = {}
    with LegalIndex(args.index) as ix:
        for mode in ("B", "C"):
            rows, costs = [], []
            for item in inputs:
                start = time.perf_counter()
                ranked = ix.search(item["question"], mode=mode, limit=10)
                costs.append(time.perf_counter() - start)
                rows.append([r.doc_id for r in ranked])
            predictions[mode], latency[mode] = rows, costs

    hit_by_mode = {}
    for mode, rows in predictions.items():
        hits = {}
        per = defaultdict(list)
        for q, ranked in zip(inputs, rows, strict=True):
            target = set(q["gold_articles"])
            found = target.intersection(ranked[:5])
            hits[q["id"]] = bool(found)
            rr = next((1 / rank for rank, doc in enumerate(ranked, 1) if doc in target), 0)
            per[q["level"]].append((len(found) / len(target), rr, found == target))
        hit_by_mode[mode] = hits
        metrics = {
            g: {
                "n": len(v),
                "recall5": round(statistics.mean(x[0] for x in v), 4),
                "mrr10": round(statistics.mean(x[1] for x in v), 4),
                "all_sources5": sum(x[2] for x in v),
            }
            for g, v in per.items()
        }
        pairs = {}
        for group in ["all", "lat", "nokz", "typo"]:
            noisy = [
                q["id"]
                for q in inputs
                if q.get("noise_type") and (group == "all" or q["noise_type"] == group)
            ]
            pairs[group] = [sum(hits[key] and hits[key.split("_")[0]] for key in noisy), len(noisy)]
        ms = sorted(v * 1000 for v in latency[mode])
        print(
            mode,
            json.dumps(
                {
                    "levels": metrics,
                    "any5": sum(hits.values()),
                    "pairs": pairs,
                    "retrieval_ms_median": round(statistics.median(ms), 1),
                    "retrieval_ms_p95": round(ms[int(0.95 * (len(ms) - 1))], 1),
                },
                ensure_ascii=False,
            ),
        )
    print("gained", [key for key, hit in hit_by_mode["C"].items() if hit and not hit_by_mode["B"][key]])
    print("lost", [key for key, hit in hit_by_mode["B"].items() if hit and not hit_by_mode["C"][key]])
    if args.output:
        args.output.write_text(json.dumps(predictions, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
