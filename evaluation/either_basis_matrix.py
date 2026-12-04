"""Run the either-basis matrix through the current shared answer path.

    python -m evaluation.either_basis_matrix --out runs/either-basis/matrix.json [--corpus data/corpus.jsonl]

Every scenario in evaluation/cases/either_basis_matrix.json is SYNTHETIC: a fixed
model-shaped JSON object stands in for Ollama, over exact units of the pinned corpus.
The product receives only the question, the transmitted units and that object,
through `AnswerService.answer` (the call behind the UI, HTTP, CLI and trials).
Expectations were written before the logic change. Scoring keeps apart:
a correct conclusion with its exact quote, a correctly kept gap, a false refusal
(an answerable part turned into a gap) and a leak (an assertion where a gap belongs).
"""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict
from pathlib import Path

from dalel.answer import AnswerService, Context, Source
from dalel.contracts import Evidence, Passage

from .common import atomic_write_json, git_state
from .references import CASES_DIR, Span
from .replay_either_basis import RecordedOutput

MATRIX = CASES_DIR / "either_basis_matrix.json"


def load(path: Path = MATRIX) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def context_for(matrix: dict, unit_ids: list[str]) -> tuple[Context, dict[str, str]]:
    """One passage per article in the order given; units keyed like the product (s<rank>.<n>)."""
    order, grouped = [], {}
    for uid in unit_ids:
        doc = matrix["units"][uid]["doc_id"]
        if doc not in grouped:
            order.append(doc)
            grouped[doc] = []
        grouped[doc].append(uid)
    sources, keys = [], {}
    for rank, doc in enumerate(order, 1):
        units = sorted((matrix["units"][u] | {"id": u} for u in grouped[doc]), key=lambda u: u["start"])
        first = units[0]
        chunk = f"{doc}#0"
        passage = Passage(doc, chunk, units[0]["start"], units[-1]["end"], " ".join(u["quote"] for u in units),
                          first["title"], first["act_status"], first["repealed_article"], first["valid_from"],
                          first["valid_until"], 1.0 / rank)
        entries = []
        for n, unit in enumerate(units, 1):
            key = f"s{rank}.{n}"
            entries.append((key, Evidence(doc, chunk, unit["start"], unit["end"], unit["quote"])))
            keys[unit["id"]] = key
        sources.append(Source(passage, tuple(entries)))
    found = tuple(s.passage for s in sources)
    return Context(found, tuple(sources), frozenset(p.chunk_id for p in found)), keys


def control_spans(matrix: dict) -> dict[str, Span]:
    spans = {}
    for key, item in matrix["control_quotes"].items():
        for unit in matrix["units"].values():
            if unit["doc_id"] == item["doc_id"] and item["quote"] in unit["quote"]:
                start = unit["start"] + unit["quote"].index(item["quote"])
                spans[key] = Span(item["doc_id"], start, start + len(item["quote"]))
                break
    return spans


def outcome(claims: list[dict], span: Span) -> str:
    supported = [c for c in claims if c["status"] == "supported" and c["evidence"]]
    conditional = [c for c in claims if c["status"] == "conditional" and c["evidence"]]
    if any(span.overlaps(e["doc_id"], e["start"], e["end"]) for c in supported for e in c["evidence"]):
        return "supported"
    if any(e["doc_id"] == span.doc_id for c in conditional for e in c["evidence"]):
        return "conditional"
    if claims and all(c["status"] == "missing" and not c["evidence"] for c in claims):
        return "gap"
    return "other"


def run_scenario(matrix: dict, scenario: dict, spans: dict[str, Span]) -> dict:
    context, keys = context_for(matrix, scenario["context"])
    items = [{"section": c["section"], "part": c["part"], "refs": [keys[u] for u in c["units"]],
              "status": c["status"], "text": c["text"]} for c in scenario["synthetic_model_output"]]
    stub = RecordedOutput(json.dumps({"claims": items}, ensure_ascii=False))
    answer = asdict(AnswerService(None, stub).answer(scenario["question"], "C", context=context))
    sections = {}
    for n, key in enumerate(scenario["section_parts"], 1):
        claims = [c for c in answer["claims"] if c["section"] == n]
        got = outcome(claims, spans[key])
        sections[key] = {"expected": scenario["expected"][key], "got": got,
                         "claims": [{"status": c["status"], "text": c["text"],
                                     "evidence": [f"{e['doc_id']}[{e['start']},{e['end']})" for e in c["evidence"]]}
                                    for c in claims]}
    return {"id": scenario["id"], "kind": scenario["kind"], "status": answer["status"], "sections": sections,
            "passed": all(s["expected"] == s["got"] for s in sections.values()),
            "model_calls": 0, "stub_calls": stub.calls}


def summarize(rows: list[dict]) -> dict:
    def count(test):
        return sum(1 for r in rows for s in r["sections"].values() if test(s))
    answerable = count(lambda s: s["expected"] in ("supported", "conditional"))
    gaps = count(lambda s: s["expected"] == "gap")
    return {
        "scenarios_passed": {"numerator": sum(r["passed"] for r in rows), "denominator": len(rows)},
        "controls_passed": {"numerator": sum(r["passed"] for r in rows if r["kind"].startswith("control")),
                            "denominator": sum(r["kind"].startswith("control") for r in rows)},
        "defects_passed": {"numerator": sum(r["passed"] for r in rows if r["kind"].startswith("defect")),
                           "denominator": sum(r["kind"].startswith("defect") for r in rows)},
        "correct_conclusion_with_quote": {"numerator": count(lambda s: s["expected"] in ("supported", "conditional")
                                                            and s["got"] == s["expected"]), "denominator": answerable},
        "correct_gap": {"numerator": count(lambda s: s["expected"] == "gap" and s["got"] == "gap"), "denominator": gaps},
        "false_refusals": count(lambda s: s["expected"] in ("supported", "conditional") and s["got"] == "gap"),
        "leaks": count(lambda s: s["expected"] == "gap" and s["got"] in ("supported", "conditional", "other")),
        "failed": [r["id"] for r in rows if not r["passed"]],
    }


def verify_units(matrix: dict, corpus_path: Path) -> list[str]:
    wanted = {u["doc_id"] for u in matrix["units"].values()}
    texts = {}
    with corpus_path.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["doc_id"] in wanted:
                texts[row["doc_id"]] = row
    problems = []
    for uid, unit in matrix["units"].items():
        article = texts.get(unit["doc_id"])
        if article is None or article["text"][unit["start"]:unit["end"]] != unit["quote"]:
            problems.append(f"{uid}: range differs from the pinned corpus")
        elif (article["act_status"], article["repealed_article"]) != (unit["act_status"], unit["repealed_article"]):
            problems.append(f"{uid}: metadata differs from the pinned corpus")
    return problems


def run(path: Path = MATRIX) -> dict:
    matrix = load(path)
    spans = control_spans(matrix)
    rows = [run_scenario(matrix, s, spans) for s in matrix["scenarios"]]
    return {"kind": "synthetic_model_output_matrix", "new_model_calls": 0,
            "product": git_state(Path(__file__).resolve().parents[1]), "summary": summarize(rows), "rows": rows}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--corpus", type=Path, help="also verify every unit against the pinned corpus")
    args = parser.parse_args()
    if args.corpus:
        problems = verify_units(load(), args.corpus)
        if problems:
            raise SystemExit("\n".join(problems))
        print("units: all ranges and metadata match the pinned corpus")
    result = run()
    if args.out:
        atomic_write_json(args.out, result)
    print(json.dumps(result["summary"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
