"""Read-only preflight for a DalelAI checkout on the demonstration computer."""

import argparse
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

from .prepare import FILES, digest


def inspect_models(base_url: str, requested: str) -> dict:
    try:
        with urllib.request.urlopen(base_url.rstrip("/") + "/api/tags", timeout=5) as response:
            models = json.load(response)["models"]
        model = next((row for row in models if row.get("name") == requested or row.get("model") == requested), None)
        return {"ok": model is not None, "model": requested, "digest": model.get("digest") if model else None}
    except (OSError, ValueError, KeyError, TypeError) as exc:
        return {"ok": False, "model": requested, "error": str(exc)}


def inspect_gpu() -> list[str]:
    executable = shutil.which("nvidia-smi")
    if executable is None:
        return []
    try:
        result = subprocess.run(
            [executable, "--query-gpu=name,memory.total,memory.free,driver_version", "--format=csv,noheader"],
            check=True, capture_output=True, text=True, timeout=8,
        )
    except (OSError, subprocess.SubprocessError):
        return []
    return result.stdout.splitlines()


def inspect_checkout(data: Path, index: Path, ui: Path, model: str, ollama_url: str) -> dict:
    datasets = {}
    for _, relative, expected in FILES:
        path = data / relative
        try:
            checksum = digest(path) if path.is_file() else None
            datasets[relative] = {"ok": checksum == expected, "sha256": checksum}
        except OSError as exc:
            datasets[relative] = {"ok": False, "error": str(exc)}
    return {
        "python": sys.version.split()[0],
        "data": datasets,
        "index_file": index.is_file(),
        "frontend_entry": (ui / "index.html").is_file(),
        "ollama": inspect_models(ollama_url, model),
        "nvidia_gpu_total_free_driver": inspect_gpu(),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--index", type=Path, default=None)
    parser.add_argument("--ui", type=Path, default=Path("web/dist"))
    parser.add_argument("--model", default=os.environ.get("DALEL_MODEL", "qwen3.5:4b-q4_K_M"))
    parser.add_argument("--ollama-url", default=os.environ.get("DALEL_OLLAMA_URL", "http://127.0.0.1:11434"))
    parser.add_argument("--require-ready", action="store_true", help="Exit 1 if a release prerequisite is absent.")
    args = parser.parse_args()
    index = args.index or Path(os.environ.get("DALEL_INDEX", args.data / "search.sqlite3"))
    result = inspect_checkout(args.data, index, args.ui, args.model, args.ollama_url)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    ready = result["index_file"] and result["frontend_entry"] and result["ollama"]["ok"]
    if args.require_ready and not (ready and all(entry["ok"] for entry in result["data"].values())):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
