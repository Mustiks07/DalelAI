"""Offline diagnostic for a narrow recipient mismatch. This module is never imported by the product."""
import argparse
import json
from pathlib import Path

from dalel.answer import AnswerService
from dalel.answer_grounding import terms
from dalel.retrieval import LegalIndex
from dalel.recipient_scope import dependent_holder, personal_objects

ROOT = Path(__file__).resolve().parents[1]


def recipient_mismatch(question, excerpt):
    return dependent_holder(personal_objects(question, question), excerpt)


def capture(index, questions):
    fixtures = json.loads((ROOT / "evaluation/cases/recipient_scope_probe.json").read_bytes())["cases"]
    results = [{**r, "flagged": recipient_mismatch(r["question"], r["quote"])} for r in fixtures]
    m2 = json.loads((ROOT / "docs/evaluation/observations/two-source-c319f03/extra-m2/full.json").read_bytes())["answer"]
    actual = [{"section": c["section"], "cited": [e["doc_id"] for e in c["evidence"]],
               "flagged": any(recipient_mismatch(m2["question"], e["quote"]) for e in c["evidence"])}
              for c in m2["claims"]]
    service = AnswerService(index, None)
    n, flagged = 0, []
    for row in questions:
        if row.get("level") == "noise":
            continue
        context = service.context(row["question"], "C")
        # Lookup occurs after unlabelled retrieval.
        gold = row["gold_articles"]
        eligible = [e for s in context.sources if s.passage.chunk_id in context.citable
                    for _, e in s.units if e.doc_id in gold]
        if not eligible:
            continue
        ref = set(terms(row["reference_answer"]))
        ev = max(eligible, key=lambda e: len(ref & set(terms(e.quote))))
        n += 1
        if recipient_mismatch(row["question"], ev.quote):
            flagged.append({"id": row["id"], "doc_id": ev.doc_id})
    old = ROOT / "docs/evaluation/observations/claim-scope-evaluation/recipient-challenges.json"
    later = [{**case, "original_flagged": case["flagged"],
              "flagged": recipient_mismatch(case["question"], case["quote"])}
             for case in json.loads(old.read_bytes())]
    return {"fixture": results, "subsequent_examples": later,
            "observed_M2": actual, "public": {"eligible": n, "flagged": flagged}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, default=Path("data/search.sqlite3"))
    parser.add_argument("--questions", type=Path, default=Path("data/evaluation/dev_questions.jsonl"))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    with LegalIndex(args.index) as ix, args.questions.open(encoding="utf-8") as stream:
        result = capture(ix, (json.loads(line) for line in stream if line.strip()))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x", encoding="utf-8") as dest:
        json.dump(result, dest, ensure_ascii=False, indent=2)
        dest.write("\n")
