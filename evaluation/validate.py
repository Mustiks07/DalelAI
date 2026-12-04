"""Validate a predictions file before the official evaluator sees it.

    python -m evaluation.validate --pred runs/.../mode-C/predictions.jsonl \
        --questions runs/evaluation/inputs/questions.jsonl --mode C --corpus data/corpus.jsonl

Finds lost, extra and repeated ids, wrong or unknown fields, broken or
unfinished lines, mode-A rows with sources, and rows that look like a technical
failure rather than a legal answer. Exit status 1 when any error is found.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .common import read_jsonl

REQUIRED = {"id": str, "answer": str, "citations": list, "retrieved": list, "abstain": bool}
OPTIONAL = {"llm_calls": int, "latency_s": (int, float)}
ARTICLE_ID = re.compile(r"^[^\s#:]+:[^\s#:]+$")
FRAGMENT_ID = re.compile(r"^[^\s#:]+:[^\s#:]+(#\d+)?$")
TECHNICAL = re.compile(
    r"Traceback \(most recent call last\)|\b\w*(Error|Exception):|timed? ?out|Connection(Refused|Reset)|"
    r"CUDA out of memory|out of memory|model .{0,40}not found|HTTP Error \d{3}|internal server error",
    re.I,
)


@dataclass
class Problem:
    severity: str  # "error" | "warning"
    code: str
    message: str
    line: int | None = None
    id: str | None = None


@dataclass
class Validation:
    path: str
    mode: str | None
    expected: int
    problems: list[Problem] = field(default_factory=list)
    accepted: dict[str, dict] = field(default_factory=dict)
    rows: int = 0

    @property
    def errors(self) -> list[Problem]:
        return [p for p in self.problems if p.severity == "error"]

    @property
    def warnings(self) -> list[Problem]:
        return [p for p in self.problems if p.severity == "warning"]

    @property
    def ok(self) -> bool:
        return not self.errors

    @property
    def missing_ids(self) -> list[str]:
        return sorted(p.id for p in self.problems if p.code == "missing_id")

    def summary(self) -> dict:
        counts: dict[str, int] = {}
        for problem in self.problems:
            counts[problem.code] = counts.get(problem.code, 0) + 1
        return {"path": self.path, "mode": self.mode, "ok": self.ok, "rows": self.rows,
                "expected": self.expected, "accepted": len(self.accepted),
                "errors": len(self.errors), "warnings": len(self.warnings), "by_code": counts}

    def to_dict(self, limit: int = 200) -> dict:
        return {**self.summary(), "problems": [asdict(p) for p in self.problems[:limit]]}


def _row_problems(row: dict, mode: str | None, corpus_ids: set[str] | None) -> list[Problem]:
    out: list[Problem] = []

    def add(severity: str, code: str, message: str) -> None:
        out.append(Problem(severity, code, message))

    for name, kind in REQUIRED.items():
        if name not in row:
            add("error", "missing_field", f"missing field {name!r}")
        elif not isinstance(row[name], kind) or (kind is int and isinstance(row[name], bool)):
            add("error", "wrong_type", f"{name!r} must be {kind.__name__}, got {type(row[name]).__name__}")
    for name, kind in OPTIONAL.items():
        if name in row and (not isinstance(row[name], kind) or isinstance(row[name], bool)):
            add("error", "wrong_type", f"{name!r} has type {type(row[name]).__name__}")
    for name in sorted(set(row) - set(REQUIRED) - set(OPTIONAL)):
        add("error", "unknown_field", f"field {name!r} is not part of the partner format")
    if out:
        return out

    if not row["id"].strip():
        add("error", "wrong_type", "empty id")
    for name in ("citations", "retrieved"):
        bad = [value for value in row[name] if not isinstance(value, str)]
        if bad:
            add("error", "wrong_type", f"{name!r} must contain strings")
    if any(p.code == "wrong_type" for p in out):
        return out

    citations, retrieved = row["citations"], row["retrieved"]
    for value in citations:
        if not ARTICLE_ID.match(value):
            add("error", "bad_citation_id", f"citation {value!r} is not an article id ACT:ARTICLE")
    for value in retrieved:
        if not FRAGMENT_ID.match(value):
            add("error", "bad_fragment_id", f"retrieved {value!r} is not doc_id or doc_id#ordinal")
    if len(set(citations)) != len(citations):
        add("error", "duplicate_citation", "citations repeat an article")
    if len(set(retrieved)) != len(retrieved):
        add("warning", "duplicate_fragment", "retrieved repeats a fragment id")
    if corpus_ids is not None:
        unknown = sorted({v.split("#")[0] for v in citations + retrieved} - corpus_ids)
        if unknown:
            add("error", "unknown_doc", f"ids absent from the pinned corpus: {unknown[:5]}")
    if mode == "A" and (retrieved or citations):
        add("error", "mode_a_sources", "mode A must have empty retrieved and citations")
    if mode in ("B", "C"):
        articles = {v.split("#")[0] for v in retrieved}
        outside = [c for c in citations if c not in articles]
        if outside:
            add("warning", "citation_not_retrieved", f"cited but not in context: {outside[:5]}")
        if not retrieved:
            add("warning", "empty_retrieval", "no fragments were passed to the model")
    answer = row["answer"]
    if TECHNICAL.search(answer):
        add("error", "technical_error_text", "answer text looks like a technical error, not a legal answer")
    if not answer.strip() and not row["abstain"]:
        add("error", "empty_answer", "empty answer without abstain: likely a technical failure")
    if row["abstain"] and citations:
        add("warning", "abstain_with_citations", "abstained row still cites articles")
    if "latency_s" in row and row["latency_s"] < 0:
        add("error", "negative_latency", "latency_s < 0")
    if "llm_calls" in row and row["llm_calls"] < 0:
        add("error", "negative_llm_calls", "llm_calls < 0")
    if "latency_s" not in row:
        add("warning", "no_latency", "latency_s is absent; real latency cannot be reported")
    if "llm_calls" not in row:
        add("warning", "no_llm_calls", "llm_calls is absent")
    return out


def validate_predictions(path: Path, expected_ids: list[str], mode: str | None = None,
                         corpus_ids: set[str] | None = None) -> Validation:
    result = Validation(str(path), mode, len(expected_ids))
    if not Path(path).is_file():
        result.problems.append(Problem("error", "missing_file", f"{path} does not exist"))
        for key in expected_ids:
            result.problems.append(Problem("error", "missing_id", "no prediction", id=key))
        return result
    read = read_jsonl(path)
    for issue in read.issues:
        severity = "warning" if issue.code in ("bom", "no_final_newline", "blank_line") else "error"
        result.problems.append(Problem(severity, issue.code, issue.message, issue.line))
    result.rows = len(read.rows)
    expected = set(expected_ids)
    by_id: dict[str, list[tuple[int, dict]]] = {}
    for number, row in read.rows:
        if not isinstance(row, dict):
            result.problems.append(Problem("error", "not_object", "line is not a JSON object", number))
            continue
        key = row.get("id")
        key = str(key) if key is not None else None
        by_id.setdefault(key, []).append((number, row))
    for key, copies in by_id.items():
        if key is None:
            for number, _ in copies:
                result.problems.append(Problem("error", "missing_field", "row without id", number))
            continue
        if key not in expected:
            for number, _ in copies:
                result.problems.append(Problem("error", "extra_id", f"id {key!r} is not in the questions", number, key))
            continue
        if len(copies) > 1:
            lines = [number for number, _ in copies]
            result.problems.append(Problem("error", "duplicate_id", f"id appears on lines {lines}", lines[0], key))
            continue
        number, row = copies[0]
        row_problems = _row_problems(row, mode, corpus_ids)
        for problem in row_problems:
            problem.line, problem.id = number, key
        result.problems.extend(row_problems)
        if not any(p.severity == "error" for p in row_problems):
            result.accepted[key] = row
    for key in sorted(expected - set(k for k in by_id if k is not None)):
        result.problems.append(Problem("error", "missing_id", "no prediction for this id", id=key))
    return result


def load_corpus_ids(path: Path) -> set[str]:
    ids = set()
    with Path(path).open(encoding="utf-8") as stream:
        for line in stream:
            if line.strip():
                ids.add(json.loads(line)["doc_id"])
    return ids


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pred", type=Path, required=True)
    parser.add_argument("--questions", type=Path, required=True, help="id+question input file or gold file")
    parser.add_argument("--mode", choices=("A", "B", "C"))
    parser.add_argument("--corpus", type=Path)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    ids = [str(row["id"]) for _, row in read_jsonl(args.questions).rows]
    corpus_ids = load_corpus_ids(args.corpus) if args.corpus else None
    result = validate_predictions(args.pred, ids, args.mode, corpus_ids)
    if args.json:
        print(json.dumps(result.to_dict(), ensure_ascii=False, indent=2))
    else:
        for problem in result.problems:
            where = f"line {problem.line}" if problem.line else "-"
            print(f"{problem.severity:7s} {problem.code:24s} {where:9s} {problem.id or '-':14s} {problem.message}")
        print(json.dumps(result.summary(), ensure_ascii=False))
    raise SystemExit(0 if result.ok else 1)


if __name__ == "__main__":
    main()
