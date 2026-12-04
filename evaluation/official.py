"""Fetch, verify and run the partner's original evaluator at a pinned revision.

    python -m evaluation.official fetch --dest data/evaluation/kit
    python -m evaluation.official verify --dest data/evaluation/kit

The evaluator is executed unmodified in an isolated interpreter (`python -I`).
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import subprocess
import sys
import urllib.request
from pathlib import Path
from types import ModuleType

from .common import atomic_write_text, sha256_file

REVISION = "436fbad5fac76f5d98225e4ad676bdb8029cb935"
REPOSITORY = "bigdata-blockchain-center/itfest2026-kazakh-legal-rag"
BASE_URL = f"https://huggingface.co/datasets/{REPOSITORY}/resolve/{REVISION}/kit"
KIT_FILES = {
    "eval_rag.py": "f5b7833211094cfae2a6ff10a9bfa3c16bfb300ddbe3face6e9175a1a85712d1",
    "judge_prompt.txt": "1f94aff60f973f2852d1e28815f7081c49f46245c94ca140e7074830bd916bdf",
    "README_eval.md": "0cc7914df979d41299c933b9623f560a8043f8d1bb3ab0887001ff9ceb4fef44",
}
DEFAULT_KIT = Path("data/evaluation/kit")


class KitError(RuntimeError):
    pass


def fetch(dest: Path, *, opener=urllib.request.urlopen) -> dict:
    dest.mkdir(parents=True, exist_ok=True)
    for name, expected in KIT_FILES.items():
        path = dest / name
        if path.is_file() and sha256_file(path) == expected:
            continue
        with opener(f"{BASE_URL}/{name}", timeout=60) as response:
            data = response.read()
        temp = path.with_suffix(path.suffix + ".part")
        temp.write_bytes(data)
        if sha256_file(temp) != expected:
            temp.unlink(missing_ok=True)
            raise KitError(f"{name}: downloaded bytes do not match the pinned SHA-256")
        temp.replace(path)
    return verify(dest)


def verify(dest: Path) -> dict:
    found = {}
    for name, expected in KIT_FILES.items():
        path = dest / name
        if not path.is_file():
            raise KitError(f"{path} is missing; run: python -m evaluation.official fetch --dest {dest}")
        actual = sha256_file(path)
        if actual != expected:
            raise KitError(f"{path}: SHA-256 {actual} differs from pinned {expected}")
        found[name] = actual
    return {"revision": REVISION, "repository": REPOSITORY, "files": found, "pinned": True}


def kit_provenance(kit: Path, *, allow_unpinned: bool = False) -> dict:
    try:
        return verify(kit)
    except KitError:
        if not allow_unpinned:
            raise
        path = kit / "eval_rag.py"
        return {"revision": None, "pinned": False,
                "files": {"eval_rag.py": sha256_file(path) if path.is_file() else None},
                "warning": "UNPINNED evaluator; results are not official"}


def run_official(kit: Path, gold: Path, preds: dict[str, Path], out_json: Path,
                 extra_args: list[str] | None = None, timeout: float = 3600) -> dict:
    """Run eval_rag.py exactly as documented; return its JSON and console output."""
    command = [sys.executable, "-I", "-X", "utf8", str(kit / "eval_rag.py"), "--gold", str(gold),
               "--pred", *[f"{name}={path}" for name, path in preds.items()], "--out", str(out_json),
               *(extra_args or [])]
    done = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", errors="replace",
                          timeout=timeout)
    if done.returncode != 0:
        raise KitError(f"eval_rag.py exited {done.returncode}: {done.stderr.strip()[-2000:]}")
    return {"results": json.loads(out_json.read_text(encoding="utf-8")),
            "stdout": done.stdout, "stderr": done.stderr, "command": command[1:]}


def load_module(kit: Path) -> ModuleType:
    """Import the evaluator to reuse its exact `art` and `REFUSAL` definitions."""
    spec = importlib.util.spec_from_file_location("partner_eval_rag", kit / "eval_rag.py")
    if spec is None or spec.loader is None:
        raise KitError(f"cannot import {kit / 'eval_rag.py'}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=("fetch", "verify"))
    parser.add_argument("--dest", type=Path, default=DEFAULT_KIT)
    args = parser.parse_args()
    try:
        result = fetch(args.dest) if args.action == "fetch" else verify(args.dest)
    except (KitError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(1)
    atomic_write_text(args.dest / "PROVENANCE.json", json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
