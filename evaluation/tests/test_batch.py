import json
import shutil
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from evaluation import batch
from evaluation.common import read_jsonl
from evaluation.gold import build_inputs, check_inputs, load_gold, pairs
from evaluation.metrics import generation_evidence, pair_stability, self_test, supplementary
from evaluation.official import KIT_FILES, KitError, verify
from evaluation.report import build as build_report
from evaluation.report import build_parser
from evaluation.validate import validate_predictions

from .helpers import FIXTURES, GOLD, UNREACHABLE, write_jsonl


def row(key, **extra):
    return {"id": key, "answer": "жауап", "citations": ["X:1"], "retrieved": ["X:1#0"], "abstain": False,
            "llm_calls": 1, "latency_s": 2.0, **extra}


class GoldAndInputTests(unittest.TestCase):
    def test_input_has_only_id_and_question(self):
        with TemporaryDirectory() as tmp:
            gold = write_jsonl(Path(tmp) / "gold.jsonl", GOLD)
            info = build_inputs(gold, Path(tmp) / "q.jsonl")
            rows = [r for _, r in read_jsonl(Path(tmp) / "q.jsonl").rows]
        self.assertEqual(info["rows"], 6)
        self.assertTrue(all(set(r) == {"id", "question"} for r in rows))

    def test_input_with_leaked_fields_is_rejected(self):
        with TemporaryDirectory() as tmp:
            path = write_jsonl(Path(tmp) / "q.jsonl", [{"id": "D-001", "question": "q", "level": "simple"}, {"id": "D-001", "question": "q"}])
            problems = check_inputs(path, ["D-001", "D-002"])
        self.assertTrue(any("fields" in p for p in problems))
        self.assertTrue(any("duplicate" in p for p in problems))
        self.assertTrue(any("missing ids" in p for p in problems))

    def test_pairs_use_noise_suffix(self):
        with TemporaryDirectory() as tmp:
            rows = load_gold(write_jsonl(Path(tmp) / "gold.jsonl", GOLD))
        self.assertEqual([(c.id, n.id) for c, n in pairs(rows)],
                         [("D-001", "D-001_typo"), ("D-002", "D-002_lat"), ("D-003", "D-003_nokz")])

    def test_orphan_noise_row_is_an_error(self):
        with TemporaryDirectory() as tmp, self.assertRaises(ValueError):
            load_gold(write_jsonl(Path(tmp) / "gold.jsonl", GOLD[:1] + [{**GOLD[3], "id": "D-009_lat"}]))


class ValidationTests(unittest.TestCase):
    def test_finds_every_defect(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "pred.jsonl"
            lines = [row("D-001"), row("D-001"), row("D-999"), row("D-002", citations="X:2"),
                     row("D-003", debug=1), row("D-001_typo", answer="Traceback (most recent call last): boom"),
                     row("D-002_lat", answer="", abstain=False)]
            text = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in lines) + '{"id": "D-003_nokz", "answer": "үз'
            path.write_text(text, encoding="utf-8")
            result = validate_predictions(path, [g["id"] for g in GOLD], "C")
        codes = {p.code for p in result.errors}
        for code in ("duplicate_id", "extra_id", "wrong_type", "unknown_field", "technical_error_text",
                     "empty_answer", "incomplete_line", "missing_id"):
            self.assertIn(code, codes)
        self.assertEqual(result.missing_ids, ["D-003_nokz"])
        self.assertEqual(result.accepted, {})

    def test_mode_a_must_have_no_sources(self):
        with TemporaryDirectory() as tmp:
            path = write_jsonl(Path(tmp) / "a.jsonl", [row("D-001")])
            result = validate_predictions(path, ["D-001"], "A")
        self.assertIn("mode_a_sources", {p.code for p in result.errors})

    def test_clean_file_passes(self):
        with TemporaryDirectory() as tmp:
            path = write_jsonl(Path(tmp) / "c.jsonl", [row(g["id"]) for g in GOLD])
            result = validate_predictions(path, [g["id"] for g in GOLD], "C", corpus_ids={"X:1"})
        self.assertTrue(result.ok, result.problems)
        self.assertEqual(len(result.accepted), 6)


def batch_args(tmp: Path, *extra: str):
        questions = tmp / "q.jsonl"
        if not questions.exists():
            build_inputs(write_jsonl(tmp / "gold.jsonl", GOLD), questions)
        return batch.parser().parse_args([
            "run", "--product-root", str(tmp), "--questions", str(questions), "--index", str(tmp / "none.sqlite3"),
            "--corpus", str(tmp / "none.jsonl"), "--ollama-url", UNREACHABLE, "--out-root", str(tmp / "runs"),
            "--cli", sys.executable, str(FIXTURES / "fake_run.py"), *extra])


class BatchTests(unittest.TestCase):
    args = staticmethod(batch_args)

    def test_three_cli_calls_with_provenance(self):
        with TemporaryDirectory() as tmp:
            run_dir, manifest = batch.run(self.args(Path(tmp), "--model", "m-4b"))
            self.assertEqual(set(manifest["modes"]), {"A", "B", "C"})
            for mode, entry in manifest["modes"].items():
                self.assertEqual(entry["status"], "complete")
                self.assertEqual(entry["config"]["mode"], mode)
                self.assertIn("--mode", entry["attempts"][0]["command"])
                rows = [r for _, r in read_jsonl(run_dir / f"mode-{mode}" / "predictions.jsonl").rows]
                self.assertEqual(len(rows), 6)
            self.assertEqual(len({e["fingerprint"] for e in manifest["modes"].values()}), 3)

    def test_resume_reruns_only_missing_ids_and_refuses_other_configs(self):
        with TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            import os
            os.environ["FAKE_RUN"] = json.dumps({"fail_once_ids": ["D-002"], "marker": str(tmp / "marker")})
            try:
                run_dir, manifest = batch.run(self.args(tmp, "--model", "m-4b", "--modes", "C", "--no-cli-resume"))
                self.assertEqual(manifest["modes"]["C"]["status"], "incomplete")
                self.assertNotIn("--resume", manifest["modes"]["C"]["attempts"][0]["command"])
                resumed = self.args(tmp, "--resume", str(run_dir))
                _, manifest = batch.run(resumed)
            finally:
                os.environ.pop("FAKE_RUN")
            attempts = manifest["modes"]["C"]["attempts"]
            self.assertEqual([a["ids_requested"] for a in attempts], [6, 1])
            self.assertEqual(manifest["modes"]["C"]["status"], "complete")
            # A different model must not be merged into the same run.
            manifest_path = run_dir / "manifest.json"
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
            data["arguments"]["model"] = "m-8b"
            manifest_path.write_text(json.dumps(data), encoding="utf-8")
            with self.assertRaises(batch.ConfigMismatch):
                batch.run(self.args(tmp, "--resume", str(run_dir)))

    def test_cli_checkpoint_reuses_one_output_path(self):
        with TemporaryDirectory() as tmp:
            import os
            tmp = Path(tmp)
            os.environ["FAKE_RUN"] = json.dumps({"fail_once_ids": ["D-002"], "marker": str(tmp / "marker")})
            try:
                run_dir, _ = batch.run(self.args(tmp, "--modes", "B"))
                _, manifest = batch.run(self.args(tmp, "--resume", str(run_dir)))
            finally:
                os.environ.pop("FAKE_RUN")
        attempts = manifest["modes"]["B"]["attempts"]
        self.assertEqual([a["ids_requested"] for a in attempts], [6, 6])
        self.assertTrue(all("--resume" in a["command"] for a in attempts))
        outs = {a["command"][a["command"].index("--out") + 1] for a in attempts}
        self.assertEqual(len(outs), 1)
        self.assertEqual(manifest["modes"]["B"]["status"], "complete")

    def test_failed_exit_code_keeps_nothing(self):
        with TemporaryDirectory() as tmp:
            import os
            os.environ["FAKE_RUN"] = json.dumps({"exit_code": 3})
            try:
                _, manifest = batch.run(self.args(Path(tmp), "--modes", "B"))
            finally:
                os.environ.pop("FAKE_RUN")
        attempt = manifest["modes"]["B"]["attempts"][0]
        self.assertEqual(attempt["exit_code"], 3)
        self.assertIn("technical_error", attempt)
        self.assertEqual(manifest["modes"]["B"]["accepted"], 0)

    def test_unknown_fields_from_cli_are_rejected(self):
        with TemporaryDirectory() as tmp:
            import os
            os.environ["FAKE_RUN"] = json.dumps({"extra_field": True})
            try:
                _, manifest = batch.run(self.args(Path(tmp), "--modes", "C"))
            finally:
                os.environ.pop("FAKE_RUN")
        self.assertEqual(manifest["modes"]["C"]["status"], "incomplete")
        self.assertEqual(manifest["modes"]["C"]["attempts"][0]["validation"]["by_code"]["unknown_field"], 6)


class MetricTests(unittest.TestCase):
    def gold(self):
        with TemporaryDirectory() as tmp:
            return load_gold(write_jsonl(Path(tmp) / "g.jsonl", GOLD))

    def test_self_test_is_one_of_two(self):
        self.assertEqual(str(self_test()), "1/2")

    def test_pairs_and_slices(self):
        preds = {
            "D-001": {"retrieved": ["X:1#0"]}, "D-001_typo": {"retrieved": ["Q:1#0"] * 1 + ["X:1#4"]},
            "D-002": {"retrieved": ["X:2#0"]}, "D-002_lat": {"retrieved": []},
            "D-003": {"retrieved": ["X:3#0", "X:4#1"], "citations": ["X:3", "X:4"]},
            "D-003_nokz": {"retrieved": ["X:3#0"], "abstain": True},
        }
        pairs_result = pair_stability(self.gold(), preds)
        self.assertEqual(pairs_result["all"]["stable"]["numerator"], 2)
        self.assertEqual(pairs_result["lat"]["stable"], {"numerator": 0, "denominator": 1, "value": 0.0})
        extra = supplementary(self.gold(), preds, "C")
        self.assertEqual(extra["slices"]["all"]["empty_retrieval"]["numerator"], 1)
        self.assertEqual(extra["slices"]["complex"]["all_references_top5_multi"]["numerator"], 1)
        self.assertEqual(extra["slices"]["noise:complex"]["all_references_top5_multi"]["numerator"], 0)
        self.assertEqual(extra["slices"]["all"]["all_references_cited_multi"], {"numerator": 1, "denominator": 2, "value": 0.5})
        self.assertEqual(extra["slices"]["all"]["latency_missing"], 6)

    def test_retrieval_only_files_are_not_generation(self):
        self.assertFalse(generation_evidence({"a": {"llm_calls": 0}}, {"x": 1})["generation"])
        self.assertFalse(generation_evidence({"a": {"llm_calls": 1}}, None)["generation"])
        self.assertTrue(generation_evidence({"a": {"llm_calls": 1}}, {"x": 1})["generation"])


class ReportTests(unittest.TestCase):
    def test_report_from_batch_with_stub_evaluator(self):
        with TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            kit = tmp / "kit"
            kit.mkdir()
            shutil.copy(FIXTURES / "eval_rag_stub.py", kit / "eval_rag.py")
            with self.assertRaises(KitError):
                verify(kit)
            run_dir, _ = batch.run(batch_args(tmp, "--model", "m-4b"))
            args = build_parser().parse_args(["--run", str(run_dir), "--gold", str(tmp / "gold.jsonl"),
                                                  "--kit", str(kit), "--allow-unpinned-kit"])
            report = build_report(args)
            text = (run_dir / "report" / "report.md").read_text(encoding="utf-8")
        self.assertEqual(report["self_test"]["numerator"], 1)
        self.assertIn("не являются официальными", text)
        self.assertIn("| C | all | 6 | 6/6 |", text)
        self.assertEqual(set(report["official_noise_slices"]), {"lat", "nokz", "typo"})
        self.assertTrue(all(e["generation"] for e in report["generation_evidence"].values()))

    @unittest.skipUnless(Path("data/evaluation/kit/eval_rag.py").is_file(), "pinned evaluator not fetched")
    def test_pinned_evaluator_runs_on_fixture(self):
        self.assertEqual(set(verify(Path("data/evaluation/kit"))["files"]), set(KIT_FILES))
        with TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            gold = write_jsonl(tmp / "gold.jsonl", GOLD)
            pred = write_jsonl(tmp / "c.jsonl", [row(g["id"]) for g in GOLD])
            args = build_parser().parse_args(["--pred", f"C={pred}", "--gold", str(gold), "--out", str(tmp / "r")])
            report = build_report(args)
        self.assertTrue(report["kit"]["pinned"])
        self.assertAlmostEqual(report["official"]["C"]["simple"]["recall@5"], 1.0)
        self.assertFalse(report["generation_evidence"]["C"]["generation"])


if __name__ == "__main__":
    unittest.main()
