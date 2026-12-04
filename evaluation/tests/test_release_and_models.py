import ast
import json
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from evaluation import compare_models, release_check
from evaluation.common import percentile
from evaluation.gold import build_inputs
from evaluation.references import quote_span, verify

from .helpers import FIXTURES, GOLD, JsonServer, make_pdf, write_jsonl

ROOT = Path(__file__).resolve().parents[2]


class FakeOllama:
    def __init__(self):
        self.loaded: set[str] = {"qwen3.5:4b-q4_K_M"}

    def route(self, method, path, body):
        if path == "/api/version":
            return 200, {"version": "0.0-test"}
        if path == "/api/tags":
            return 200, {"models": [{"name": "qwen3.5:4b-q4_K_M", "digest": "d4"}, {"name": "qwen3:8b-q4_K_M", "digest": "d8"}]}
        if path == "/api/ps":
            return 200, {"models": [{"name": n, "size_vram": 4_000_000_000} for n in sorted(self.loaded)]}
        if path == "/api/generate" and body.get("keep_alive") == 0:
            self.loaded.discard(body["model"])
            return 200, {"done": True}
        return 404, {"error": "no route"}


class ModelComparisonTests(unittest.TestCase):
    def test_compares_both_models_on_the_same_questions(self):
        ollama = FakeOllama()
        with TemporaryDirectory() as tmp, JsonServer(ollama.route) as server:
            tmp = Path(tmp)
            build_inputs(write_jsonl(tmp / "gold.jsonl", GOLD), tmp / "q.jsonl")
            parser_args = [
                "--product-root", str(tmp), "--questions", str(tmp / "q.jsonl"), "--limit", "4", "--cold",
                "--models", "qwen3.5:4b-q4_K_M", "qwen3:8b-q4_K_M", "absent:1b", "--ollama-url", server.url,
                "--cli", sys.executable, str(FIXTURES / "fake_run.py"), "--nvidia-smi", sys.executable,
                str(FIXTURES / "fake_smi.py"), "--sample-interval", "0.05", "--out-root", str(tmp / "cmp"),
                "--index", str(tmp / "none"), "--corpus", str(tmp / "none")]
            args = compare_models.build_parser().parse_args(parser_args)
            result = compare_models.compare(args)
            protocol = (Path(result["out"]) / "protocol.md").read_text(encoding="utf-8")
        four, eight, absent = (result["models"][m] for m in ("qwen3.5:4b-q4_K_M", "qwen3:8b-q4_K_M", "absent:1b"))
        self.assertEqual(four["measured"]["rows"], 4)
        self.assertEqual(four["measured"]["first_latency_s"], 1.0)
        self.assertEqual(four["measured"]["warm_p50_s"], 3.0)
        self.assertFalse(four["loaded_before_run"])
        self.assertEqual(eight["vram"]["peak_mib"], 3123)
        self.assertIn("RTX 3050", result["environment"]["gpu"][0])
        self.assertIn("skipped", absent)
        self.assertIn("| qwen3:8b-q4_K_M |", protocol)

    def test_percentile_nearest_rank(self):
        self.assertEqual(percentile([1, 2, 3, 4], 0.5), 2)
        self.assertEqual(percentile(list(range(1, 21)), 0.95), 19)
        self.assertIsNone(percentile([], 0.5))


class ReleaseCheckTests(unittest.TestCase):
    def repo(self, tmp: Path) -> str:
        def git(*args):
            return subprocess.run(["git", "-C", str(tmp), *args], check=True, capture_output=True, text=True).stdout.strip()
        git("init", "-q")
        git("config", "user.email", "t@example.invalid")
        git("config", "user.name", "t")
        (tmp / "README.md").write_text("python -m dalel.prepare; python -m dalel.server; python run.py", encoding="utf-8")
        (tmp / ".gitignore").write_text("data/\nruns/\nsubmission/\n", encoding="utf-8")
        git("add", ".")
        git("commit", "-qm", "init")
        git("tag", "final")
        return git("rev-parse", "HEAD")

    def test_measures_actual_artifacts_without_touching_them(self):
        with TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            sha = self.repo(tmp)
            write_jsonl(tmp / "data/evaluation/dev_questions.jsonl", GOLD)
            make_pdf(tmp / "submission/description.pdf", 6)
            make_pdf(tmp / "submission/slides.pdf", 6)
            (tmp / "submission/journal.md").write_text("## 1\nРешение: да\nПроверка: тест\n## 2\nРешение: нет\n", encoding="utf-8")
            row = lambda k: {"id": k, "answer": "a", "citations": [], "retrieved": [], "abstain": False}
            for mode in "ABC":
                write_jsonl(tmp / f"runs/{mode}.jsonl", [row(g["id"]) for g in GOLD])
            before = {p: p.read_bytes() for p in (tmp / "submission").iterdir()}
            manifest = {"repository": "https://github.com/example/none", "ref": "final", "sha": sha, "artifacts": {
                "description_pdf": "submission/description.pdf", "slides_pdf": "submission/slides.pdf",
                "video": "submission/missing.mp4", "ai_journal": "submission/journal.md",
                "predictions": {m: f"runs/{m}.jsonl" for m in "ABC"}}}
            checklist = release_check.check(manifest, tmp, offline=True, launch=False)
            after = {p: p.read_bytes() for p in (tmp / "submission").iterdir()}
        status = {i["area"]: i["status"] for i in checklist.items}
        self.assertEqual(before, after)
        self.assertEqual(status["SHA"], "PASS")
        self.assertEqual(status["Тег/ветка"], "PASS")
        self.assertEqual(status["Описание"], "FAIL")   # 6 pages > 5
        self.assertEqual(status["Слайды PDF"], "PASS")
        self.assertEqual(status["Видео"], "FAIL")
        self.assertEqual(status["Журнал ИИ"], "MANUAL")  # entry 2 has no check
        self.assertEqual(status["Предсказания A"], "PASS")
        self.assertEqual(status["Предсказания B"], "PASS")
        self.assertEqual(status["Демоданные dev_questions.jsonl"], "FAIL")  # fixture is not the official gold
        self.assertEqual(status["SHA на GitHub"], "NOT CHECKED")

    def test_pdf_pages_with_and_without_pypdf(self):
        with TemporaryDirectory() as tmp:
            path = make_pdf(Path(tmp) / "x.pdf", 7)
            self.assertEqual(release_check.pdf_pages(path)[0], 7)
            data = path.read_bytes()
        counts = [int(a or b) for a, b in release_check.PAGES_COUNT.findall(data)]  # fallback parser
        self.assertEqual(max(counts), 7)


class IsolationTests(unittest.TestCase):
    def test_product_never_imports_the_evaluator(self):
        offenders = []
        product_files = list((ROOT / "dalel").rglob("*.py")) + [p for p in (ROOT / "run.py",) if p.exists()]
        for path in product_files:
            tree = ast.parse(path.read_text(encoding="utf-8"))
            for node in ast.walk(tree):
                names = [a.name for a in node.names] if isinstance(node, ast.Import) else \
                    [node.module or ""] if isinstance(node, ast.ImportFrom) else []
                if any(n == "evaluation" or n.startswith("evaluation.") for n in names):
                    offenders.append(str(path))
            text = path.read_text(encoding="utf-8")
            if "two_source.json" in text or "robustness.json" in text:
                offenders.append(str(path))
        self.assertEqual(offenders, [])

    def test_evaluator_is_not_packaged_with_the_product(self):
        text = (ROOT / "pyproject.toml").read_text(encoding="utf-8")
        self.assertIn('include = ["dalel*"]', text)


class ReferenceTests(unittest.TestCase):
    def test_quote_must_be_unique(self):
        corpus = {"A:1": {"text": "сөз сөз"}}
        with self.assertRaises(ValueError):
            quote_span(corpus, "A:1", "сөз")
        self.assertEqual(quote_span({"A:1": {"text": "бір екі"}}, "A:1", "екі").start, 4)

    @unittest.skipUnless((ROOT / "data/corpus.jsonl").is_file(), "pinned corpus not prepared")
    def test_cases_match_the_pinned_corpus(self):
        report = verify(ROOT / "data/corpus.jsonl")
        self.assertEqual(report["errors"], [])
        self.assertTrue(all(row["applicable_by_metadata"] for rows in report["cases"].values() for row in rows))


if __name__ == "__main__":
    unittest.main()
