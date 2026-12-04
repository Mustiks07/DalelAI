"""Resolve explicit, singular article references in the source act's own text."""

from __future__ import annotations

import re
from collections.abc import Iterator
from typing import TypedDict

from .contracts import Article, SearchIndex


class ArticleReference(TypedDict):
    source_start: int
    source_end: int
    mention: str
    target_doc_id: str
    target_title: str
    target_act_status: str
    target_repealed_article: bool


# ASCII and nonbreaking hyphens occur inside a single article number. An en/em
# dash between numbers is never converted to a subarticle identifier.
NUMBER = r"[0-9]+(?:[-‑][0-9]+)*"
KZ_ARTICLE = r"(?:бабы(?:ның|ндағы|нда|на|мен|нан|н)?|бап(?:тың|та|қа|ты|пен|тан)?)"
RU_ARTICLE = r"(?:стать(?:я|и|е|ю|[её]й)|ст\.)"
REFERENCE = re.compile(
    rf"\bосы\s+(?P<kz_kind>кодекст[іi]ң|заңның)\s+(?P<kz_number>{NUMBER})"
    rf"\s*[-‑–]\s*{KZ_ARTICLE}\b"
    rf"|\b(?P<ru_article>{RU_ARTICLE})\s+(?P<ru_number>{NUMBER})\s+"
    r"настоящего\s+(?P<ru_kind>кодекса|закона)\b",
    re.IGNORECASE,
)
KZ_CONTINUATION = re.compile(
    rf"\s*(?:(?:,|[-–—])\s*|(?:және|немесе|мен|бен|пен|бастап)\s+)"
    rf"{NUMBER}\s*[-‑–]\s*ба[пб]",
    re.IGNORECASE,
)
KZ_RANGE_END = re.compile(
    rf"\s+(?:(?:бастап\s+)?(?:осы\s+(?:кодекст[іi]ң|заңның)\s+)?"
    rf"{NUMBER}\s*[-‑–]\s*{KZ_ARTICLE}\s+)?(?:дейін|шейін)\b",
    re.IGNORECASE,
)
RU_CONTINUATION = re.compile(rf"\s+(?:по|до)\s+{RU_ARTICLE}\s+{NUMBER}\b", re.IGNORECASE)
RU_PRECEDING_LIST = re.compile(
    rf"(?:{RU_ARTICLE}|статьями|статьях)\s+{NUMBER}\s*(?:,|и|или|по|до|[-–—])\s*$",
    re.IGNORECASE,
)
QUOTES = re.compile(r'[«»“”„"]')
CLOSERS = {"«": {"»"}, '"': {'"'}, "“": {"”"}, "„": {"“", "”"}}
OFFICIAL_ID = re.compile(r"[KZ][0-9_]+", re.IGNORECASE)


def _matches_act_kind(article: Article, kind: str) -> bool:
    # Some partner titles omit the word "кодекс" entirely, e.g. the family code.
    title = article.act_title_ru.casefold()
    if re.search(r"\bконституция\b", title):
        return False
    if OFFICIAL_ID.fullmatch(article.act_id):
        return kind == ("code" if article.act_id[0].upper() == "K" else "law")
    form = re.search(r"\b(закон|кодекс)\b", title)
    if form:
        return kind == ("code" if form[1] == "кодекс" else "law")
    # Explicit self-reference is sufficient for sources with unclassified metadata.
    return True


def _quoted_ranges(text: str) -> Iterator[tuple[int, int]]:
    stack = []
    start = 0
    for m in QUOTES.finditer(text):
        char = m[0]
        if stack and char in CLOSERS[stack[-1]]:
            stack.pop()
            if not stack:
                yield start, m.end()
        elif char in CLOSERS:
            if not stack:
                start = m.start()
            stack.append(char)
    if stack:
        yield start, len(text)


def _mentions(article: Article) -> Iterator[tuple[int, int, str]]:
    text = article.text
    quotes = _quoted_ranges(text)
    quote = next(quotes, None)
    for match in REFERENCE.finditer(text):
        while quote and quote[1] <= match.start():
            quote = next(quotes, None)
        if quote and quote[0] < match.end():
            # "This Law" inside a quotation can mean the act being quoted.
            continue
        if number := match["kz_number"]:
            if KZ_CONTINUATION.match(text, match.end()) or KZ_RANGE_END.match(text, match.end()):
                continue
            kind = "code" if match["kz_kind"].casefold().startswith("кодекс") else "law"
        else:
            number = match["ru_number"]
            if RU_PRECEDING_LIST.search(
                text, max(0, match.start() - 100), match.start()
            ) or RU_CONTINUATION.match(text, match.end()):
                continue
            if re.search("[-‑]", number) and match["ru_article"].casefold() in {"статьи", "ст."}:
                # "статьи 10-12" can mean articles 10 through 12.
                continue
            kind = "code" if match["ru_kind"].casefold() == "кодекса" else "law"
        if _matches_act_kind(article, kind):
            yield match.start(), match.end(), number.replace("‑", "-")


def article_references(index: SearchIndex, article: Article) -> list[ArticleReference]:
    """Return ordered, nonoverlapping ranges in Python Unicode code points.

    A repeated mention is a separate link. Target lookup is exact and scoped to
    the source act. Missing articles and uncertain references have no link.
    """
    targets: dict[str, Article | None] = {}
    result: list[ArticleReference] = []
    for start, end, number in _mentions(article):
        doc_id = f"{article.act_id}:{number}"
        if doc_id not in targets:
            targets[doc_id] = index.article(doc_id)
        target = targets[doc_id]
        if (
            target is None
            or target.act_id != article.act_id
            or target.doc_id != doc_id
            or target.article != number
        ):
            continue
        result.append(
            ArticleReference(
                source_start=start,
                source_end=end,
                mention=article.text[start:end],
                target_doc_id=target.doc_id,
                target_title=target.title,
                target_act_status=target.act_status,
                target_repealed_article=target.repealed_article,
            )
        )
    return result
