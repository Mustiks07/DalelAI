"""Run the shared competition CLI three times (A, B, C) with full provenance.

    python -m evaluation.batch run --product-root . \
        --questions runs/evaluation/inputs/questions.jsonl \
        --model qwen3.5:4b-q4_K_M --index data/search.sqlite3 --out-root runs/evaluation
    python -m evaluation.batch run --resume runs/evaluation/<run-id>

Every mode runs `python run.py --questions Q --out OUT --mode M --model X --index I --resume`.
Each run directory is bound to one configuration fingerprint (product commit,
uncommitted diff, model and its digest, index, corpus, input, CLI arguments,
whitelisted environment). A resume is refused when the fingerprint changed, so
results of different configurations never mix. By default the CLI's own
checkpoint (`--resume`) carries finished rows across a crash; with
--no-cli-resume only the missing ids are sent again.
Accepted rows are merged by id and written atomically.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from .common import (ENV_WHITELIST, atomic_write_json, atomic_write_jsonl, environment, fingerprint,
                     git_state, load_jsonl, ollama_state, sha256_file)
from .gold import check_inputs
from .validate import validate_predictions

MODES = ("A", "B", "C")
DEFAULT_MODEL = "qwen3.5:4b-q4_K_M"
DEFAULT_OLLAMA = "http://127.0.0.1:11434"


class ConfigMismatch(RuntimeError):
    pass


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def digest_or_none(path: Path | None) -> str | None:
    return sha256_file(path) if path and Path(path).is_file() else None


def build_config(args: argparse.Namespace, mode: str) -> dict:
    """Everything that may change an answer. Paths are recorded with digests."""
    root = Path(args.product_root).resolve()
    git = git_state(root)
    ollama = ollama_state(args.ollama_url, args.model)
    return {
        "mode": mode,
        "product_sha": git["sha"],
        "product_dirty_diff": git["diff_sha256"],
        **({"package_manifest_sha256": git["manifest_sha256"]} if "manifest_sha256" in git else {}),
        "model": args.model,
        "model_digest": ollama.get("digest"),
        "index_sha256": digest_or_none(args.index),
        "corpus_sha256": digest_or_none(args.corpus),
        "questions_sha256": sha256_file(args.questions),
        "cli": list(args.cli),
        "extra_args": list(args.extra_arg or []),
        "cli_resume": bool(args.cli_resume),
        "env": {name: os.environ[name] for name in ENV_WHITELIST if name in os.environ},
    }


def cli_command(args: argparse.Namespace, mode: str, questions: Path, out: Path) -> list[str]:
    command = [*args.cli, "--questions", str(Path(questions).resolve()), "--out", str(Path(out).resolve()),
               "--mode", mode, "--model", args.model]
    if args.index:
        command += ["--index", str(Path(args.index).resolve())]
    if args.cli_resume:
        command.append("--resume")
    return command + list(args.extra_arg or [])


def run_mode(args: argparse.Namespace, run_dir: Path, mode: str, manifest: dict) -> dict:
    mode_dir = run_dir / f"mode-{mode}"
    final = mode_dir / "predictions.jsonl"
    expected = [str(row["id"]) for row in load_jsonl(args.questions)]
    config = build_config(args, mode)
    shared = {k: v for k, v in config.items() if k != "mode"}
    if "shared_config" in manifest and shared != manifest["shared_config"]:
        changed = sorted(k for k in set(shared) | set(manifest["shared_config"]) if shared.get(k) != manifest["shared_config"].get(k))
        raise ConfigMismatch(f"Run configuration changed ({', '.join(changed)}); start a new run, not a resume")
    config_fp = fingerprint(config)
    entry = manifest["modes"].get(mode)
    if entry and entry["fingerprint"] != config_fp:
        changed = sorted(k for k in config if config[k] != entry["config"].get(k))
        if entry.get("accepted"):
            raise ConfigMismatch(f"mode {mode}: configuration changed ({', '.join(changed)}); start a new run")
        # Nothing was accepted under the old configuration, so nothing can mix.
        entry.setdefault("superseded", []).append({"fingerprint": entry["fingerprint"], "changed": changed})
        entry.update(config=config, fingerprint=config_fp)
    entry = entry or {"config": config, "fingerprint": config_fp, "attempts": []}
    manifest["modes"][mode] = entry

    accepted: dict[str, dict] = {}
    if final.is_file():
        previous = validate_predictions(final, expected, mode)
        accepted = previous.accepted
    todo = [key for key in expected if key not in accepted]
    if not todo:
        entry["status"] = "complete"
        return entry

    number = len(entry["attempts"]) + 1
    attempt_dir = mode_dir / "attempts" / str(number)
    attempt_dir.mkdir(parents=True, exist_ok=True)
    questions = args.questions
    if args.cli_resume:
        # The shared CLI keeps finished rows in <out>.resume.sqlite3 and checks its own
        # fingerprint; the same full input and output path let a retry reuse them.
        todo = expected
        out = mode_dir / "cli" / "predictions.jsonl"
        out.parent.mkdir(parents=True, exist_ok=True)
    else:
        if len(todo) != len(expected):  # resume: only the missing ids
            wanted = set(todo)
            questions = attempt_dir / "questions.jsonl"
            atomic_write_jsonl(questions, [row for row in load_jsonl(args.questions) if str(row["id"]) in wanted])
        out = attempt_dir / "predictions.jsonl"
    command = cli_command(args, mode, questions, out)
    env = dict(os.environ)
    # UTF-8 console output keeps Kazakh error messages readable in the logs.
    env.update({"DALEL_MODEL": args.model, "DALEL_OLLAMA_URL": args.ollama_url,
                "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"})
    if args.index:
        env["DALEL_INDEX"] = str(Path(args.index).resolve())
    record = {"attempt": number, "started": now(), "command": command, "ids_requested": len(todo),
              "cache_state_before": ollama_state(args.ollama_url, args.model).get("loaded")}
    started = time.perf_counter()
    try:
        with (attempt_dir / "stdout.log").open("w", encoding="utf-8") as stdout, \
             (attempt_dir / "stderr.log").open("w", encoding="utf-8") as stderr:
            done = subprocess.run(command, cwd=args.product_root, env=env, stdout=stdout, stderr=stderr,
                                  timeout=args.timeout, encoding="utf-8", errors="replace")
        record["exit_code"] = done.returncode
    except subprocess.TimeoutExpired:
        record["exit_code"] = None
        record["technical_error"] = f"timeout after {args.timeout}s"
    except OSError as exc:
        record["exit_code"] = None
        record["technical_error"] = f"cannot start CLI: {exc}"
    record["wall_s"] = round(time.perf_counter() - started, 3)
    record["finished"] = now()
    if record.get("exit_code") not in (0, None):
        record["technical_error"] = f"CLI exited with code {record['exit_code']}"
        record["stderr_tail"] = (attempt_dir / "stderr.log").read_text(encoding="utf-8", errors="replace")[-2000:]

    check = validate_predictions(out, todo, mode)
    record["validation"] = check.summary()
    atomic_write_json(attempt_dir / "validation.json", check.to_dict())
    # A failed exit code means the batch is not trustworthy as a whole: keep nothing from it.
    if record.get("exit_code") == 0:
        accepted.update(check.accepted)
        record["accepted"] = len(check.accepted)
    else:
        record["accepted"] = 0
    atomic_write_jsonl(final, [accepted[key] for key in expected if key in accepted])
    entry["attempts"].append(record)
    entry["accepted"] = len(accepted)
    entry["status"] = "complete" if len(accepted) == len(expected) else "incomplete"
    return entry


def run(args: argparse.Namespace, *, new_run_dir: Path | None = None) -> tuple[Path, dict]:
    if args.resume:
        run_dir = Path(args.resume)
        manifest = json.loads((run_dir / "manifest.json").read_text(encoding="utf-8"))
        for key, value in manifest["arguments"].items():
            setattr(args, key, Path(value) if key in ("product_root", "questions", "index", "corpus") and value else value)
    else:
        problems = check_inputs(args.questions)
        if problems:
            raise ValueError("questions file is not id+question only: " + "; ".join(problems[:5]))
        first = build_config(args, "A")
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        run_dir = new_run_dir or Path(args.out_root) / f"{stamp}-{fingerprint({**first, 'mode': None})[:12]}"
        if new_run_dir is None:
            run_dir.mkdir(parents=True, exist_ok=False)
        elif (run_dir / "manifest.json").exists() or any(run_dir.glob("mode-*")):
            raise ValueError(f"Existing results in {run_dir}; use resume or choose a new directory")
        manifest = {
            "kind": "generation-batch",
            "created": now(),
            "shared_config": {k: v for k, v in first.items() if k != "mode"},
            "arguments": {"product_root": str(args.product_root), "questions": str(args.questions),
                          "index": str(args.index) if args.index else None,
                          "corpus": str(args.corpus) if args.corpus else None,
                          "model": args.model, "ollama_url": args.ollama_url, "cli": list(args.cli),
                          "extra_arg": list(args.extra_arg or []), "timeout": args.timeout,
                          "cli_resume": bool(args.cli_resume),
                          "modes": list(args.modes)},
            "product": git_state(Path(args.product_root)),
            "environment": environment(args.ollama_url, args.model),
            "inputs": {"questions": {"path": str(args.questions), "sha256": sha256_file(args.questions)},
                       "index": {"path": str(args.index), "sha256": digest_or_none(args.index)} if args.index else None,
                       "corpus": {"path": str(args.corpus), "sha256": digest_or_none(args.corpus)} if args.corpus else None},
            "modes": {},
        }
    atomic_write_json(run_dir / "manifest.json", manifest)
    for mode in args.modes:
        try:
            run_mode(args, run_dir, mode, manifest)
        finally:
            atomic_write_json(run_dir / "manifest.json", manifest)
    return run_dir, manifest


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="action", required=True)
    r = sub.add_parser("run")
    r.add_argument("--product-root", type=Path, default=Path("."))
    r.add_argument("--questions", type=Path, default=Path("runs/evaluation/inputs/questions.jsonl"))
    r.add_argument("--modes", nargs="+", choices=MODES, default=list(MODES))
    r.add_argument("--model", default=os.environ.get("DALEL_MODEL", DEFAULT_MODEL))
    r.add_argument("--index", type=Path, default=Path(os.environ["DALEL_INDEX"]) if "DALEL_INDEX" in os.environ else Path("data/search.sqlite3"))
    r.add_argument("--corpus", type=Path, default=Path("data/corpus.jsonl"))
    r.add_argument("--ollama-url", default=os.environ.get("DALEL_OLLAMA_URL", DEFAULT_OLLAMA))
    r.add_argument("--cli", nargs="+", default=[sys.executable, "run.py"], help="command that starts the shared CLI")
    r.add_argument("--extra-arg", action="append", help="additional CLI argument, recorded in the fingerprint")
    r.add_argument("--cli-resume", action=argparse.BooleanOptionalAction, default=True,
                   help="pass --resume to run.py and keep one output path per mode (default); "
                        "--no-cli-resume re-runs only missing ids in a fresh file instead")
    r.add_argument("--timeout", type=float, default=6 * 3600)
    r.add_argument("--out-root", type=Path, default=Path("runs/evaluation"))
    r.add_argument("--resume", type=Path, help="continue an existing run directory with the same configuration")
    return p


def main() -> None:
    args = parser().parse_args()
    try:
        run_dir, manifest = run(args)
    except (ConfigMismatch, ValueError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(2)
    summary = {mode: {k: entry.get(k) for k in ("status", "accepted")} | {"attempts": len(entry["attempts"])}
               for mode, entry in manifest["modes"].items()}
    print(json.dumps({"run_dir": str(run_dir), "modes": summary}, ensure_ascii=False, indent=2))
    raise SystemExit(0 if all(entry.get("status") == "complete" for entry in manifest["modes"].values()) else 1)


if __name__ == "__main__":
    main()
