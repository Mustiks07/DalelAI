"""Compare candidate generators (4B vs 8B) on the target PC (RTX 3050 6 GB).

    python -m evaluation.compare_models --product-root . \
        --questions runs/evaluation/inputs/questions.jsonl \
        --models qwen3.5:4b-q4_K_M qwen3:8b-q4_K_M --mode C --cold \
        --gold data/evaluation/dev_questions.jsonl --out-root runs/model-comparison

Each model runs the same shared CLI on the same input, one after another. The
command samples `nvidia-smi` for peak VRAM, records whether the model was loaded
before the run (cache state), cold first-question latency, warm p50/p95,
technical errors, refusals and, with --gold, official metrics on the same ids.
It fills docs/evaluation/MODEL_COMPARISON_PROTOCOL.md fields with measured values
only; anything not measured stays empty.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from . import batch
from .common import (atomic_write_json, atomic_write_jsonl, atomic_write_text, environment, http_json, load_jsonl,
                     ollama_state, percentile)
from .official import DEFAULT_KIT, kit_provenance, run_official
from .validate import validate_predictions

KAZAKH_LETTERS = re.compile(r"[әғқңөұүһі]", re.I)


class VramSampler(threading.Thread):
    def __init__(self, command: list[str] | None, interval: float = 0.5):
        super().__init__(daemon=True)
        self.command = command
        self.interval = interval
        self.samples: list[tuple[float, int]] = []
        self.errors: list[str] = []
        self._halt = threading.Event()

    def run(self) -> None:
        if not self.command:
            return
        while not self._halt.is_set():
            try:
                done = subprocess.run([*self.command, "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                                      capture_output=True, text=True, timeout=10)
                values = [int(float(x)) for x in done.stdout.split() if x.strip()]
                if values:
                    self.samples.append((time.time(), max(values)))
            except (OSError, subprocess.SubprocessError, ValueError) as exc:
                self.errors.append(str(exc))
            self._halt.wait(self.interval)

    def stop(self) -> dict:
        self._halt.set()
        if self.is_alive():
            self.join(timeout=15)
        used = [value for _, value in self.samples]
        return {"samples": len(used), "peak_mib": max(used) if used else None,
                "baseline_mib": used[0] if used else None, "errors": self.errors[:5]}


def unload_all(ollama_url: str) -> list[str]:
    """Ask Ollama to unload every loaded model so the next request is a cold start."""
    base = ollama_url.rstrip("/")
    unloaded = []
    try:
        for row in http_json(base + "/api/ps", timeout=5).get("models", []):
            http_json(base + "/api/generate", {"model": row["name"], "keep_alive": 0}, timeout=60)
            unloaded.append(row["name"])
    except Exception as exc:  # noqa: BLE001 - record, the run itself will show the effect
        unloaded.append(f"error: {exc}")
    return unloaded


def measure(rows: list[dict], order: list[str]) -> dict:
    by_id = {row["id"]: row for row in rows}
    latencies = [float(by_id[k]["latency_s"]) for k in order if k in by_id and isinstance(by_id[k].get("latency_s"), (int, float))]
    first = latencies[0] if latencies else None
    warm = latencies[1:]
    answers = [by_id[k].get("answer", "") for k in order if k in by_id]
    return {
        "rows": len(by_id),
        "first_latency_s": first,
        "warm_p50_s": percentile(warm, 0.5),
        "warm_p95_s": percentile(warm, 0.95),
        "abstain": sum(bool(by_id[k].get("abstain")) for k in order if k in by_id),
        "empty_answers": sum(not a.strip() for a in answers),
        "kazakh_script_answers": sum(bool(KAZAKH_LETTERS.search(a)) for a in answers),
        "llm_calls_mean": (sum(r.get("llm_calls", 0) for r in by_id.values()) / len(by_id)) if by_id else None,
    }


def slug(model: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", model)


def compare(args: argparse.Namespace) -> dict:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = args.out_root / stamp
    out.mkdir(parents=True, exist_ok=False)
    rows = load_jsonl(args.questions)
    if args.limit:
        rows = rows[: args.limit]
    questions = out / "questions.jsonl"
    atomic_write_jsonl(questions, [{"id": r["id"], "question": r["question"]} for r in rows])
    order = [str(r["id"]) for r in rows]
    smi = args.nvidia_smi or ([shutil.which("nvidia-smi")] if shutil.which("nvidia-smi") else None)
    record = {"started": stamp, "mode": args.mode, "questions": len(order), "cold": args.cold,
              "environment": environment(args.ollama_url, None, smi), "models": {}}
    for model in args.models:
        entry: dict = {"model": model, "before": ollama_state(args.ollama_url, model)}
        if not entry["before"].get("digest"):
            entry["skipped"] = "model is not pulled or Ollama is unavailable"
            record["models"][model] = entry
            continue
        if args.cold:
            entry["unloaded"] = unload_all(args.ollama_url)
            entry["loaded_before_run"] = ollama_state(args.ollama_url, model).get("loaded")
        sampler = VramSampler(smi, args.sample_interval)
        sampler.start()
        run_args = batch.parser().parse_args(["run"])
        run_args.product_root, run_args.questions, run_args.modes = args.product_root, questions, [args.mode]
        run_args.model, run_args.index, run_args.corpus = model, args.index, args.corpus
        run_args.ollama_url, run_args.cli, run_args.extra_arg = args.ollama_url, args.cli, args.extra_arg
        run_args.timeout, run_args.out_root, run_args.resume = args.timeout, out / slug(model), None
        try:
            run_dir, manifest = batch.run(run_args)
        finally:
            entry["vram"] = sampler.stop()
        entry["after"] = ollama_state(args.ollama_url, model)
        mode_entry = manifest["modes"][args.mode]
        predictions = run_dir / f"mode-{args.mode}" / "predictions.jsonl"
        check = validate_predictions(predictions, order, args.mode)
        entry.update({"run_dir": str(run_dir), "status": mode_entry.get("status"),
                      "wall_s": sum(a.get("wall_s") or 0 for a in mode_entry["attempts"]),
                      "exit_codes": [a.get("exit_code") for a in mode_entry["attempts"]],
                      "technical_errors": [a.get("technical_error") for a in mode_entry["attempts"] if a.get("technical_error")],
                      "validation": check.summary(), "measured": measure(list(check.accepted.values()), order)})
        if args.gold:
            gold_subset = out / "gold-subset.jsonl"
            wanted = set(order)
            atomic_write_jsonl(gold_subset, [g for g in load_jsonl(args.gold) if str(g["id"]) in wanted])
            entry["kit"] = kit_provenance(args.kit)
            entry["official"] = run_official(args.kit, gold_subset, {args.mode: predictions},
                                             out / f"official-{slug(model)}.json")["results"][args.mode]
        record["models"][model] = entry
        atomic_write_json(out / "comparison.json", record)
    atomic_write_json(out / "comparison.json", record)
    atomic_write_text(out / "protocol.md", render(record))
    return {"out": str(out), **record}


def render(record: dict) -> str:
    gpu = record["environment"]["gpu"]
    lines = ["# Протокол сравнения генераторов · заполнен измерением", "",
             f"Дата (UTC): {record['started']}. Режим {record['mode']}, вопросов {record['questions']}, холодный старт: {record['cold']}.",
             f"GPU: {gpu or '**не обнаружен — результаты не относятся к RTX 3050 6 ГБ**'}. "
             f"Python {record['environment']['python']}, {record['environment']['platform']}.", "",
             "| Модель | digest | статус | первый вопрос, с | прогретые p50/p95, с | пик VRAM, МиБ | size_vram Ollama | ошибки | отказы | ответов с казахскими буквами | Token-F1 | Citation F1 | Recall@5 |",
             "|---|---|---|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|"]
    for model, e in record["models"].items():
        if e.get("skipped"):
            lines.append(f"| {model} | — | пропущено: {e['skipped']} | | | | | | | | | | |")
            continue
        m, o = e["measured"], e.get("official", {}).get("MACRO", {})
        f = lambda v: "—" if v is None else (f"{v:.3f}" if isinstance(v, float) else str(v))
        lines.append(
            f"| {model} | `{(e['before'].get('digest') or '')[:12]}` | {e['status']} | {f(m['first_latency_s'])} | "
            f"{f(m['warm_p50_s'])}/{f(m['warm_p95_s'])} | {f(e['vram']['peak_mib'])} | {f(e['after'].get('size_vram'))} | "
            f"{e['technical_errors'] or e['validation']['errors'] or 'нет'} | {m['abstain']}/{m['rows']} | "
            f"{m['kazakh_script_answers']}/{m['rows']} | {f(o.get('token_f1'))} | {f(o.get('cit_f1'))} | {f(o.get('recall@5'))} |")
    lines += ["", "Качество казахского языка, завершённость формулировок и выбор модели заполняет рецензент в "
              "docs/evaluation/MODEL_COMPARISON_PROTOCOL.md по этим сырым данным.", ""]
    return "\n".join(lines)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--product-root", type=Path, default=Path("."))
    parser.add_argument("--questions", type=Path, default=Path("runs/evaluation/inputs/questions.jsonl"))
    parser.add_argument("--models", nargs="+", default=["qwen3.5:4b-q4_K_M", "qwen3:8b-q4_K_M"])
    parser.add_argument("--mode", choices=("B", "C"), default="C")
    parser.add_argument("--limit", type=int, help="first N questions only (same subset for every model)")
    parser.add_argument("--cold", action="store_true", help="unload every Ollama model before each model's run")
    parser.add_argument("--index", type=Path, default=Path("data/search.sqlite3"))
    parser.add_argument("--corpus", type=Path, default=Path("data/corpus.jsonl"))
    parser.add_argument("--ollama-url", default=batch.DEFAULT_OLLAMA)
    parser.add_argument("--cli", nargs="+", default=[sys.executable, "run.py"])
    parser.add_argument("--extra-arg", action="append")
    parser.add_argument("--nvidia-smi", nargs="+", help="command that behaves like nvidia-smi")
    parser.add_argument("--sample-interval", type=float, default=0.5)
    parser.add_argument("--timeout", type=float, default=6 * 3600)
    parser.add_argument("--gold", type=Path)
    parser.add_argument("--kit", type=Path, default=DEFAULT_KIT)
    parser.add_argument("--out-root", type=Path, default=Path("runs/model-comparison"))
    return parser


def main() -> None:
    args = build_parser().parse_args()
    result = compare(args)
    print(json.dumps({m: {k: e.get(k) for k in ("status", "skipped", "measured", "vram")} for m, e in result["models"].items()},
                     ensure_ascii=False, indent=2))
    print(f"written {result['out']}")


if __name__ == "__main__":
    main()
