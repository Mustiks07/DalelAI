"""Run the synthetic Kazakh semantic controls through the current shared answer path.

    python -m evaluation.semantic_controls --out runs/evidence/controls.json

Every case in evaluation/cases/semantic_controls.json is SYNTHETIC (no Ollama): invented
sources, a question and a fixed model-shaped output. The product sees only those through
`AnswerService.answer`. Reported per class: correct cases kept (a lost one is a false
refusal) and faulty cases left as wrongly supported. Separately: whether the published
text is a verbatim quote, whether the cited unit carries the stated content, and whether
the outcome answers the question are judged by the expectation written before the change.
"""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict
from pathlib import Path

from dalel.answer import AnswerService

from .common import atomic_write_json
from .either_basis_matrix import context_for
from .references import CASES_DIR
from .replay_either_basis import RecordedOutput

CONTROLS = CASES_DIR / "semantic_controls.json"


def outcome(claims: list[dict], units: dict) -> dict:
    by_doc = {u["doc_id"]: key for key, u in units.items()}
    if claims and all(c["status"] == "missing" and not c["evidence"] for c in claims):
        return {"kind": "gap"}
    for status in ("supported", "conditional"):
        for c in claims:
            if c["status"] == status and c["evidence"]:
                unit = by_doc.get(c["evidence"][0]["doc_id"])
                quoted = units[unit]["quote"] in c["text"] if unit else False
                return {"kind": status, "unit": unit, "verbatim_quote": quoted, "text": c["text"]}
    return {"kind": "other"}


def passed(expected: str, got: dict) -> bool:
    kind, _, unit = expected.partition(":")
    if kind == "gap":
        return got["kind"] == "gap"
    if kind == "quote":
        return got["kind"] == "supported" and got.get("unit") == unit and got.get("verbatim_quote")
    return got["kind"] == kind and got.get("unit") == unit


def run_case(data: dict, case: dict) -> dict:
    context, keys = context_for(data, case["context"])
    items = [{"section": c["section"], "part": c["part"], "refs": [keys[u] for u in c["units"]],
              "status": c["status"], "text": c["text"]} for c in case["synthetic_model_output"]]
    stub = RecordedOutput(json.dumps({"claims": items}, ensure_ascii=False))
    answer = asdict(AnswerService(None, stub).answer(case["question"], "C", context=context))
    got = outcome(answer["claims"], data["units"])
    ok = passed(case["expected"], got)
    return {"id": case["id"], "class": case["class"], "truth": case["truth"], "expected": case["expected"],
            "got": got, "status": answer["status"], "passed": ok,
            "false_refusal": case["truth"] == "correct" and not ok and got["kind"] in ("gap", "other"),
            "wrongly_supported": case["truth"] == "faulty" and not ok and got["kind"] in ("supported", "conditional"),
            "model_calls": 0}


def summarize(rows: list[dict]) -> dict:
    out = {}
    for cls in sorted({r["class"] for r in rows}):
        group = [r for r in rows if r["class"] == cls]
        correct = [r for r in group if r["truth"] == "correct"]
        faulty = [r for r in group if r["truth"] == "faulty"]
        out[cls] = {"correct_kept": f"{sum(r['passed'] for r in correct)}/{len(correct)}",
                    "false_refusals": sum(r["false_refusal"] for r in group),
                    "faulty_handled": f"{sum(r['passed'] for r in faulty)}/{len(faulty)}",
                    "wrongly_supported": sum(r["wrongly_supported"] for r in group)}
    out["total"] = {"passed": f"{sum(r['passed'] for r in rows)}/{len(rows)}",
                    "false_refusals": sum(r["false_refusal"] for r in rows),
                    "wrongly_supported": sum(r["wrongly_supported"] for r in rows),
                    "failed": [r["id"] for r in rows if not r["passed"]]}
    return out


def run(path: Path = CONTROLS) -> dict:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    rows = [run_case(data, case) for case in data["cases"]]
    return {"kind": "synthetic_model_output_controls", "new_model_calls": 0, "summary": summarize(rows), "rows": rows}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    result = run()
    if args.out:
        atomic_write_json(args.out, result)
    print(json.dumps(result["summary"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
