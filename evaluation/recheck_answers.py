"""Re-check archived /answers responses (no `sent` field) through the current shared path.

    python -m evaluation.recheck_answers docs/evaluation/observations/d019-191bb46/D-019-answer.json \
        --index data/search.sqlite3 --out runs/evidence/d019-recheck.json

A re-check of claims, not a generation: the context is rebuilt with the current
search and packing, accepted only when its fragment ids equal the archived
`retrieved` list exactly, and the archived claims are given to
`AnswerService.answer` through a stub in place of Ollama (zero model calls).
"""

from __future__ import annotations

import argparse
import hashlib
import json
from dataclasses import asdict
from pathlib import Path

from dalel.answer import AnswerService
from dalel.retrieval import LegalIndex

from .common import atomic_write_json
from .replay_either_basis import RecordedOutput, summarize_claims


def recheck(path: Path, index: LegalIndex) -> dict:
    raw = Path(path).read_bytes()
    record = json.loads(raw)
    answer = record.get("body", record)
    question, mode = answer["question"], answer["mode"]
    service = AnswerService(index, None)
    context = service.context(question, mode)
    sent = [s.passage.chunk_id for s in context.sources]
    if sent != answer["retrieved"]:
        raise ValueError(f"{path}: rebuilt context {sent} differs from archived retrieved {answer['retrieved']}")
    keys = {(ev.chunk_id, ev.start, ev.end): key for s in context.sources for key, ev in s.units}
    items, unmapped = [], []
    for claim in answer["claims"]:
        refs = []
        for ev in claim["evidence"]:
            key = keys.get((ev["chunk_id"], ev["start"], ev["end"]))
            (refs.append(key) if key else unmapped.append(ev["chunk_id"]))
        items.append({"section": claim.get("section", 1), "part": claim["part"], "refs": refs,
                      "status": claim["status"], "text": claim["text"]})
    stub = RecordedOutput(json.dumps({"claims": items}, ensure_ascii=False))
    current = asdict(AnswerService(index, stub).answer(question, mode, context=context))
    return {"input": Path(path).as_posix(), "input_sha256": hashlib.sha256(raw).hexdigest(), "question": question,
            "context_matches_archive": True, "unmapped_evidence": unmapped, "model_calls": 0,
            "archive": {"status": answer["status"], "citations": answer["citations"], "claims": summarize_claims(answer),
                        "llm_calls": answer["llm_calls"], "latency_s": answer["latency_s"]},
            "recheck": {"status": current["status"], "citations": current["citations"],
                        "claims": summarize_claims(current)}}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--index", type=Path, default=Path("data/search.sqlite3"))
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    with LegalIndex(args.index) as index:
        rows = [recheck(path, index) for path in args.files]
    if args.out:
        atomic_write_json(args.out, {"kind": "recheck_of_archived_claims", "new_model_calls": 0, "rows": rows})
    for row in rows:
        print(row["input"], row["archive"]["status"], row["archive"]["citations"], "->",
              row["recheck"]["status"], row["recheck"]["citations"])


if __name__ == "__main__":
    main()
