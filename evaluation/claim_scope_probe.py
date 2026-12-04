"""Offline preservation audit using pinned development labels only after ordinary retrieval."""
import argparse
import json
from pathlib import Path

from dalel.answer import AnswerService, MISSING, Source, _parse_claims, blocks
from dalel.answer_grounding import terms
from dalel.claim_scope import constrain_scope
from dalel.contracts import Claim, Evidence, Passage
from dalel.retrieval import LegalIndex
from .grounding_probe import inputs

ROOT = Path(__file__).resolve().parents[1]


def observed_decision(row):
    payload = inputs(row)
    question, quote, statement = payload["original_question"], payload["excerpt"], payload["claim"]
    section, label = 1, payload["asked_part"]
    if "source" in row:
        record = json.loads((ROOT / "docs/evaluation/observations" / row["source"]).read_bytes())
        a = record["answer"] if isinstance(record.get("answer"), dict) else record
        claim = a["claims"][row["claim"]]
        section, label = claim.get("section", 1), claim["part"]
    p = Passage("T:1", "T:1#0", 0, len(quote), quote, "", "in_force", False, None, None, 1)
    e = Evidence(p.doc_id, p.chunk_id, p.start, p.end, p.text)
    unit = Source(p, (("one", e),))
    data = {"claims": [{"section": section, "part": label, "text": statement, "status": "supported", "refs": ["one"]}]}
    result = _parse_claims(data, blocks(question), [unit])
    supported = [c for c in result if c.evidence]
    action = "missing" if not supported else "kept" if supported[0].text == statement else "reworded"
    return {"id": row["id"], "expected_accept": row["expected_accept"], "action": action,
            "claims": [{"section": c.section, "status": c.status, "text": c.text} for c in result]}


def preservation(index, rows):
    service = AnswerService(index, None)
    result = {"clean": 0, "eligible_probes": 0, "kept": 0, "reworded": [], "missing": []}
    for row in rows:
        if row.get("level") == "noise":
            continue
        result["clean"] += 1
        q = row["question"]
        context = service.context(q, "C")
        sources = [s for s in context.sources if s.passage.chunk_id in context.citable]
        # References and labels are consulted only after retrieval and context selection.
        gold = set(row["gold_articles"])
        selected = [e for s in sources for _, e in s.units if e.doc_id in gold]
        if len(blocks(q)) != 1 or not selected:
            continue
        ref = row["reference_answer"]
        overlap = set(terms(ref))
        chosen = max(selected, key=lambda e: len(overlap & set(terms(e.quote))))
        # A single target unit may cover only part of a multi-fact reference. The complete question
        # as a label stress-tests this guard more than a shorter, model-generated topic often does.
        before = Claim(q, ref, "supported", [chosen], section=1)
        after = constrain_scope([before], [q], sources, MISSING)[0]
        result["eligible_probes"] += 1
        if after == before:
            result["kept"] += 1
        else:
            result["missing" if after.status == "missing" else "reworded"].append(row["id"])
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, default=Path("data/search.sqlite3"))
    parser.add_argument("--questions", type=Path, default=Path("data/evaluation/dev_questions.jsonl"))
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    fixture = json.loads((ROOT / "evaluation/cases/grounding_probe.json").read_bytes())
    with LegalIndex(args.index) as ix, args.questions.open(encoding="utf-8") as stream:
        report = {"known_cases": [observed_decision(x) for x in fixture["cases"]],
                  "reference_preservation": preservation(ix, (json.loads(line) for line in stream if line.strip()))}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x", encoding="utf-8") as dest:
        json.dump(report, dest, ensure_ascii=False, indent=2)
        dest.write("\n")
