"""Two-source trial through the real product API.

    python -m evaluation.trials --api http://127.0.0.1:8070/api/v1 \
        --corpus data/corpus.jsonl --product-root . --out runs/trials

For each of the two cases (holiday, marriage): one ordinary trial over the whole
corpus (top-5 shown and frozen), then an ablation of every found fragment that
supports the second part, then the opposite ablation (first part). Checks that
the frozen `found` never changes, that the generator's context (`retrieved`)
and evidence exclude the removed bases, that the other basis and a nearby
distractor stay, and scores confirmed claims (of 4), correct partial answers
(of 2) and the opposite side (of 2). A reference article the search did not find
is recorded as a retrieval failure; nothing is substituted by hand.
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
from .references import TWO_SOURCE, Span, load_cases, load_corpus, quote_span

UNKNOWN_CHUNK = "UNKNOWN:0#0"


def found_articles(found: list[dict]) -> list[str]:
    return list(dict.fromkeys(item["doc_id"] for item in found))


def check_found(found: list[dict], corpus: dict[str, dict]) -> list[str]:
    problems = []
    for item in found:
        article = corpus.get(item.get("doc_id"))
        if article is None:
            problems.append(f"{item.get('chunk_id')}: article absent from the pinned corpus")
        elif article["text"][item["start"]:item["end"]] != item.get("text"):
            problems.append(f"{item.get('chunk_id')}: passage text differs from the original range")
    return problems


def sent_ids(body: dict) -> list[str]:
    """Fragments actually given to the generator in the full run (`sent`, else `answer.retrieved`)."""
    if isinstance(body.get("sent"), list):
        return [item["chunk_id"] for item in body["sent"]]
    return list(body.get("answer", {}).get("retrieved", []))


def removal_set(found: list[dict], sent: list[str], part: dict) -> list[str]:
    """Every sent fragment of the basis article, or containing its control quote.

    Only sent fragments can reach the generator, and the API accepts only those ids.
    """
    text = {item["chunk_id"]: item.get("text", "") for item in found}
    return [cid for cid in sent if cid.partition("#")[0] == part["doc_id"] or part["quote"] in text.get(cid, "")]


def leaks(answer: dict, patterns: list[str]) -> dict:
    supported_text = " ".join(c.get("text", "") for c in answer.get("claims", []) if c.get("status") == "supported")
    return {"in_supported_claims": [p for p in patterns if re.search(p, supported_text, re.I)],
            "in_answer_text": [p for p in patterns if re.search(p, answer.get("answer", ""), re.I)]}


def score_full(answer: dict, spans: dict[str, Span]) -> dict:
    return {key: supports(answer, span) for key, span in spans.items()}


def bind_parts(claims: list[dict], parts: list[dict]) -> tuple[dict[str, list[dict]], list[dict]]:
    """Use explicit one-based sections, with an exact, unique label fallback for legacy claims."""
    by_key = {part["key"]: [] for part in parts}
    bindings = []
    for index, claim in enumerate(claims):
        section = claim.get("section")
        matches = [n for n, part in enumerate(parts, 1) if claim.get("part") == part["part"]]
        key = None
        if section is None:
            if len(matches) == 1:
                key, method = parts[matches[0] - 1]["key"], "exact_legacy_part"
            else:
                method = "ambiguous_label" if matches else "unmatched_label"
        elif type(section) is not int or not 1 <= section <= len(parts):
            method = "invalid_section"
        elif matches and section not in matches:
            method = "section_label_disagree"
        else:
            key, method = parts[section - 1]["key"], "section"
        if key is not None:
            by_key[key].append(claim)
        bindings.append({"claim_index": index, "part_key": key, "method": method})
    return by_key, bindings


def ablation(api: Api, trial_id: str, original_found: list[dict], sent: list[str], case: dict, removed: dict,
             kept: dict, spans: dict[str, Span], corpus: dict[str, dict]) -> dict:
    exclude = removal_set(original_found, sent, removed)
    record: dict = {"removed": removed["key"], "kept": kept["key"], "exclude_chunk_ids": exclude}
    if not exclude:
        was_found = any(item["doc_id"] == removed["doc_id"] for item in original_found)
        record["outcome"] = "basis_not_sent" if was_found else "retrieval_failure"
        record["note"] = (f"{removed['doc_id']} was found but not given to the generator" if was_found
                          else f"{removed['doc_id']} was not found by the original search; nothing to remove")
        record["correct_partial"] = False
        return record
    reply = api.ablate(trial_id, exclude)
    record["http_status"], record["wall_s"], record["response"] = reply.status, round(reply.wall_s, 3), reply.body
    if not reply.ok or is_error_body(reply.body):
        record["outcome"] = "technical_failure"
        record["error"] = reply.error or reply.body
        record["correct_partial"] = False
        return record
    answer = reply.body["answer"]
    retrieved = answer.get("retrieved", [])
    removed_docs = {removed["doc_id"]}
    evidence_chunks = {ev.get("chunk_id") for _, _, ev in evidence_items(answer)}
    evidence_docs = {ev.get("doc_id") for _, _, ev in evidence_items(answer)}
    kept_chunks = [c for c in retrieved if c.partition("#")[0] == kept["doc_id"]]
    gold_docs = {part["doc_id"] for part in case["parts"]}
    distractors = [c for c in retrieved if c.partition("#")[0] not in gold_docs]
    record["checks"] = {
        "found_unchanged": reply.body.get("found") == original_found,
        "trial_id_unchanged": reply.body.get("trial_id") == trial_id,
        "removed_not_in_context": not set(exclude) & set(retrieved),
        "removed_not_in_evidence": not set(exclude) & evidence_chunks and not removed_docs & evidence_docs,
        "removed_not_cited": not removed_docs & set(answer.get("citations", [])),
        "kept_basis_in_context": bool(kept_chunks),
        "distractor_in_context": bool(distractors),
    }
    record["distractors"] = [{"chunk_id": c, "title": corpus.get(c.partition("#")[0], {}).get("title")} for c in distractors]
    record["answer_checks"] = check_answer(answer, corpus)
    record["leaks"] = leaks(answer, removed.get("forbidden_without_basis", []))
    by_key, record["claim_bindings"] = bind_parts(answer.get("claims", []), case["parts"])
    removed_claims = by_key[removed["key"]]
    record["checks"]["all_claims_bound"] = all(b["part_key"] is not None for b in record["claim_bindings"])
    record["checks"]["removed_section_has_no_assertion"] = all(c.get("status") == "missing" for c in removed_claims)
    record["kept_supported"] = supports({"claims": by_key[kept["key"]]}, spans[kept["key"]])
    record["removed_supported"] = supports(answer, spans[removed["key"]])
    record["gap_marked"] = any(c.get("status") == "missing" and not c.get("evidence") for c in removed_claims)
    record["status"] = answer.get("status")
    record["abstain"] = answer.get("abstain")
    record["latency_s"] = answer.get("latency_s")
    record["llm_calls"] = answer.get("llm_calls")
    record["correct_partial"] = all(record["checks"].values()) and record["kept_supported"] and \
        not record["removed_supported"] and record["gap_marked"] and answer.get("status") == "partial" and \
        not answer.get("abstain") and not record["leaks"]["in_supported_claims"] and record["answer_checks"]["ok"]
    record["outcome"] = "correct_partial" if record["correct_partial"] else "incorrect"
    return record


def run_case(api: Api, case: dict, corpus: dict[str, dict]) -> dict:
    spans = {part["key"]: quote_span(corpus, part["doc_id"], part["quote"]) for part in case["parts"]}
    first, second = case["parts"]
    result: dict = {"case": case["id"], "question": case["question"], "diagnostic_substitution": False}
    reply = api.trial(case["question"])
    result["full"] = {"http_status": reply.status, "wall_s": round(reply.wall_s, 3), "response": reply.body}
    if not reply.ok or is_error_body(reply.body):
        result["full"]["outcome"] = "technical_failure"
        result["full"]["error"] = reply.error or reply.body
        result["supported_claims"] = 0
        result["ablations"] = []
        return result
    body = reply.body
    found = body.get("found", [])
    articles = found_articles(found)
    ranks = {part["key"]: (articles.index(part["doc_id"]) + 1 if part["doc_id"] in articles else None) for part in case["parts"]}
    answer = body["answer"]
    full_scores = score_full(answer, spans)
    result["full"].update({
        "found_top5": [{"doc_id": d, "title": corpus.get(d, {}).get("title")} for d in articles[:5]],
        "article_ranks": ranks,
        "both_in_top5": all(r is not None and r <= 5 for r in ranks.values()),
        "retrieval_failures": [k for k, r in ranks.items() if r is None],
        "found_checks": check_found(found, corpus),
        "context": answer.get("retrieved", []),
        "answer_checks": check_answer(answer, corpus),
        "claims_supported": full_scores,
        "status": answer.get("status"),
        "latency_s": answer.get("latency_s"),
        "llm_calls": answer.get("llm_calls"),
    })
    result["supported_claims"] = sum(full_scores.values())
    trial_id = body["trial_id"]
    sent = sent_ids(body)
    result["full"]["sent"] = sent
    result["full"]["bases_not_sent"] = [p["key"] for p in case["parts"]
                                        if p["doc_id"] in articles and not any(c.partition("#")[0] == p["doc_id"] for c in sent)]
    result["ablations"] = [
        ablation(api, trial_id, found, sent, case, second, first, spans, corpus),  # the required run
        ablation(api, trial_id, found, sent, case, first, second, spans, corpus),  # the opposite side
    ]
    unknown = api.ablate(trial_id, [UNKNOWN_CHUNK])
    result["unknown_id_rejected"] = unknown.status is not None and 400 <= unknown.status < 500 and is_error_body(unknown.body)
    return result


def summarize(results: list[dict]) -> dict:
    required = [r["ablations"][0] for r in results if r.get("ablations")]
    opposite = [r["ablations"][1] for r in results if len(r.get("ablations", [])) > 1]
    discrepancies = []
    for r in results:
        full = r["full"]
        if full.get("outcome") == "technical_failure":
            discrepancies.append(f"{r['case']}: full trial failed technically: {full.get('error')}")
            continue
        for key in full.get("retrieval_failures", []):
            discrepancies.append(f"{r['case']}: search did not find the basis for '{key}' (retrieval failure)")
        for key in full.get("bases_not_sent", []):
            discrepancies.append(f"{r['case']}: basis for '{key}' was found but not given to the generator")
        for key, rank in full.get("article_ranks", {}).items():
            if rank is not None and rank > 5:
                discrepancies.append(f"{r['case']}: basis for '{key}' at article rank {rank}, outside the top-5")
        for key, ok in full.get("claims_supported", {}).items():
            if not ok:
                discrepancies.append(f"{r['case']}: no supported claim with the control quote for '{key}'")
        for problem in full.get("answer_checks", {}).get("problems", []):
            discrepancies.append(f"{r['case']}: full answer: {problem}")
        for ab in r.get("ablations", []):
            if ab.get("outcome") != "correct_partial":
                failed = [k for k, v in ab.get("checks", {}).items() if not v]
                discrepancies.append(f"{r['case']}: removal of '{ab['removed']}': {ab.get('outcome')} "
                                     f"{failed or ''} status={ab.get('status')} gap={ab.get('gap_marked')} "
                                     f"kept={ab.get('kept_supported')} leaks={ab.get('leaks', {}).get('in_supported_claims')}")
        if not r.get("unknown_id_rejected", False):
            discrepancies.append(f"{r['case']}: an unknown chunk id was not rejected with a 4xx error")
    return {
        "supported_claims": {"numerator": sum(r.get("supported_claims", 0) for r in results), "denominator": 2 * len(results)},
        "correct_partials": {"numerator": sum(a.get("correct_partial", False) for a in required), "denominator": len(results)},
        "opposite_side": {"numerator": sum(a.get("correct_partial", False) for a in opposite), "denominator": len(results)},
        "both_bases_top5": {"numerator": sum(r["full"].get("both_in_top5", False) for r in results), "denominator": len(results)},
        "discrepancies": discrepancies,
    }


def render(record: dict) -> str:
    s = record["summary"]
    r = lambda x: f"{x['numerator']}/{x['denominator']}"
    lines = ["# Испытание двух источников · DalelAI", "",
             f"Время (UTC): {record['started']}. API: `{record['api']}`. Продукт: `{record['product'].get('sha')}`"
             f"{' (есть незакоммиченные изменения)' if record['product'].get('dirty') else ''}. "
             f"Health: `{json.dumps(record['health'], ensure_ascii=False)}`.", "",
             "Ручная подстановка оснований не использовалась. Все числа — фактический прогон через `/api/v1/trials`. "
             "Удаляются все переданные генератору фрагменты статьи удаляемой части.", "",
             "| Показатель | Итог |", "|---|---:|",
             f"| Подтверждённые утверждения в полных прогонах | **{r(s['supported_claims'])}** |",
             f"| Корректные частичные ответы (удалена вторая часть) | **{r(s['correct_partials'])}** |",
             f"| Удаление противоположной стороны (первая часть) | {r(s['opposite_side'])} |",
             f"| Оба основания в топ‑5 исходной выдачи | {r(s['both_bases_top5'])} |", ""]
    for case in record["results"]:
        full = case["full"]
        lines += [f"## {case['case']}", "", f"Вопрос: {case['question']}", ""]
        if full.get("outcome") == "technical_failure":
            lines += [f"Техническая ошибка: `{full.get('error')}`", ""]
            continue
        lines += [f"Топ‑5 статей исходной выдачи: {', '.join(x['doc_id'] for x in full['found_top5'])}.",
                  f"Ранги эталонных статей: {full['article_ranks']}. Переданный контекст: {full['context']}.",
                  f"Статус {full['status']}, задержка {full['latency_s']} с, вызовов модели {full['llm_calls']}; "
                  f"утверждения с контрольной цитатой: {full['claims_supported']}.", ""]
        for ab in case["ablations"]:
            lines.append(f"- Удалено `{ab['removed']}` ({len(ab['exclude_chunk_ids'])} фрагм.): **{ab['outcome']}**; "
                         f"проверки {ab.get('checks')}; привязка выводов {ab.get('claim_bindings')}; статус {ab.get('status')}; отвлекающие {[d['chunk_id'] for d in ab.get('distractors', [])]}; "
                         f"задержка {ab.get('latency_s')} с.")
        lines += [f"- Неизвестный ID отклонён: {case.get('unknown_id_rejected')}.", ""]
    lines += ["## Расхождения", ""] + [f"- {d}" for d in s["discrepancies"] or ["нет"]] + [""]
    lines += ["Тематическую близость отвлекающего фрагмента и смысл каждого вывода подтверждает рецензент.", ""]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default=DEFAULT_API)
    parser.add_argument("--corpus", type=Path, default=Path("data/corpus.jsonl"))
    parser.add_argument("--cases", type=Path, default=TWO_SOURCE)
    parser.add_argument("--product-root", type=Path, default=Path("."))
    parser.add_argument("--out", type=Path, default=Path("runs/trials"))
    parser.add_argument("--timeout", type=float, default=900)
    args = parser.parse_args()
    cases = load_cases(args.cases)
    corpus = load_corpus(args.corpus)
    api = Api(args.api, args.timeout)
    started = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    health = api.health()
    if not health.ok:
        print(f"error: product API unavailable at {args.api}: {health.error or health.body}", file=sys.stderr)
        raise SystemExit(2)
    results = [run_case(api, case, corpus) for case in cases]
    record = {"started": started, "api": args.api, "health": health.body, "product": git_state(args.product_root),
              "results": results, "summary": summarize(results)}
    out = args.out / started.replace(":", "")
    atomic_write_json(out / "trials.json", record)
    atomic_write_text(out / "trials.md", render(record))
    print(json.dumps(record["summary"], ensure_ascii=False, indent=2))
    print(f"written {out}")


if __name__ == "__main__":
    main()
