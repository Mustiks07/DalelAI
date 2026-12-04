"""Evaluator-only reference cases and their verification against the pinned corpus.

    python -m evaluation.references verify --corpus data/corpus.jsonl

Checks that every reference article exists, that each control quote occurs
verbatim exactly once in the original text, and that article metadata matches
what the case claims (act status, excluded article, empty text).
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path

CASES_DIR = Path(__file__).resolve().parent / "cases"
TWO_SOURCE = CASES_DIR / "two_source.json"
ROBUSTNESS = CASES_DIR / "robustness.json"


@dataclass(frozen=True)
class Span:
    doc_id: str
    start: int
    end: int

    def overlaps(self, doc_id: str, start: int, end: int) -> bool:
        return doc_id == self.doc_id and start < self.end and self.start < end


def load_corpus(path: Path, wanted: set[str] | None = None) -> dict[str, dict]:
    articles = {}
    with Path(path).open(encoding="utf-8") as stream:
        for line in stream:
            if not line.strip():
                continue
            row = json.loads(line)
            if wanted is None or row["doc_id"] in wanted:
                articles[row["doc_id"]] = row
    return articles


def load_cases(path: Path = TWO_SOURCE) -> list[dict]:
    return json.loads(Path(path).read_text(encoding="utf-8"))["cases"]


def load_tasks(path: Path = ROBUSTNESS) -> list[dict]:
    return json.loads(Path(path).read_text(encoding="utf-8"))["tasks"]


def quote_span(corpus: dict[str, dict], doc_id: str, quote: str) -> Span:
    article = corpus.get(doc_id)
    if article is None:
        raise ValueError(f"{doc_id}: absent from the corpus")
    text = article["text"]
    count = text.count(quote)
    if count != 1:
        raise ValueError(f"{doc_id}: control quote occurs {count} times, expected exactly once")
    start = text.find(quote)
    return Span(doc_id, start, start + len(quote))


def referenced_ids(cases: list[dict], tasks: list[dict]) -> set[str]:
    ids = {part["doc_id"] for case in cases for part in case["parts"]}
    for task in tasks:
        ids |= {check["doc_id"] for check in task.get("corpus_checks", [])}
        ids |= {item["doc_id"] for item in task.get("expect", {}).get("required_support", [])}
    return ids


def verify(corpus_path: Path, cases_path: Path = TWO_SOURCE, tasks_path: Path = ROBUSTNESS) -> dict:
    cases, tasks = load_cases(cases_path), load_tasks(tasks_path)
    corpus = load_corpus(corpus_path, referenced_ids(cases, tasks))
    report: dict = {"cases": {}, "tasks": {}, "errors": []}
    for case in cases:
        rows = []
        for part in case["parts"]:
            try:
                span = quote_span(corpus, part["doc_id"], part["quote"])
                article = corpus[part["doc_id"]]
                applicable = article["act_status"] == "in_force" and not article["repealed_article"]
                if not applicable:
                    report["errors"].append(f"{case['id']}/{part['key']}: {part['doc_id']} is not in force in the snapshot")
                rows.append({"key": part["key"], "doc_id": part["doc_id"], "start": span.start, "end": span.end,
                             "act_status": article["act_status"], "repealed_article": article["repealed_article"],
                             "valid_from": article["valid_from"], "valid_until": article["valid_until"],
                             "applicable_by_metadata": applicable})
            except ValueError as exc:
                report["errors"].append(f"{case['id']}/{part['key']}: {exc}")
        report["cases"][case["id"]] = rows
    for task in tasks:
        rows = []
        for check in task.get("corpus_checks", []):
            article = corpus.get(check["doc_id"])
            if article is None:
                report["errors"].append(f"{task['id']}: {check['doc_id']} absent from the corpus")
                continue
            for key in ("act_status", "repealed_article", "valid_from", "valid_until"):
                if key in check and article[key] != check[key]:
                    report["errors"].append(f"{task['id']}: {check['doc_id']} {key}={article[key]!r}, case says {check[key]!r}")
            if "text_empty" in check and (not article["text"].strip()) != check["text_empty"]:
                report["errors"].append(f"{task['id']}: {check['doc_id']} text_empty mismatch")
            if "same_text_as" in check:
                other = corpus.get(check["same_text_as"])
                if other is None or other["text"] != article["text"]:
                    report["errors"].append(f"{task['id']}: {check['doc_id']} text differs from {check['same_text_as']}")
            rows.append({"doc_id": check["doc_id"], "ok": True})
        for item in task.get("expect", {}).get("required_support", []):
            try:
                span = quote_span(corpus, item["doc_id"], item["quote"])
                rows.append({"doc_id": item["doc_id"], "start": span.start, "end": span.end})
            except ValueError as exc:
                report["errors"].append(f"{task['id']}: {exc}")
        report["tasks"][task["id"]] = rows
    report["ok"] = not report["errors"]
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=("verify",))
    parser.add_argument("--corpus", type=Path, default=Path("data/corpus.jsonl"))
    args = parser.parse_args()
    report = verify(args.corpus)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    raise SystemExit(0 if report["ok"] else 1)


if __name__ == "__main__":
    main()
