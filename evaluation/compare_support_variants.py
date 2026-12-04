"""Compare zero-latency variants of the support checks on the same recorded inputs.

    python -m evaluation.compare_support_variants --out runs/evidence/variants.json

A: omitted-quantity check only. B: A plus re-anchoring to the one sent unit that carries the
stated specifics, and withdrawal when they come from a unit answering the question worse.
C: B plus withdrawal of three or more specifics found nowhere in the context.
Inputs: synthetic controls, the either-basis matrix, archived answers re-checked without a
model, D-019 on a rebuilt identical context. Processing time is measured; no model is called.
"""

from __future__ import annotations

import argparse
import json
import time
from contextlib import contextmanager
from pathlib import Path

import dalel.answer as answer_module
import dalel.claim_support as support

from . import either_basis_matrix, semantic_controls
from .common import atomic_write_json
from .recheck_answers import recheck
from .replay_either_basis import scan

OBS = Path(__file__).resolve().parents[1] / "docs" / "evaluation" / "observations"


@contextmanager
def variant(name):
    saved = (support.ENABLED, support.INVENTED_MIN, answer_module.omitted_quantity)
    try:
        if name == "before":
            answer_module.omitted_quantity = lambda *a, **k: None
            support.ENABLED = False
        elif name == "A":
            support.ENABLED = False
        elif name == "C":
            support.INVENTED_MIN = 3
        yield
    finally:
        support.ENABLED, support.INVENTED_MIN, answer_module.omitted_quantity = saved


def measure(name, index):
    with variant(name):
        started = time.perf_counter()
        controls = semantic_controls.run()
        matrix = either_basis_matrix.run()
        archive = scan(OBS)
        d019 = [recheck(OBS / "d019-191bb46" / f, index)["recheck"] for f in ("D-019-answer.json", "D-019_nokz-answer.json")] \
            if index is not None else None
        elapsed = time.perf_counter() - started
    total = controls["summary"]["total"]
    return {"controls_passed": total["passed"], "controls_false_refusals": total["false_refusals"],
            "controls_wrongly_supported": total["wrongly_supported"], "controls_failed": total["failed"],
            "matrix": {k: matrix["summary"][k] for k in ("defects_passed", "false_refusals", "leaks")},
            "archive": {r["input"].split("observations/")[1]: {"status": r.get("status"), "claims": r.get("claims")}
                        for r in archive},
            "d019": d019, "processing_s": round(elapsed, 3),
            "answers_processed": len(controls["rows"]) + len(matrix["rows"]) + len(archive) + (2 if d019 else 0)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--index", type=Path, default=Path("data/search.sqlite3"))
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    index = None
    if args.index.is_file():
        from dalel.retrieval import LegalIndex
        index = LegalIndex(args.index)
    results = {name: measure(name, index) for name in ("before", "A", "B", "C")}
    base = results["before"]["archive"]
    for name, row in results.items():
        row["archive_changed_vs_before"] = sorted(k for k, v in row["archive"].items() if v != base.get(k))
    if args.out:
        atomic_write_json(args.out, {"kind": "zero_latency_variant_comparison", "new_model_calls": 0, "variants": results})
    for name, row in results.items():
        print(name, row["controls_passed"], "false_refusals", row["controls_false_refusals"],
              "wrongly_supported", row["controls_wrongly_supported"], "matrix", row["matrix"],
              "archive_changed", row["archive_changed_vs_before"],
              "d019", [r["citations"] for r in row["d019"]] if row["d019"] else None,
              f"{row['processing_s']}s/{row['answers_processed']}")


if __name__ == "__main__":
    main()
