"""Download and verify the pinned public dataset, or verify existing files offline."""

import argparse
import hashlib
import http.client
import shutil
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

from .contracts import SNAPSHOT

BASE_URL = f"https://huggingface.co/datasets/bigdata-blockchain-center/itfest2026-kazakh-legal-rag/resolve/{SNAPSHOT}/data"
FILES = (
    ("corpus.jsonl", "corpus.jsonl", "dcbe58cb4ee6c9b2862102d05d1543035f0806576fb5d9aee56155d759f1d0e0"),
    ("dev_questions.jsonl", "evaluation/dev_questions.jsonl", "e57530ada6bf1e1c5605b2f9ae0b867857f5f3bfeae7caea69bd2bfb20be5a71"),
)


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download_verified(source_name: str, target: Path, expected: str) -> None:
    url = f"{BASE_URL}/{source_name}"
    for suffix in ("?download=true", ""):
        try:
            with urllib.request.urlopen(url + suffix, timeout=90) as response, target.open("wb") as stream:
                shutil.copyfileobj(response, stream)
            if digest(target) == expected:
                return
            raise ValueError(f"Downloaded bytes do not match SHA-256: {source_name}")
        except (OSError, http.client.HTTPException, ValueError) as exc:
            if not suffix:
                raise ValueError(f"Cannot verify {source_name} after two download attempts: {exc}") from exc
            print(f"Retrying pinned source {source_name} after {exc}", file=sys.stderr)


def prepare(output: Path, *, offline: bool = False) -> None:
    for source_name, local_name, expected in FILES:
        dest = output / local_name
        if dest.is_file() and digest(dest) == expected:
            print(f"Verified {dest}")
            continue
        if offline:
            raise ValueError(f"Missing file or incorrect SHA-256: {dest}")
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=dest.parent, prefix=dest.name + ".", suffix=".part", delete=False) as tmp:
            tmp_path = Path(tmp.name)
        try:
            download_verified(source_name, tmp_path, expected)
            tmp_path.replace(dest)
            print(f"Prepared {dest}")
        finally:
            tmp_path.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("data"))
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    try:
        prepare(args.output, offline=args.offline)
    except (OSError, ValueError, urllib.error.URLError) as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
