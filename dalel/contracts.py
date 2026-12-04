"""Shared types at the corpus, search and answer boundaries."""

from dataclasses import dataclass
from typing import Literal, Protocol

Mode = Literal["A", "B", "C"]
AnswerStatus = Literal["complete", "partial", "insufficient", "unverified"]
ClaimStatus = Literal["supported", "missing", "conditional", "conflict", "unverified"]
SNAPSHOT = "436fbad5fac76f5d98225e4ad676bdb8029cb935"


@dataclass(frozen=True, slots=True)
class ArticleSummary:
    doc_id: str
    act_id: str
    act_title_ru: str
    article: str
    title: str
    act_status: str
    repealed_article: bool
    valid_from: str | None
    valid_until: str | None


@dataclass(frozen=True, slots=True)
class Article(ArticleSummary):
    text: str


@dataclass(frozen=True, slots=True)
class Passage:
    doc_id: str
    chunk_id: str
    start: int
    end: int
    text: str
    title: str
    act_status: str
    repealed_article: bool
    valid_from: str | None
    valid_until: str | None
    score: float


class SearchIndex(Protocol):
    def article(self, doc_id: str) -> Article | None: ...

    def catalog(self, query: str = "", *, offset: int = 0, limit: int = 20) -> list[ArticleSummary]: ...

    def catalog_page(self, query: str, *, status: str, offset: int, limit: int) -> tuple[list[ArticleSummary], int, int]: ...

    def quote_candidates(self, quote: str, offset: int = 0, limit: int = 8) -> tuple[list[str], int]: ...

    def search(self, question: str, *, mode: str = "C", limit: int = 10) -> list[Passage]: ...


@dataclass(frozen=True, slots=True)
class Evidence:
    doc_id: str
    chunk_id: str
    start: int
    end: int
    quote: str


@dataclass(frozen=True, slots=True)
class Claim:
    part: str
    text: str
    status: ClaimStatus
    evidence: list[Evidence]
    section: int | None = None


@dataclass(frozen=True, slots=True)
class Answer:
    question: str
    mode: Mode
    status: AnswerStatus
    answer: str
    claims: list[Claim]
    retrieved: list[str]
    citations: list[str]
    abstain: bool
    latency_s: float
    llm_calls: int
    snapshot: str


def evidence_for(article: Article, passage: Passage, start: int, end: int) -> Evidence:
    """Validate a half-open original-text range inside a supplied passage."""
    if article.doc_id != passage.doc_id or passage.chunk_id.partition("#")[0] != article.doc_id:
        raise ValueError("Source article and passage do not match")
    if not 0 <= passage.start <= start < end <= passage.end <= len(article.text):
        raise ValueError("Evidence range lies outside the supplied passage")
    if article.text[passage.start : passage.end] != passage.text:
        raise ValueError("Passage differs from the original article")
    return Evidence(article.doc_id, passage.chunk_id, start, end, article.text[start:end])
