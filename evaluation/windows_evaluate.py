"""Windows one-command A/B/C evaluation using the shared CLI and partner evaluator."""
import json
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import os
import signal
import sqlite3
import subprocess
import sys
import uuid

from dalel import windows
from dalel.ollama import DEFAULT_MODEL, local_url
from dalel.retrieval import IndexError as SearchIndexError

from . import batch, report, scorecard
from .common import atomic_write_json, sha256_file
from .gold import build_inputs, check_inputs, load_gold


def ps(value):
    return "'" + str(value).replace("'", "''") + "'"


@contextmanager
def evaluation_run(args, root, data):
    if args.resume and not args.out:
        raise ValueError("Evaluate -Resume requires -Out <existing run directory>.")
    name = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:8]
    out = (args.out or root / "runs" / "evaluation" / name).resolve()
    print(f"Evaluation directory: {out}", flush=True)
    continuation = (f"powershell -NoProfile -ExecutionPolicy Bypass -File {ps(root / 'DalelAI.ps1')} "
                    f"-Action Evaluate -Resume -Out {ps(out)} -Device {args.device} "
                    f"-DataDir {ps(data)} -ModelStore {ps(args.model_store.resolve())} -OllamaUrl {ps(args.ollama_url)}")
    print(f"Continue this run with:\n{continuation}", flush=True)
    if args.resume:
        if not (out / "evaluation.json").is_file():
            raise ValueError(f"No Evaluate run in {out}. Start a new evaluation without -Resume.")
    else:
        if out.exists():
            raise ValueError(f"Output directory already exists: {out}. Use -Resume for an existing evaluation or a new -Out.")
        out.mkdir(parents=True)
    # The OS releases this lock even when an evaluation process is killed.
    with (out / ".evaluate.lock").open("a+b") as lock:
        try:
            if os.name == "nt":
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise ValueError(f"Another Evaluate process is already using {out}") from exc
        inputs = out / "inputs" / "questions.jsonl"
        setup = out / "evaluation.json"
        if args.resume:
            meta = json.loads(setup.read_text(encoding="utf-8"))
            gold = (args.gold or Path(meta["gold"]["path"])).resolve()
            if meta["gold"]["sha256"] != sha256_file(gold) or meta["sha256"] != sha256_file(inputs):
                raise ValueError("Questions or evaluator references changed. Start a new evaluation.")
            if (meta["device"], meta["root"], meta["data"], meta["ollama_url"]) != (args.device, str(root), str(data), args.ollama_url):
                raise ValueError(f"Run was created with -Device {meta['device']}, product {meta['root']}, "
                                 f"-DataDir {meta['data']} and -OllamaUrl {meta['ollama_url']}. Use the original configuration.")
        else:
            gold = (args.gold or data / "evaluation" / "dev_questions.jsonl").resolve()
            try:
                load_gold(gold)
            except (KeyError, TypeError) as exc:
                raise ValueError(f"Invalid evaluator reference set: {gold} ({exc})") from exc
            meta = build_inputs(gold, inputs)
            if not meta["rows"]:
                raise ValueError("The evaluation question set is empty.")
            meta.update(device=args.device, root=str(root), data=str(data), ollama_url=args.ollama_url)
            atomic_write_json(setup, meta)
        issues = check_inputs(inputs)
        if issues:
            raise ValueError("; ".join(issues[:3]))
        print(f"{meta['rows']} questions per mode; A/B/C. "
              f"{'Pinned official questions' if meta['gold']['official'] else 'Diagnostic question set'}.", flush=True)
        yield out, inputs, gold, meta["rows"]


def evaluate(plan, root, data, model, url):
    out, inputs, gold, rows = plan
    parser = batch.parser()
    arguments = ["run", "--product-root", str(root), "--questions", str(inputs), "--model", model,
                 "--corpus", str(data / "corpus.jsonl"), "--index", str(data / "search.sqlite3"),
                 "--ollama-url", url, "--modes", "A", "B", "C"]
    manifest = out / "manifest.json"
    if manifest.is_file():
        saved = json.loads(manifest.read_text(encoding="utf-8"))["arguments"]
        expected = {"product_root": str(root), "questions": str(inputs), "model": model, "ollama_url": url,
                    "index": str(data / "search.sqlite3"), "corpus": str(data / "corpus.jsonl"),
                    "modes": ["A", "B", "C"], "cli": [sys.executable, "run.py"], "cli_resume": True,
                    "extra_arg": [], "timeout": None}
        if any(saved.get(k) != value for k, value in expected.items()):
            raise ValueError("Saved evaluation arguments differ from this launcher or package. Use a new run directory.")
        arguments.extend(["--resume", str(out)])
    args = parser.parse_args(arguments)
    # Model calls retain the selected Windows profile timeout; a whole CPU mode can exceed six hours.
    args.timeout = None
    print(f"During generation, each mode records row progress in {out / 'mode-A/attempts'} "
          "(and mode-B/mode-C), in the latest stderr.log.", flush=True)
    _, result = batch.run(args, new_run_dir=out if not manifest.is_file() else None)
    for mode, entry in result["modes"].items():
        print(f"{mode}: {entry.get('accepted', 0)}/{rows} validated", flush=True)
    if any(result["modes"].get(m, {}).get("status") != "complete" for m in ("A", "B", "C")):
        raise ValueError(f"Evaluation incomplete. See {manifest} and resume this run.")
    report_args = report.build_parser().parse_args(["--run", str(out), "--gold", str(gold),
        "--kit", str(data / "evaluation" / "kit"), "--corpus", str(data / "corpus.jsonl")])
    summary = report.build(report_args)
    if not all(v["ok"] for v in summary["validation"].values()):
        raise ValueError(f"Evaluation validation failed. See {out / 'report/report.json'}")
    print(f"Table: {out / 'report/report.md'}\nMachine-readable results: {out / 'report/report.json'}", flush=True)
    html, state = scorecard.build(out, gold=gold)
    print(f"Offline HTML ({'official' if state['official'] else 'diagnostic'}): {html}", flush=True)


def main(argv=None):
    parser = windows.arguments(__doc__, ("evaluate",))
    parser.add_argument("--gold", type=Path)
    args = parser.parse_args(argv)
    if args.questions is not None:
        parser.error("Evaluate uses the pinned reference set. For a diagnostic reference set use -Gold.")
    if hasattr(signal, "SIGBREAK"):
        signal.signal(signal.SIGBREAK, signal.default_int_handler)
    data = args.data.resolve()
    try:
        url = local_url(args.ollama_url)
        with evaluation_run(args, windows.ROOT, data) as plan:
            windows.check_offline_data(data)
            with windows.verified_runtime(args, data, windows.ROOT / "web/dist", url):
                evaluate(plan, windows.ROOT, data, DEFAULT_MODEL, url)
        return 0
    except KeyboardInterrupt:
        print("Evaluation interrupted. Use the continuation command above.", flush=True)
        return 130
    except (OSError, ValueError, RuntimeError, sqlite3.Error, SearchIndexError, subprocess.SubprocessError) as exc:
        print(f"DalelAI: {exc}", file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
