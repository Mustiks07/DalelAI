"""Paired offline retrieval measurement. Labels are used only after all rankings finish."""

from __future__ import annotations

import argparse
import json
import math
import statistics
import sys
import time
from collections import defaultdict
from pathlib import Path

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dalel.retrieval import LegalIndex
from dalel.search_refinement import question_parts
from research.check_passage_search import SCENARIO_REFERENCES, SCENARIOS

KNOWN_ANCHORS = {
    "holiday": (
        "жұмыскердің қалауы бойынша оған басқа демалыс күні беріледі",
        "бір жарым еседен төмен болмайтын мөлшерде",
    ),
    "marriage": (
        "адамдардың тікелей қатысуымен",
        "ерлі-зайыптылардың әрқайсысы өзінің некеге дейінгі тегін сақтап қалады",
    ),
}


def rank_list(ids, expected):
    return [ids.index(doc) + 1 if doc in ids else None for doc in expected]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--index", type=Path, required=True)
    p.add_argument("--questions", type=Path, required=True)
    p.add_argument("--residents", type=Path, default=Path(__file__).with_name("resident_multi_source.jsonl"))
    p.add_argument("--dataset", choices=["diagnostic", "official", "holdout", "all"], required=True)
    p.add_argument("--output", type=Path)
    args = p.parse_args()
    read = lambda path: [
        json.loads(line) for line in path.read_text(encoding="utf8").splitlines() if line.strip()
    ]
    official = read(args.questions)
    residents = read(args.residents)
    known = [
        {"id": key, "question": q, "gold_articles": SCENARIO_REFERENCES[key], "split": "known"}
        for key, q in SCENARIOS
    ]
    if args.dataset == "diagnostic":
        rows = [*known, *[x for x in residents if x["split"] == "development"]]
    elif args.dataset == "official":
        rows = official
    elif args.dataset == "holdout":
        rows = [x for x in residents if x["split"] == "holdout"]
    else:
        rows = [*known, *residents, *official]
    out = {}
    with LegalIndex(args.index) as ix:
        for row in rows:
            name = row["id"]
            q = row["question"]
            t = time.perf_counter()
            baseline = ix._improved(q, 10)
            elapsed_b = time.perf_counter() - t
            t = time.perf_counter()
            final = ix.search(q, limit=10)
            elapsed = time.perf_counter() - t
            out[name] = {
                "base": [p.doc_id for p in baseline],
                "candidate": [p.doc_id for p in final],
                "ms_base": 1000 * elapsed_b,
                "ms_candidate": 1000 * elapsed,
                "parts": len(question_parts(q)),
            }
            # Anchors belong solely to the evaluator; the user-facing calls above already finished.
            if refs := row.get("anchors", KNOWN_ANCHORS.get(name)):
                for mode, passages in [("base", baseline), ("candidate", final)]:
                    evidence = []
                    for doc, anchor in zip(row["gold_articles"], refs, strict=True):
                        source = ix.article(doc)
                        assert anchor in source.text, (name, doc, anchor)
                        found = next(
                            ((rank, p) for rank, p in enumerate(passages, 1) if p.doc_id == doc), None
                        )
                        if found:
                            _rank, p = found
                            assert source.text[p.start : p.end] == p.text
                        evidence.append(
                            {
                                "doc_id": doc,
                                "anchor": anchor,
                                "act_status": source.act_status,
                                "repealed_article": source.repealed_article,
                                "rank": found[0] if found else None,
                                "chunk_id": found[1].chunk_id if found else None,
                                "in_returned_chunk": bool(found and anchor in found[1].text),
                            }
                        )
                    out[name][mode + "_evidence"] = evidence
    for group in ["known", "development", "holdout", "simple", "moderate", "complex", "noise"]:
        group_rows = [r for r in rows if r.get("split", r.get("level")) == group]
        if not group_rows:
            continue
        for mode in ["base", "candidate"]:
            both = anyhit = 0
            fr = []
            mrr = []
            ms = []
            for r in group_rows:
                gold = set(r["gold_articles"])
                x = out[r["id"]][mode]
                got = gold & set(x[:5])
                both += gold.issubset(x[:5])
                anyhit += bool(got)
                fr.append(len(got) / len(gold))
                mrr.append(next((1 / i for i, n in enumerate(x, 1) if n in gold), 0))
                ms.append(out[r["id"]]["ms_" + mode])
                if mode == "candidate" and group in ["known", "development", "holdout"]:
                    print(
                        r["id"],
                        "base",
                        rank_list(out[r["id"]]["base"], r["gold_articles"]),
                        "candidate",
                        rank_list(x, r["gold_articles"]),
                        "ms",
                        round(ms[-1], 1),
                    )
            print(
                group,
                mode,
                len(group_rows),
                "complete",
                both,
                "any",
                anyhit,
                "recall",
                round(statistics.mean(fr), 4),
                "mrr",
                round(statistics.mean(mrr), 4),
                "p50/p95 ms",
                round(statistics.median(ms), 1),
                round(sorted(ms)[math.ceil(0.95 * len(ms)) - 1], 1),
            )
    noisy = [r for r in rows if r.get("noise_type")]
    for mode in ["base", "candidate"]:
        hits = {r["id"]: bool(set(r["gold_articles"]) & set(out[r["id"]][mode][:5])) for r in rows}
        if noisy:
            print(
                "pairs", mode, sum(hits[r["id"]] and hits[r["id"].split("_")[0]] for r in noisy), len(noisy)
            )
    for group in ("known", "development", "holdout"):
        rr = [r for r in rows if r.get("split") == group]
        if rr:
            for mode in ["base", "candidate"]:
                measured = [e for r in rr for e in out[r["id"]][mode + "_evidence"]]
                anchored = lambda e: e["rank"] is not None and e["rank"] <= 5 and e["in_returned_chunk"]
                print(
                    "anchored",
                    group,
                    mode,
                    sum(map(anchored, measured)),
                    len(measured),
                    "both",
                    sum(all(map(anchored, out[r["id"]][mode + "_evidence"])) for r in rr),
                    len(rr),
                )
    for name, metric in [
        ("complete", lambda gold, x: gold <= set(x[:5])),
        ("any", lambda gold, x: bool(gold & set(x[:5]))),
    ]:
        delta = defaultdict(list)
        for r in rows:
            gold = set(r["gold_articles"])
            x = out[r["id"]]
            change = int(metric(gold, x["candidate"])) - int(metric(gold, x["base"]))
            if change:
                delta[change].append(r["id"])
        print(name, "gains", delta[1], "losses", delta[-1])
    if args.output:
        args.output.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf8")


if __name__ == "__main__":
    main()
