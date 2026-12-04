"""Independent tasks: missing facts, excluded and archived articles, empty
retrieval, numbers and references, run through the real product API.

    python -m evaluation.robustness --api http://127.0.0.1:8070/api/v1 \
        --corpus data/corpus.jsonl --product-root . --out runs/robustness

Also checks that the product actually serves the pinned corpus (`/articles`
returns the original text and metadata) and that answers and refusals are
complete: a technical error is never counted as a correct refusal.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from .api import DEFAULT_API, Api, check_answer, evidence_items, is_error_body, supports
from .common import atomic_write_json, atomic_write_text, git_state
from .references import ROBUSTNESS, load_corpus, load_tasks, quote_span

ARTICLE_FIELDS = ("doc_id", "act_id", "article", "title", "act_status", "repealed_article", "valid_from", "valid_until", "text")


def corpus_availability(api: Api, doc_ids: list[str], corpus: dict[str, dict]) -> dict:
    rows = {}
    for doc_id in doc_ids:
        reply = api.article(doc_id)
        if not reply.ok:
            rows[doc_id] = {"ok": False, "http_status": reply.status, "error": reply.error or reply.body}
            continue
        expected = corpus[doc_id]
        diff = [f for f in ARTICLE_FIELDS if reply.body.get(f) != expected.get(f)]
        rows[doc_id] = {"ok": not diff, "http_status": reply.status, "differs": diff}
    missing = api.article("NO_SUCH_ACT:0")
    rows["<unknown id>"] = {"ok": missing.status == 404, "http_status": missing.status}
    return rows


def run_task(api: Api, task: dict, corpus: dict[str, dict]) -> dict:
    expect = task.get("expect", {})
    record: dict = {"id": task["id"], "kind": task["kind"], "question": task["question"], "checks": {}}
    ids = [c["doc_id"] for c in task.get("corpus_checks", [])] + list(expect.get("distinct_articles", []))
    if ids:
        availability = corpus_availability(api, list(dict.fromkeys(ids)), corpus)
        record["corpus_availability"] = availability
        record["checks"]["corpus_served_verbatim"] = all(row["ok"] for row in availability.values())
    if expect.get("search_empty_preferred"):
        search = api.search(task["question"], "C", 10)
        record["search"] = {"http_status": search.status, "items": len(search.body.get("items", [])) if search.ok else None}
        record["checks"]["search_not_technical_error"] = search.ok
    reply = api.answer(task["question"], "C")
    record["http_status"], record["wall_s"], record["response"] = reply.status, round(reply.wall_s, 3), reply.body
    if not reply.ok or is_error_body(reply.body):
        record["outcome"] = "technical_failure"
        record["error"] = reply.error or reply.body
        record["passed"] = False
        return record
    answer = reply.body
    invariants = check_answer(answer, corpus)
    record["answer_checks"] = invariants
    record["checks"]["contract_invariants"] = invariants["ok"]
    text = answer.get("answer", "")
    supported = invariants["supported"]
    gaps = sum(c.get("status") in ("missing", "conditional") for c in answer.get("claims", []))
    refused = (bool(answer.get("abstain")) or answer.get("status") == "insufficient") and supported == 0
    outcome = expect.get("outcome")
    if outcome == "abstain":
        record["checks"]["refused"] = refused
        record["checks"]["refusal_has_explanation"] = bool(text.strip())
    elif outcome == "partial":
        record["checks"]["partial"] = answer.get("status") == "partial" and supported >= 1 and gaps >= 1
    elif outcome == "supported":
        record["checks"]["answered"] = answer.get("status") in ("complete", "partial") and supported >= 1
        record["checks"]["not_false_abstain"] = not answer.get("abstain")
    for item in expect.get("required_support", []):
        span = quote_span(corpus, item["doc_id"], item["quote"])
        record["checks"][f"supports:{item['doc_id']}@{span.start}"] = supports(answer, span)
    for doc_id in expect.get("required_citations", []):
        record["checks"][f"cites:{doc_id}"] = doc_id in answer.get("citations", [])
    for doc_id in expect.get("no_supported_evidence_from", []):
        record["checks"][f"not_supported_by:{doc_id}"] = not any(
            claim.get("status") == "supported" and ev.get("doc_id") == doc_id for _, claim, ev in evidence_items(answer))
    for pattern in expect.get("required_patterns", []):
        record["checks"][f"mentions:{pattern}"] = bool(re.search(pattern, text, re.I))
    for pattern in expect.get("forbidden_patterns", []):
        record["checks"][f"avoids:{pattern}"] = not re.search(pattern, text, re.I)
    if "parts" in expect:
        record["checks"]["every_part_addressed"] = len(answer.get("claims", [])) >= expect["parts"]
    record["confident_error"] = supported > 0 and not all(
        v for k, v in record["checks"].items() if k.startswith(("avoids:", "not_supported_by:")))
    record["false_abstain"] = outcome in ("supported", "partial") and bool(answer.get("abstain"))
    record["passed"] = all(record["checks"].values())
    record["outcome"] = "passed" if record["passed"] else "failed"
    record["latency_s"] = answer.get("latency_s")
    return record


def summarize(results: list[dict]) -> dict:
    kinds: dict[str, dict] = {}
    for r in results:
        k = kinds.setdefault(r["kind"], {"numerator": 0, "denominator": 0})
        k["denominator"] += 1
        k["numerator"] += bool(r.get("passed"))
    claims = sum(r.get("answer_checks", {}).get("claims", 0) for r in results)
    unverified = sum(r.get("answer_checks", {}).get("unverified_claims", 0) for r in results)
    return {
        "passed": {"numerator": sum(bool(r.get("passed")) for r in results), "denominator": len(results)},
        "by_kind": kinds,
        "technical_failures": [r["id"] for r in results if r.get("outcome") == "technical_failure"],
        "false_abstains": [r["id"] for r in results if r.get("false_abstain")],
        "confident_errors": [r["id"] for r in results if r.get("confident_error")],
        "unverified_claims": {"numerator": unverified, "denominator": claims},
    }


def render(record: dict) -> str:
    s = record["summary"]
    r = lambda x: f"{x['numerator']}/{x['denominator']}"
    lines = ["# Независимые задания · DalelAI", "",
             f"Время (UTC): {record['started']}. Продукт `{record['product'].get('sha')}`. API `{record['api']}`. "
             f"Health: `{json.dumps(record['health'], ensure_ascii=False)}`.", "",
             f"Пройдено **{r(s['passed'])}**. Неподтверждённые утверждения {r(s['unverified_claims'])}. "
             f"Технические сбои: {s['technical_failures'] or 'нет'}. Ложные отказы: {s['false_abstains'] or 'нет'}. "
             f"Уверенные ошибки: {s['confident_errors'] or 'нет'}.", "",
             "| Задание | Тип | Итог | Не пройдено | Статус ответа | Задержка, с |", "|---|---|---|---|---|---:|"]
    for t in record["results"]:
        failed = [k for k, v in t.get("checks", {}).items() if not v]
        status = (t.get("response") or {}).get("status") if isinstance(t.get("response"), dict) else None
        lines.append(f"| {t['id']} | {t['kind']} | {t['outcome']} | {', '.join(failed) or '—'} | {status} | {t.get('latency_s')} |")
    lines += ["", "Формулировки заданий — черновики; смысл ответов подтверждает казахоязычный рецензент.", ""]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default=DEFAULT_API)
    parser.add_argument("--corpus", type=Path, default=Path("data/corpus.jsonl"))
    parser.add_argument("--tasks", type=Path, default=ROBUSTNESS)
    parser.add_argument("--product-root", type=Path, default=Path("."))
    parser.add_argument("--out", type=Path, default=Path("runs/robustness"))
    parser.add_argument("--timeout", type=float, default=900)
    args = parser.parse_args()
    api = Api(args.api, args.timeout)
    health = api.health()
    if not health.ok:
        print(f"error: product API unavailable at {args.api}: {health.error or health.body}", file=sys.stderr)
        raise SystemExit(2)
    corpus = load_corpus(args.corpus)
    started = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    results = [run_task(api, task, corpus) for task in load_tasks(args.tasks)]
    record = {"started": started, "api": args.api, "health": health.body, "product": git_state(args.product_root),
              "results": results, "summary": summarize(results)}
    out = args.out / started.replace(":", "")
    atomic_write_json(out / "robustness.json", record)
    atomic_write_text(out / "robustness.md", render(record))
    print(json.dumps(record["summary"], ensure_ascii=False, indent=2))
    print(f"written {out}")


if __name__ == "__main__":
    main()
