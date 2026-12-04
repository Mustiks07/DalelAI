"""Re-check archived claims of a two-source trial through the current shared answer path.

    python -m evaluation.replay_either_basis docs/evaluation/observations/two-source-222d18a \
        --corpus data/corpus.jsonl --out runs/either-basis/recheck-222d18a.json

This is a *re-check of claims* (повторная проверка утверждений), not a generation.
Each archived HTTP file already holds the processed answer; the raw Ollama output
was never stored. The archived claims (section, part, status, text, cited units)
are turned back into a model-shaped JSON object and passed, with the archived
`found` and the exactly transmitted `sent.units`, to `AnswerService.answer` — the
same call used by the resident UI, HTTP, CLI and trials. A stub replaces Ollama;
no model is called. Gold, removed text and earlier answers never reach the product:
they are used afterwards by `evaluation.trials` scoring only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from contextlib import contextmanager
from dataclasses import asdict
from pathlib import Path

from dalel.answer import AnswerService, Context, Source
from dalel.contracts import Evidence, Passage

from .api import Reply
from .common import atomic_write_json
from .references import load_cases, load_corpus, quote_span
from .trials import ablation, removal_set, score_full, sent_ids

VARIANTS = ("full", "reduced", "reverse")


class RecordedOutput:
    """Stands in for Ollama and returns one fixed, already generated JSON object."""

    def __init__(self, raw: str):
        self.raw = raw
        self.calls = 0

    @contextmanager
    def slot(self):
        yield

    def generate(self, messages, schema=None):
        self.calls += 1
        return self.raw


def context_from(payload: dict) -> tuple[Context, dict[tuple[str, int, int], str]]:
    """Rebuild exactly the transmitted units; keys follow the product's s<rank>.<n> form."""
    found = tuple(Passage(**row) for row in payload["found"])
    by_chunk = {p.chunk_id: p for p in found}
    rank = {p.chunk_id: n for n, p in enumerate(found, 1)}
    sources, keys = [], {}
    for entry in payload["sent"]:
        units = []
        for n, unit in enumerate(entry["units"], 1):
            key = f"s{rank[entry['chunk_id']]}.{n}"
            ev = Evidence(**{k: unit[k] for k in ("doc_id", "chunk_id", "start", "end", "quote")})
            units.append((key, ev))
            keys[(ev.chunk_id, ev.start, ev.end)] = key
        sources.append(Source(by_chunk[entry["chunk_id"]], tuple(units)))
    citable = frozenset(e["chunk_id"] for e in payload["sent"] if e.get("citable", True))
    return Context(found, tuple(sources), citable), keys


def model_output(claims: list[dict], keys: dict) -> tuple[str, list[str]]:
    items, unmapped = [], []
    for claim in claims:
        refs = []
        for ev in claim["evidence"]:
            key = keys.get((ev["chunk_id"], ev["start"], ev["end"]))
            if key is None:
                unmapped.append(f"{ev['chunk_id']}[{ev['start']},{ev['end']})")
            else:
                refs.append(key)
        items.append({"section": claim["section"], "part": claim["part"], "refs": refs,
                      "status": claim["status"], "text": claim["text"]})
    return json.dumps({"claims": items}, ensure_ascii=False), unmapped


def recheck_payload(payload: dict) -> dict:
    """Pass recorded claims through the current shared answer path (no model call)."""
    context, keys = context_from(payload)
    raw, unmapped = model_output(payload["answer"]["claims"], keys)
    stub = RecordedOutput(raw)
    answer = AnswerService(None, stub).answer(payload["answer"]["question"], "C", context=context)
    current = asdict(answer)
    return {"answer": current, "unmapped_evidence": unmapped, "stub_calls": stub.calls,
            "identical_claims": current["claims"] == payload["answer"]["claims"],
            "status_before": payload["answer"]["status"], "status_after": current["status"]}


class _Archived:
    def __init__(self, body):
        self.body = body

    def ablate(self, trial_id, exclude):
        return Reply(200, self.body, 0)


def score(case: dict, variant: dict, full: dict, body: dict, corpus: dict) -> dict:
    spans = {p["key"]: quote_span(corpus, p["doc_id"], p["quote"]) for p in case["parts"]}
    if variant == "full":
        claims = score_full(body["answer"], spans)
        return {"supported_with_control_quote": claims, "correct": all(claims.values())}
    left, right = case["parts"]
    removed, kept = (right, left) if variant == "reduced" else (left, right)
    sent = sent_ids(full)
    scored = ablation(_Archived(body), full["trial_id"], full["found"], sent, case, removed, kept, spans, corpus)
    return {"removed": removed["key"], "kept": kept["key"], "exclude": removal_set(full["found"], sent, removed),
            "correct_partial": scored["correct_partial"], "kept_supported": scored.get("kept_supported"),
            "removed_supported": scored.get("removed_supported"), "gap_marked": scored.get("gap_marked"),
            "status": scored.get("status"), "failed_checks": [k for k, v in (scored.get("checks") or {}).items() if not v],
            "answer_problems": (scored.get("answer_checks") or {}).get("problems", [])}


def summarize_claims(answer: dict) -> list[dict]:
    return [{"section": c["section"], "status": c["status"], "text": c["text"],
             "evidence": [f"{e['doc_id']}[{e['start']},{e['end']})" for e in c["evidence"]]} for c in answer["claims"]]


def run(directory: Path, corpus: dict) -> dict:
    rows = []
    for case in load_cases():
        files = {v: directory / case["id"] / f"{v}.json" for v in VARIANTS}
        raws = {v: p.read_bytes() for v, p in files.items() if p.is_file()}
        full = json.loads(raws["full"])
        for variant, raw in raws.items():
            payload = json.loads(raw)
            if payload["found"] != full["found"]:
                raise ValueError(f"{case['id']}/{variant}: archived found differs from the full run")
            current = recheck_payload(payload)
            rows.append({
                "case": case["id"], "variant": variant, "input": files[variant].as_posix(),
                "input_sha256": hashlib.sha256(raw).hexdigest(),
                "sent": [s["chunk_id"] for s in payload["sent"]],
                "archive": {"score": score(case, variant, full, payload, corpus),
                            "claims": summarize_claims(payload["answer"]), "status": payload["answer"]["status"],
                            "llm_calls": payload["answer"]["llm_calls"], "latency_s": payload["answer"]["latency_s"]},
                "recheck": {"score": score(case, variant, full, {**payload, "answer": current["answer"]}, corpus),
                            "claims": summarize_claims(current["answer"]), "status": current["status_after"],
                            "identical_claims": current["identical_claims"], "unmapped_evidence": current["unmapped_evidence"],
                            "model_calls": 0, "stub_calls": current["stub_calls"]},
            })
    return {"kind": "recheck_of_archived_claims", "new_model_calls": 0, "directory": directory.as_posix(), "rows": rows}


def scan(root: Path) -> list[dict]:
    """Re-check every archived HTTP answer under root that kept found, sent and claims."""
    rows = []
    for path in sorted(root.rglob("*.json")):
        try:
            payload = json.loads(path.read_bytes())
        except (OSError, ValueError):
            continue
        if not (isinstance(payload, dict) and isinstance(payload.get("answer"), dict) and "sent" in payload
                and "found" in payload and payload["answer"].get("mode") in ("B", "C")):
            continue
        try:
            current = recheck_payload(payload)
        except (ValueError, KeyError, TypeError) as exc:
            rows.append({"input": path.as_posix(), "error": f"{type(exc).__name__}: {exc}"})
            continue
        rows.append({"input": path.as_posix(), "input_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                     "status": current["status_after"], "claims": summarize_claims(current["answer"])})
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--corpus", type=Path, default=Path("data/corpus.jsonl"))
    parser.add_argument("--out", type=Path)
    parser.add_argument("--scan", action="store_true", help="re-check every archived answer under the directory")
    args = parser.parse_args()
    if args.scan:
        rows = scan(args.directory)
        if args.out:
            atomic_write_json(args.out, {"kind": "recheck_of_archived_claims", "new_model_calls": 0, "rows": rows})
        print(f"{len(rows)} archived answers re-checked")
        return
    result = run(args.directory, load_corpus(args.corpus))
    if args.out:
        atomic_write_json(args.out, result)
    for row in result["rows"]:
        a, r = row["archive"]["score"], row["recheck"]["score"]
        key = "correct" if row["variant"] == "full" else "correct_partial"
        print(f"{row['case']:9s} {row['variant']:8s} archive={a[key]!s:5s} recheck={r[key]!s:5s} "
              f"status {row['archive']['status']}->{row['recheck']['status']} identical={row['recheck']['identical_claims']}")


if __name__ == "__main__":
    main()

