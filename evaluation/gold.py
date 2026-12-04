"""Reference questions: loading, integrity checks, pairs and the system input.

    python -m evaluation.gold inputs --gold data/evaluation/dev_questions.jsonl \
        --out runs/evaluation/inputs/questions.jsonl

The system input contains only `id` and `question`. Level, noise type,
reference articles, reference answers and pair links stay with the evaluator.
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path

from .common import atomic_write_jsonl, load_jsonl, read_jsonl, sha256_file

OFFICIAL_GOLD_SHA256 = "e57530ada6bf1e1c5605b2f9ae0b867857f5f3bfeae7caea69bd2bfb20be5a71"
DEFAULT_GOLD = Path("data/evaluation/dev_questions.jsonl")
INPUT_FIELDS = ("id", "question")
NOISE_TYPES = ("lat", "nokz", "typo")
LEVELS = ("simple", "moderate", "complex")


@dataclass(frozen=True)
class GoldRow:
    id: str
    question: str
    level: str
    noise_type: str | None
    gold_articles: tuple[str, ...]
    reference_answer: str

    @property
    def base_id(self) -> str:
        """Clean question id of a pair. Noise ids are `<base>_<noise_type>`."""
        suffix = f"_{self.noise_type}"
        return self.id[: -len(suffix)] if self.noise_type and self.id.endswith(suffix) else self.id

    @property
    def is_noise(self) -> bool:
        return self.level == "noise"


def load_gold(path: Path) -> list[GoldRow]:
    rows = []
    for raw in load_jsonl(path):
        rows.append(GoldRow(str(raw["id"]), raw["question"], raw["level"], raw.get("noise_type"),
                            tuple(raw.get("gold_articles", [])), raw.get("reference_answer", "")))
    check_gold(rows)
    return rows


def check_gold(rows: list[GoldRow]) -> None:
    ids = [row.id for row in rows]
    if len(ids) != len(set(ids)):
        raise ValueError("gold contains duplicate ids")
    by_id = {row.id: row for row in rows}
    for row in rows:
        if row.is_noise:
            if row.noise_type not in NOISE_TYPES or row.base_id == row.id or row.base_id not in by_id:
                raise ValueError(f"{row.id}: noisy row without a clean partner")
            if set(row.gold_articles) != set(by_id[row.base_id].gold_articles):
                raise ValueError(f"{row.id}: reference articles differ from its clean partner")
        elif row.level not in LEVELS and row.level != "noanswer":
            raise ValueError(f"{row.id}: unknown level {row.level!r}")


def level_of(row: GoldRow, by_id: dict[str, GoldRow]) -> str:
    """Difficulty of a row; a noisy row inherits the level of its clean partner."""
    return by_id[row.base_id].level if row.is_noise else row.level


def pairs(rows: list[GoldRow]) -> list[tuple[GoldRow, GoldRow]]:
    by_id = {row.id: row for row in rows}
    return [(by_id[row.base_id], row) for row in rows if row.is_noise]


def gold_provenance(path: Path) -> dict:
    digest = sha256_file(path)
    return {"path": str(path), "sha256": digest, "official": digest == OFFICIAL_GOLD_SHA256}


def build_inputs(gold_path: Path, out: Path) -> dict:
    raw_rows = load_jsonl(gold_path)
    rows = [{"id": str(raw["id"]), "question": raw["question"]} for raw in raw_rows]
    atomic_write_jsonl(out, rows)
    problems = check_inputs(out, expected_ids=[row["id"] for row in rows])
    if problems:
        raise ValueError("; ".join(problems))
    return {"path": str(out), "rows": len(rows), "sha256": sha256_file(out), "gold": gold_provenance(gold_path)}


def check_inputs(path: Path, expected_ids: list[str] | None = None) -> list[str]:
    """The input file must carry only id and question, once per id."""
    read = read_jsonl(path)
    problems = [f"line {issue.line}: {issue.message}" for issue in read.issues]
    seen = set()
    for number, row in read.rows:
        if not isinstance(row, dict):
            problems.append(f"line {number}: not an object")
            continue
        if set(row) != set(INPUT_FIELDS):
            problems.append(f"line {number}: fields {sorted(row)} != {list(INPUT_FIELDS)}")
        if not isinstance(row.get("id"), str) or not isinstance(row.get("question"), str) or not row.get("question", "").strip():
            problems.append(f"line {number}: id and question must be non-empty strings")
        if row.get("id") in seen:
            problems.append(f"line {number}: duplicate id {row.get('id')}")
        seen.add(row.get("id"))
    if expected_ids is not None:
        missing, extra = set(expected_ids) - seen, seen - set(expected_ids)
        if missing:
            problems.append(f"missing ids: {sorted(missing)[:10]}")
        if extra:
            problems.append(f"extra ids: {sorted(map(str, extra))[:10]}")
    return problems


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    make = sub.add_parser("inputs", help="write the id+question file for run.py")
    make.add_argument("--gold", type=Path, default=DEFAULT_GOLD)
    make.add_argument("--out", type=Path, required=True)
    check = sub.add_parser("check", help="verify gold integrity and pairing")
    check.add_argument("--gold", type=Path, default=DEFAULT_GOLD)
    args = parser.parse_args()
    try:
        if args.action == "inputs":
            result = build_inputs(args.gold, args.out)
        else:
            rows = load_gold(args.gold)
            result = {**gold_provenance(args.gold), "rows": len(rows), "pairs": len(pairs(rows)),
                      "levels": {level: sum(r.level == level for r in rows) for level in (*LEVELS, "noise")}}
    except (OSError, ValueError, KeyError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(1)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
