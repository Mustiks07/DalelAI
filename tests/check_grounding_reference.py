"""Offline preservation audit with public references. No LLM call or model-quality score."""

import argparse
import json
import sys
from pathlib import Path

# Makes the script executable directly from a source checkout.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dalel.answer import AnswerService, blocks
from dalel.answer_grounding import EvidenceAlignment, terms


def audit(index, rows):
    service = AnswerService(index, None)
    report = {"clean_questions": 0, "citable_gold": 0, "first_hint_hits_gold": 0, "reference_probes": 0,
              "modified_reference_probes": []}
    for row in rows:
        if row.get("level") == "noise":
            continue
        question = row["question"]
        context = service.context(question, "C")
        align = EvidenceAlignment([s for s in context.sources if s.passage.chunk_id in context.citable])
        sections = blocks(question)
        ranked_hints = align.hints(sections)
        # Only evaluation has access to these labels, after search and prioritisation.
        gold = set(row["gold_articles"])
        ref = row["reference_answer"]
        gold_units = [ev for ev in align.units.values() if ev.doc_id in gold]
        first = [hint["inspect_first"][0] for hint in ranked_hints if hint["inspect_first"]]
        report["clean_questions"] += 1
        report["citable_gold"] += bool(gold_units)
        report["first_hint_hits_gold"] += any(align.units[key].doc_id in gold for key in first)
        if len(sections) != 1 or not gold_units:
            continue
        ref_terms = set(terms(ref))
        ev = max(gold_units, key=lambda unit: len(ref_terms & set(terms(unit.quote))))
        # Deliberately stress a plausible model citing just the best available
        # gold unit. This probe does not prove that this one unit entails all facts.
        text, state, result = align.check(sections[0], ref, "supported", [ev])
        report["reference_probes"] += 1
        if text != ref:
            report["modified_reference_probes"].append({"id": row["id"], "cited": ev.doc_id, "status": state,
                                                       "returned": [e.doc_id for e in result]})
    return report


if __name__ == "__main__":
    from dalel.retrieval import LegalIndex
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, required=True)
    parser.add_argument("--questions", type=Path, required=True)
    args = parser.parse_args()
    with args.questions.open(encoding="utf-8") as stream, LegalIndex(args.index) as index:
        print(json.dumps(audit(index, (json.loads(line) for line in stream if line.strip())),
                         ensure_ascii=False, indent=2))
