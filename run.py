"""Produce official Kazakh Legal RAG predictions with the same service as the UI."""

import argparse
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
from contextlib import contextmanager, nullcontext
from pathlib import Path

from dalel.answer import AnswerService, question_text
from dalel.contracts import SNAPSHOT
from dalel.ollama import Ollama, ServiceError
from dalel.server import close_index, open_index


def read_questions(path):
    rows, seen = [], set()
    with path.open(encoding="utf-8-sig") as stream:
        for n, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                entry = json.loads(line)
                ident = entry["id"]
                if not isinstance(ident, str) or not ident.strip() or ident in seen:
                    raise ValueError("invalid or duplicate id")
                q = question_text(entry["question"])
            except (KeyError, TypeError, ValueError, ServiceError) as exc:
                raise ValueError(f"Invalid question or duplicate ID on input line {n}") from exc
            # Deliberately discard everything else, including any evaluation labels.
            seen.add(ident)
            rows.append((ident, q))
    if not rows:
        raise ValueError("Input contains no questions")
    return rows


def official(ident, result):
    return {"id": ident, "answer": result.answer, "citations": result.citations, "retrieved": result.retrieved,
            "abstain": result.abstain, "llm_calls": result.llm_calls, "latency_s": result.latency_s}


def fingerprint(service, mode, rows):
    h = hashlib.sha256()
    sources = sorted((Path(__file__).resolve().parent / "dalel").glob("*.py"))
    for file in [Path(__file__), *sources]:
        h.update(file.name.encode() + b"\0" + file.read_bytes())
    config = [SNAPSHOT, mode, service.model.model, service.model.weight_digest(),
              getattr(service.model, "cpu_only", False), getattr(service.model, "timeout", None),
              getattr(service.index, "metadata", None), rows]
    h.update(json.dumps(config, ensure_ascii=False, sort_keys=True).encode())
    return h.hexdigest()


@contextmanager
def progress_db(out, identity):
    # SQLite commits each finished row; the final JSONL is always published atomically.
    db_path = out.with_name(out.name + ".resume.sqlite3")
    db = sqlite3.connect(db_path, timeout=5)
    try:
        with db:
            db.execute("CREATE TABLE IF NOT EXISTS job (id INTEGER PRIMARY KEY CHECK (id=1), signature TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS result (ordinal INTEGER PRIMARY KEY, payload TEXT NOT NULL)")
            db.execute("INSERT OR IGNORE INTO job VALUES (1, ?)", (identity,))
            stored = db.execute("SELECT signature FROM job WHERE id=1").fetchone()[0]
            if identity != stored:
                raise ValueError("Checkpoint belongs to different code, input, mode, weights or index; use a new output path")
        yield db
    finally:
        db.close()


def run_batch(service, mode, rows, out, *, resume=False):
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n", dir=out.parent,
                                     prefix=out.name + ".", suffix=".part", delete=False) as stream:
        tmp = Path(stream.name)
    try:
        checkpoint = progress_db(out, fingerprint(service, mode, rows)) if resume else nullcontext(None)
        with checkpoint as db, tmp.open("w", encoding="utf-8", newline="\n") as stream:
            for n, (ident, question) in enumerate(rows, 1):
                previous = db.execute("SELECT payload FROM result WHERE ordinal=?", (n,)).fetchone() if db else None
                if previous:
                    payload = previous[0]
                else:
                    try:
                        answer = service.answer(question, mode)
                    except ServiceError as exc:
                        raise ServiceError(exc.code, f"Input row {n}: {exc}", exc.http_status) from exc
                    payload = json.dumps(official(ident, answer), ensure_ascii=False, allow_nan=False)
                    if db:
                        with db:
                            db.execute("INSERT OR IGNORE INTO result VALUES (?,?)", (n, payload))
                            payload = db.execute("SELECT payload FROM result WHERE ordinal=?", (n,)).fetchone()[0]
                stream.write(payload + "\n")
                stream.flush()
                print(f"{mode} {n}/{len(rows)}", file=sys.stderr)
            os.fsync(stream.fileno())
        tmp.replace(out)
    finally:
        tmp.unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--questions", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--mode", choices=["A", "B", "C"], default="C")
    parser.add_argument("--index", type=Path, default=Path(os.environ.get("DALEL_INDEX", "data/search.sqlite3")))
    parser.add_argument("--model")
    parser.add_argument("--resume", action="store_true", help="Persist and reuse rows of an identical run")
    args = parser.parse_args(argv)
    index = None
    try:
        output_paths = {args.out.resolve(), args.out.with_name(args.out.name + ".resume.sqlite3").resolve()}
        if output_paths & {args.questions.resolve(), args.index.resolve()}:
            raise ValueError("Input, index and output must use different paths")
        rows = read_questions(args.questions)
        if args.mode != "A":
            index = open_index(args.index)
        service = AnswerService(index, Ollama(model=args.model))
        run_batch(service, args.mode, rows, args.out, resume=args.resume)
    except (ValueError, OSError, sqlite3.Error, ServiceError, RuntimeError) as exc:
        prefix = getattr(exc, "code", type(exc).__name__)
        print(f"{prefix}: {exc}", file=sys.stderr)
        return 1
    finally:
        close_index(index)
    return 0


if __name__ == "__main__":
    sys.exit(main())
