"""Small shared helpers: strict JSONL, atomic writes, digests and provenance."""

from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any, Iterable

# Environment variables that describe a run. Secrets never appear here.
ENV_WHITELIST = (
    "DALEL_INDEX", "DALEL_MODEL", "DALEL_OLLAMA_URL", "DALEL_MODEL_DIGEST",
    "DALEL_CPU_ONLY", "DALEL_MODEL_TIMEOUT_S",
    "OLLAMA_NUM_PARALLEL", "OLLAMA_MAX_LOADED_MODELS", "OLLAMA_KEEP_ALIVE",
    "OLLAMA_FLASH_ATTENTION", "OLLAMA_KV_CACHE_TYPE", "OLLAMA_CONTEXT_LENGTH",
    "CUDA_VISIBLE_DEVICES",
)


@dataclass
class JsonlIssue:
    line: int
    code: str
    message: str


@dataclass
class JsonlRead:
    rows: list[tuple[int, Any]] = field(default_factory=list)
    issues: list[JsonlIssue] = field(default_factory=list)


def read_jsonl(path: Path) -> JsonlRead:
    """Read JSONL line by line, reporting rather than hiding defects."""
    result = JsonlRead()
    data = Path(path).read_bytes()
    if data.startswith(b"\xef\xbb\xbf"):
        result.issues.append(JsonlIssue(1, "bom", "file starts with a UTF-8 BOM"))
        data = data[3:]
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as exc:
        result.issues.append(JsonlIssue(0, "encoding", f"not valid UTF-8: {exc}"))
        return result
    lines = text.split("\n")
    unterminated = lines[-1] != ""
    if not unterminated:
        lines = lines[:-1]
    for number, line in enumerate(lines, 1):
        last = number == len(lines)
        if not line.strip():
            result.issues.append(JsonlIssue(number, "blank_line", "blank line"))
            continue
        try:
            value = json.loads(line)
        except json.JSONDecodeError as exc:
            code = "incomplete_line" if last and unterminated else "invalid_json"
            result.issues.append(JsonlIssue(number, code, f"cannot parse JSON: {exc.msg}"))
            continue
        if last and unterminated:
            result.issues.append(JsonlIssue(number, "no_final_newline", "last line has no newline; write may be unfinished"))
        result.rows.append((number, value))
    return result


def load_jsonl(path: Path) -> list[dict]:
    """Load a trusted JSONL file (gold, our own outputs); raise on any defect."""
    read = read_jsonl(path)
    fatal = [issue for issue in read.issues if issue.code not in ("bom", "no_final_newline")]
    if fatal:
        issue = fatal[0]
        raise ValueError(f"{path}:{issue.line}: {issue.message}")
    return [row for _, row in read.rows]


def dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=False)


def atomic_write_text(path: Path, text: str) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", newline="\n", dir=path.parent,
                                     prefix=path.name + ".", suffix=".part", delete=False) as stream:
        stream.write(text)
        temp = Path(stream.name)
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def atomic_write_json(path: Path, value: Any) -> None:
    atomic_write_text(path, json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def atomic_write_jsonl(path: Path, rows: Iterable[Any]) -> None:
    atomic_write_text(path, "".join(dumps(row) + "\n" for row in rows))


def sha256_file(path: Path) -> str:
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def fingerprint(config: dict) -> str:
    return sha256_text(json.dumps(config, ensure_ascii=False, sort_keys=True))


def git(root: Path, *args: str) -> str | None:
    try:
        done = subprocess.run(["git", "-C", str(root), *args], capture_output=True, timeout=30,
                              text=True, encoding="utf-8", errors="replace")
    except (OSError, subprocess.SubprocessError):
        return None
    return done.stdout.strip() if done.returncode == 0 else None


def bundle_state(root: Path) -> dict:
    version, manifest = root / "VERSION.txt", root / "SHA256SUMS.txt"
    if not version.is_file() or not manifest.is_file():
        raise ValueError("Incomplete Windows release: VERSION.txt and SHA256SUMS.txt are both required")
    expected = {}
    for line in manifest.read_text(encoding="utf-8-sig").splitlines():
        match = re.fullmatch(r"([a-f0-9]{64})  (.+)", line)
        if not match:
            raise ValueError("Invalid SHA256SUMS.txt entry")
        checksum, name = match.groups()
        path = PurePosixPath(name)
        if path.is_absolute() or ".." in path.parts or path.as_posix() != name or ":" in name or "\\" in name or name in expected:
            raise ValueError(f"Invalid release manifest path: {name}")
        expected[name] = checksum
    if expected.get("VERSION.txt") != sha256_file(version):
        raise ValueError("VERSION.txt does not match the Windows release manifest")
    commits = re.findall(r"^git ([a-f0-9]{40}|[a-f0-9]{64})$", version.read_text(encoding="utf-8-sig"), re.M)
    if len(commits) != 1 or "run.py" not in expected:
        raise ValueError("Missing release commit or run.py checksum")
    sources = {name for name in expected if name.endswith(".py")}
    # Also detect added modules that can shadow imports. Generated results are outside product code.
    for here, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in {".git", ".local", ".venv", "__pycache__", "node_modules", "runs"}]
        sources.update((Path(here) / name).relative_to(root).as_posix() for name in files if name.endswith(".py"))
    changes = {}
    for name in sorted(sources):
        local = root / name
        actual = sha256_file(local) if local.is_file() else None
        if actual != expected.get(name):
            changes[name] = actual
    return {"sha": commits[0], "branch": None, "source": "windows-bundle",
            "manifest_sha256": sha256_file(manifest), "dirty": bool(changes), "dirty_files": list(changes),
            "diff_sha256": fingerprint(changes) if changes else None}


def git_state(root: Path) -> dict:
    """Commit, dirtiness and a digest of uncommitted changes of a checkout."""
    root = root.resolve()
    if (root / "VERSION.txt").exists() or (root / "SHA256SUMS.txt").exists():
        return bundle_state(root)
    # A caller may unpack or copy a product into someone else's Git checkout.
    if not (root / ".git").exists():
        return {"sha": None, "branch": None, "dirty": False, "dirty_files": [], "diff_sha256": None}
    sha = git(root, "rev-parse", "HEAD")
    status = git(root, "status", "--porcelain", "--untracked-files=normal")
    diff = git(root, "diff", "HEAD") if status else ""
    return {
        "sha": sha,
        "branch": git(root, "rev-parse", "--abbrev-ref", "HEAD"),
        "dirty": bool(status),
        "dirty_files": status.splitlines() if status else [],
        "diff_sha256": sha256_text(diff or "") if status else None,
    }


def gpu_info(command: list[str] | None = None) -> list[str]:
    exe = command or ([shutil.which("nvidia-smi")] if shutil.which("nvidia-smi") else None)
    if not exe:
        return []
    try:
        done = subprocess.run([*exe, "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader"],
                              capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return []
    return done.stdout.splitlines() if done.returncode == 0 else []


def http_json(url: str, body: Any = None, *, timeout: float = 10.0, method: str | None = None) -> Any:
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(url, data, {"Content-Type": "application/json"}, method=method)
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def ollama_state(base_url: str, model: str | None) -> dict:
    """Version, pulled digest and loaded state of a model; errors are recorded, not raised."""
    state: dict[str, Any] = {"url": base_url, "model": model}
    if not base_url:
        state["error"] = "not queried (empty Ollama URL)"
        return state
    base = base_url.rstrip("/")
    try:
        state["version"] = http_json(base + "/api/version", timeout=5).get("version")
        tags = http_json(base + "/api/tags", timeout=5).get("models", [])
        found = next((row for row in tags if model in (row.get("name"), row.get("model"))), None)
        state["digest"] = found.get("digest") if found else None
        state["details"] = found.get("details") if found else None
        loaded = http_json(base + "/api/ps", timeout=5).get("models", [])
        running = next((row for row in loaded if model in (row.get("name"), row.get("model"))), None)
        state["loaded"] = running is not None
        state["size_vram"] = running.get("size_vram") if running else None
    except Exception as exc:  # noqa: BLE001 - any failure is evidence, not a crash
        state["error"] = f"{type(exc).__name__}: {exc}"
    return state


def environment(ollama_url: str | None = None, model: str | None = None,
                nvidia_smi: list[str] | None = None) -> dict:
    env = {
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "machine": platform.machine(),
        "processor": platform.processor(),
        "cpu_count": os.cpu_count(),
        "env": {name: os.environ[name] for name in ENV_WHITELIST if name in os.environ},
        "gpu": gpu_info(nvidia_smi),
    }
    if ollama_url:
        env["ollama"] = ollama_state(ollama_url, model)
    return env


def percentile(values: list[float], q: float) -> float | None:
    """Nearest-rank percentile; None for no data."""
    if not values:
        return None
    ordered = sorted(values)
    rank = max(1, -(-int(q * 100) * len(ordered) // 100))  # ceil(q*n)
    return ordered[min(rank, len(ordered)) - 1]
