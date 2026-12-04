"""Build a clearly labelled DIAGNOSTIC evaluation run from test fixtures and its scorecard.

    python -m evaluation.tests.scorecard_demo --out evaluation/demo/scorecard-diagnostic.html

Same path as `DalelAI.ps1 -Action Evaluate`: id+question inputs, `evaluation.batch`,
`evaluation.report`, then `evaluation.scorecard`. Everything else is a fixture: the
fake CLI (no model), a stub evaluator (not the partner's, so the report is unpinned),
eight synthetic questions. Mode B is deliberately not run, one mode-C row has a wrong
field type, and one question contains HTML special characters. None of these numbers
are measurements of DalelAI.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

from evaluation import batch, report, scorecard
from evaluation.common import atomic_write_json
from evaluation.gold import build_inputs

from .helpers import FIXTURES, GOLD, UNREACHABLE, write_jsonl

HTML_QUESTION = 'Жұмыс <b>уақыты</b> & "демалыс" \'</script><script>alert(1)</script>\' <!-- 5 < 6 > 4 -->?'
SCORECARD_GOLD = GOLD + [
    {"id": "D-004", "level": "simple", "question": HTML_QUESTION, "gold_articles": ["X:7"], "reference_answer": "жауап"},
    {"id": "D-004_typo", "level": "noise", "noise_type": "typo", "question": HTML_QUESTION.replace("уақыты", "уақты"),
     "gold_articles": ["X:7"], "reference_answer": "жауап"},
]
MALFORMED_ID = "D-002"
LABEL = "диагностика: фикстуры evaluation/tests — поддельный CLI без модели, заглушка оценщика, 8 синтетических вопросов"


def build_run(base: Path, modes: tuple[str, ...] = ("A", "C"), *, make_report: bool = True) -> Path:
    """Create <base>/runs/evaluation/diagnostic-fixture like Evaluate would."""
    product = base / "product"
    product.mkdir(parents=True, exist_ok=True)
    gold = write_jsonl(base / "gold" / "dev_questions.jsonl", SCORECARD_GOLD)
    run = base / "runs" / "evaluation" / "diagnostic-fixture"
    inputs = run / "inputs" / "questions.jsonl"
    meta = build_inputs(gold, inputs)
    meta.update(device="diagnostic-fixture", root="product", data="fixture", ollama_url=UNREACHABLE)
    atomic_write_json(run / "evaluation.json", meta)
    args = batch.parser().parse_args([
        "run", "--product-root", str(product), "--questions", str(inputs), "--model", "diag-fixture-model",
        "--index", str(base / "no-index.sqlite3"), "--corpus", str(base / "no-corpus.jsonl"), "--ollama-url", UNREACHABLE,
        "--out-root", str(base / "unused"), "--cli", sys.executable, str(FIXTURES / "fake_run.py"), "--modes", *modes])
    previous = os.environ.get("FAKE_RUN")
    os.environ["FAKE_RUN"] = json.dumps({"malformed_ids": [MALFORMED_ID], "malformed_modes": "C", "echo_question": True})
    try:
        batch.run(args, new_run_dir=run)
    finally:
        if previous is None:
            os.environ.pop("FAKE_RUN", None)
        else:
            os.environ["FAKE_RUN"] = previous
    if make_report:
        kit = base / "stub-kit"
        kit.mkdir(exist_ok=True)
        shutil.copy(FIXTURES / "eval_rag_stub.py", kit / "eval_rag.py")
        report.build(report.build_parser().parse_args(
            ["--run", str(run), "--gold", str(gold), "--kit", str(kit), "--allow-unpinned-kit"]))
    return run


def build_demo(out: Path) -> tuple[Path, dict]:
    with tempfile.TemporaryDirectory() as tmp:
        run = build_run(Path(tmp))
        return scorecard.build(run, out, label=LABEL)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=Path("evaluation/demo/scorecard-diagnostic.html"))
    args = parser.parse_args()
    target, state = build_demo(args.out.resolve())
    print(f"written {target}: diagnostic={len(state['diagnostic'])} incomplete={len(state['incomplete'])}")


if __name__ == "__main__":
    main()
