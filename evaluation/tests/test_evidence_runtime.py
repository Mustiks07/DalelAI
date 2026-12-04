"""The competition CLI still writes JSONL the evaluator accepts unchanged; checks need no model."""

import json
import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path

from dalel.answer import AnswerService
from dalel.contracts import Article, Passage
from evaluation import semantic_controls
from evaluation.validate import validate_predictions
from run import run_batch

RULE = "Жұмыс уақытының ұзақтығы тәулігіне он екі сағаттан аспауға тиіс."


class Index:
    article_obj = Article("T:1", "T", "Test", "1", "Тақырып", "in_force", False, None, None, RULE)

    def article(self, doc_id):
        return self.article_obj if doc_id == "T:1" else None

    def search(self, question, *, mode="C", limit=10):
        a = self.article_obj
        return [Passage(a.doc_id, "T:1#0", 0, len(a.text), a.text, a.title, a.act_status, False, None, None, 1.0)]


class Model:
    model = "stub"

    def slot(self):
        return nullcontext()

    def weight_digest(self):
        return "stub"

    def generate(self, messages, *, schema):
        prompt = json.loads(messages[-1]["content"])
        key = next(iter(prompt["sources"][0]["units"]))
        # Generated without the asked quantity: the shared path shows the quoted rule instead.
        return json.dumps({"claims": [{"section": 1, "part": "уақыт", "refs": [key], "status": "conditional",
                                       "text": "Жұмыс режиміне байланысты."}]})


class CompetitionExportTests(unittest.TestCase):
    def test_cli_jsonl_passes_the_evaluator_validation_unchanged(self):
        rows = [("Q-1", "Тәулігіне неше сағаттан артық жұмыс істетуге болмайды?"),
                ("Q-2", "Менің брондау нөмірім қандай?")]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "predictions.jsonl"
            run_batch(AnswerService(Index(), Model()), "C", rows, out)
            result = validate_predictions(out, ["Q-1", "Q-2"], "C", corpus_ids={"T:1"})
            exported = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
        self.assertTrue(result.ok, result.problems)
        self.assertIn("он екі сағаттан", exported[0]["answer"])
        self.assertEqual(exported[0]["citations"], ["T:1"])
        # The CLI never takes the resident shortcut: the record question still reports a model call.
        self.assertGreaterEqual(exported[1]["llm_calls"], 1)


class ControlTests(unittest.TestCase):
    def test_controls_have_no_false_refusal_and_known_open_cases(self):
        total = semantic_controls.run()["summary"]["total"]
        self.assertEqual(total["false_refusals"], 0)
        # Known open cases of the chosen variant B: specifics with no holder unit are not withdrawn.
        self.assertEqual(set(total["failed"]), {"ap-wrong-number", "as-wrong-authority", "cp-invented", "fm-no-norm"})


if __name__ == "__main__":
    unittest.main()
