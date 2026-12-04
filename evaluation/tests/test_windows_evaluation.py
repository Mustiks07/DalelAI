import hashlib
import json
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from evaluation import batch
from evaluation.common import git_state


class WindowsReleaseEvaluationTests(unittest.TestCase):
    def package(self, folder):
        subprocess.run(["git", "init", "-q", str(folder)], check=True)
        subprocess.run(["git", "-C", str(folder), "-c", "user.name=QA", "-c", "user.email=qa@example.invalid",
                        "commit", "-q", "--allow-empty", "-m", "parent checkout"], check=True)
        root = folder / "release"
        root.mkdir()
        commit = "7" * 40
        contents = {"VERSION.txt": f"git {commit}\ncorpus example\n", "run.py": "print('original')\n"}
        for name, body in contents.items():
            (root / name).write_bytes(body.encode())
        (root / "SHA256SUMS.txt").write_text("".join(
            f"{hashlib.sha256(body.encode()).hexdigest()}  {name}\n" for name, body in contents.items()), encoding="utf8")
        return root, commit

    def test_package_sha_and_changed_added_deleted_sources_inside_foreign_git(self):
        with TemporaryDirectory() as tmp:
            root, commit = self.package(Path(tmp))
            clean = git_state(root)
            self.assertEqual((clean["sha"], clean["dirty"], clean["source"]), (commit, False, "windows-bundle"))
            (root / "run.py").write_text("changed", encoding="utf8")
            (root / "extra.py").write_text("extra", encoding="utf8")
            changed = git_state(root)
            self.assertEqual(changed["dirty_files"], ["extra.py", "run.py"])
            (root / "run.py").unlink()
            self.assertNotEqual(git_state(root)["diff_sha256"], changed["diff_sha256"])
            (root / "VERSION.txt").write_text(f"git {'8' * 40}\n", encoding="utf8")
            with self.assertRaisesRegex(ValueError, "VERSION.txt"):
                git_state(root)

    def test_resume_refuses_new_code_even_before_any_finished_mode(self):
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            root, _ = self.package(base)
            inputs = base / "questions.jsonl"
            inputs.write_text('{"id":"Q","question":"Question?"}\n', encoding="utf8")
            args = batch.parser().parse_args(["run", "--product-root", str(root), "--questions", str(inputs),
                  "--out-root", str(base / "runs"), "--ollama-url", ""])
            with patch.object(batch, "run_mode", side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
                batch.run(args)
            out, = (base / "runs").iterdir()
            self.assertEqual(json.loads((out / "manifest.json").read_text(encoding="utf8"))["modes"], {})
            (root / "run.py").write_text("changed", encoding="utf8")
            args = batch.parser().parse_args(["run", "--resume", str(out)])
            with self.assertRaisesRegex(batch.ConfigMismatch, "product_dirty_diff"):
                batch.run(args)
