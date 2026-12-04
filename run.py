"""Produce official Kazakh Legal RAG predictions with the same service as the UI."""

import argparse

import json
import os
import sys
import tempfile
from pathlib import Path

from dalel.answer import AnswerService, question_text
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


def run_batch(service, mode, rows, out):
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n", dir=out.parent,
                                     prefix=out.name + ".", suffix=".part", delete=False) as stream:
        tmp = Path(stream.name)
    try:
        with tmp.open("w", encoding="utf-8", newline="\n") as stream:
            for n, (ident, question) in enumerate(rows, 1):
                try:
                    answer = service.answer(question, mode)
                except ServiceError as exc:
                    raise ServiceError(exc.code, f"Input row {n}: {exc}", exc.http_status) from exc
                stream.write(json.dumps(official(ident, answer), ensure_ascii=False, allow_nan=False) + "\n")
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
    args = parser.parse_args(argv)
    index = None
    try:
        if args.out.resolve() in (args.questions.resolve(), args.index.resolve()):
            raise ValueError("Input, index and output must use different paths")
        rows = read_questions(args.questions)
        if args.mode != "A":
            index = open_index(args.index)
        service = AnswerService(index, Ollama(model=args.model))
        run_batch(service, args.mode, rows, args.out)
    except (ValueError, OSError, ServiceError, RuntimeError) as exc:
        prefix = getattr(exc, "code", type(exc).__name__)
        print(f"{prefix}: {exc}", file=sys.stderr)
        return 1
    finally:
        close_index(index)
    return 0


if __name__ == "__main__":
    sys.exit(main())
