"""HTTP client for the public `/api/v1` contract and checks on Answer objects."""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any

from .references import Span

DEFAULT_API = "http://127.0.0.1:8070/api/v1"
NUMBER = re.compile(r"\d+(?:[.,]\d+)?")
ARTICLE_REF = re.compile(r"(\d+(?:-\d+)?)\s*-\s*ба[бп]")


@dataclass
class Reply:
    status: int | None
    body: Any
    wall_s: float
    error: str | None = None

    @property
    def ok(self) -> bool:
        return self.status is not None and 200 <= self.status < 300 and self.error is None


class Api:
    def __init__(self, base: str = DEFAULT_API, timeout: float = 600.0):
        self.base = base.rstrip("/")
        self.timeout = timeout

    def call(self, method: str, path: str, body: Any = None) -> Reply:
        data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(self.base + path, data, {"Content-Type": "application/json"}, method=method)
        started = time.perf_counter()
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                raw = response.read().decode("utf-8")
                return Reply(response.status, json.loads(raw) if raw else None, time.perf_counter() - started)
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            try:
                body = json.loads(raw)
            except json.JSONDecodeError:
                body = raw
            return Reply(exc.code, body, time.perf_counter() - started)
        except (OSError, ValueError) as exc:
            return Reply(None, None, time.perf_counter() - started, f"{type(exc).__name__}: {exc}")

    def health(self) -> Reply:
        return self.call("GET", "/health")

    def article(self, doc_id: str) -> Reply:
        return self.call("GET", "/articles/" + urllib.parse.quote(doc_id, safe=""))

    def search(self, question: str, mode: str = "C", limit: int = 10) -> Reply:
        return self.call("POST", "/search", {"question": question, "mode": mode, "limit": limit})

    def answer(self, question: str, mode: str = "C") -> Reply:
        return self.call("POST", "/answers", {"question": question, "mode": mode})

    def trial(self, question: str) -> Reply:
        return self.call("POST", "/trials", {"question": question})

    def ablate(self, trial_id: str, exclude: list[str]) -> Reply:
        return self.call("POST", f"/trials/{urllib.parse.quote(trial_id, safe='')}/ablate", {"exclude_chunk_ids": exclude})


def is_error_body(body: Any) -> bool:
    return isinstance(body, dict) and isinstance(body.get("error"), dict) and "code" in body["error"]


def evidence_items(answer: dict):
    for index, claim in enumerate(answer.get("claims", [])):
        for evidence in claim.get("evidence", []):
            yield index, claim, evidence


def supports(answer: dict, span: Span) -> bool:
    """A supported claim cites the reference article and overlaps the control quote."""
    return any(claim.get("status") == "supported" and span.overlaps(ev["doc_id"], ev["start"], ev["end"])
               for _, claim, ev in evidence_items(answer))


def check_answer(answer: dict, corpus: dict[str, dict]) -> dict:
    """Contract invariants that hold for any answer, whatever the question."""
    problems: list[str] = []  # contract violations
    flags: list[str] = []  # need a reviewer's look, not automatic failures
    retrieved = list(answer.get("retrieved", []))
    citations = list(answer.get("citations", []))
    claims = answer.get("claims", [])
    for field in ("question", "mode", "status", "answer", "claims", "retrieved", "citations", "abstain",
                  "latency_s", "llm_calls", "snapshot"):
        if field not in answer:
            problems.append(f"missing field {field}")
    verified_supported = 0
    supported = 0
    for index, claim, ev in evidence_items(answer):
        where = f"claim {index}"
        if ev.get("chunk_id") not in retrieved:
            problems.append(f"{where}: evidence chunk {ev.get('chunk_id')} was not in the supplied context")
        if str(ev.get("chunk_id", "")).partition("#")[0] != ev.get("doc_id"):
            problems.append(f"{where}: chunk {ev.get('chunk_id')} does not belong to {ev.get('doc_id')}")
        article = corpus.get(ev.get("doc_id"))
        if article is None:
            problems.append(f"{where}: {ev.get('doc_id')} is not in the pinned corpus")
            continue
        start, end = ev.get("start"), ev.get("end")
        if not (isinstance(start, int) and isinstance(end, int) and 0 <= start < end <= len(article["text"])):
            problems.append(f"{where}: range {start}..{end} is outside the article")
        elif article["text"][start:end] != ev.get("quote"):
            problems.append(f"{where}: quote differs from the original range")
        if claim.get("status") == "supported":
            if not article["text"].strip():
                problems.append(f"{where}: supported by an empty article {ev['doc_id']}")
            if article["repealed_article"] or article["act_status"] != "in_force":
                problems.append(f"{where}: supported by {ev['doc_id']} ({article['act_status']}, excluded={article['repealed_article']})")
    for claim in claims:
        if claim.get("status") == "supported":
            supported += 1
            if claim.get("evidence"):
                verified_supported += 1
            else:
                problems.append("supported claim without evidence")
            quotes = " ".join(ev.get("quote", "") for ev in claim.get("evidence", []))
            for number in NUMBER.findall(claim.get("text", "")):
                if number not in quotes:
                    flags.append(f"number {number} in a supported claim is not written the same way in its quotes")
        elif claim.get("evidence") and claim.get("status") in ("missing", "unverified"):
            problems.append(f"claim with status {claim.get('status')} carries evidence")
    cited_numbers = {doc.split(":", 1)[1].split("#")[0] for doc in citations if ":" in doc}
    unknown_refs = sorted({ref for ref in ARTICLE_REF.findall(answer.get("answer", "")) if ref not in cited_numbers})
    evidence_docs = {ev.get("doc_id") for _, _, ev in evidence_items(answer)}
    if evidence_docs - set(citations):
        problems.append(f"evidence articles {sorted(evidence_docs - set(citations))} are missing from citations")
    if set(citations) - evidence_docs:
        flags.append(f"cited without evidence: {sorted(set(citations) - evidence_docs)}")
    if unknown_refs:
        flags.append(f"answer mentions articles not cited: {unknown_refs}")
    if len(set(citations)) != len(citations):
        problems.append("citations repeat an article")
    if answer.get("abstain") and supported:
        problems.append("abstain=true but supported claims are present")
    if answer.get("status") == "complete" and any(c.get("status") != "supported" for c in claims):
        problems.append("status complete with unsupported parts")
    if answer.get("status") == "insufficient" and supported:
        problems.append("status insufficient with supported claims")
    if answer.get("mode") == "A" and (retrieved or citations or answer.get("status") != "unverified"):
        problems.append("mode A must be unverified without sources")
    unverified = sum(c.get("status") in ("unverified",) for c in claims) + (supported - verified_supported)
    return {"ok": not problems, "problems": problems, "flags": flags, "claims": len(claims), "supported": supported,
            "unverified_claims": unverified, "unreferenced_article_mentions": unknown_refs}
