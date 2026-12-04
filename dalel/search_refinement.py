"""Second retrieval pass for questions that ask for several legal findings."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from functools import lru_cache
from math import log1p
from typing import TYPE_CHECKING

from .contracts import Passage
from .search_storage import FOLD, TRANSLATE, words
from .text_units import unit_ranges

if TYPE_CHECKING:
    from .retrieval import LegalIndex


def _form(token: str) -> str:
    decomposed = unicodedata.normalize("NFKD", token.lower().translate(TRANSLATE).replace("ı", "i"))
    return "".join(c for c in decomposed if not unicodedata.combining(c))


def _forms(text: str) -> tuple[str, ...]:
    return tuple(sorted({_form(word) for word in text.split()}, key=lambda w: (-len(w), w)))


# Outer case, possession, plural and verbal endings. Retain a stem of at least three letters.
_ENDINGS = (
    _forms("лардың лердің дардың дердің тардың тердің лардан лерден дардан дерден тардан терден"),
    _forms(
        "ымен імен мен бен пен ның нің дың дің тың тің дан ден тан тен нан нен на не ға ге қа ке да де та те ны ні ды ді ты ті ын ін"
    ),
    _forms("ларыңыз леріңіз дарыңыз деріңіз тарыңыз теріңіз ымыз іміз ыңыз іңіз мыз міз ңыз ңіз сы сі ы і"),
    _forms("лар лер дар дер тар тер"),
    _forms("ған ген қан кен атын етін йтын йтін у а е"),
)
_FINAL_CONSONANT = str.maketrans("gbd", "kpt")


def _stem(raw: str) -> str:
    word = _form(raw)
    for endings in _ENDINGS:
        for suffix in endings:
            if word.endswith(suffix) and len(word) - len(suffix) >= 3:
                word = word[: -len(suffix)]
                break
    return word[:-1] + word[-1:].translate(_FINAL_CONSONANT)


# Cache terms from the public corpus. Resident questions are normalized separately.
_source_stem = lru_cache(maxsize=30000)(_stem)
_STOP = set(
    _forms(
        "мен және да де та те ба бе па пе ма ме не үшін қалай қандай қанша кім қай неге болады бола маған менің ғана ала аламын оның керек тиіс бойынша болып әрі немесе осы бұл онда менің өз өзім сол соны маған біздің қандайда бір"
    )
)
_QUESTION = re.compile(
    r"қандай|кандай|qandai|қалай|калай|қашан|қала[йи]|қанша|кім|неге|қай|\b(?:ма|ме|па|пе|ба|бе|не|kim|me|ma|pe|pa)\b",
    re.IGNORECASE,
)


def grounds_topic(question: str) -> set[str]:
    """Recognize a request for the grounds themselves, including keyboard-only spelling."""
    folded = question.casefold().translate(FOLD).strip(" ?!.")
    if not re.search(r"\b(?:негиздер[а-я]*\s+кандай|кандай\s+негиздер[а-я]*)$", folded):
        return set()
    return {_stem(w) for w in words(folded) if not w.startswith("негиз")
            and w != "кандай" and len(w) > 2 and _form(w) not in _STOP}


def grounds_span(topic, text):
    """Return only an unambiguous, subject-matching enumeration in the original article."""
    if len(topic) < 2 or ":" not in text:
        return None
    matched = []
    for start, end in unit_ranges(text):
        header, sep, items = text[start:end].partition(":")
        if not sep or not re.search(r"\bнегіздер\w*", header, re.I):
            continue
        if not re.match(r"\s*1\)", items) or not re.search(r";\s*2\)", items):
            continue
        header_terms = {_stem(w) for w in words(header.casefold().translate(FOLD))}
        overlap = len(topic & header_terms)
        if overlap >= 2 and 3 * overlap >= 2 * len(topic):
            matched.append((start, end))
    return matched[0] if len(matched) == 1 else None


def question_parts(question: str) -> list[str]:
    explicit = [m[1].strip() for m in re.finditer(r"([^?!.;]+)\?", question) if len(words(m[1])) >= 3]
    if len(explicit) >= 2:
        return explicit[:3]
    joined = re.split(r"\s+(?:және|жане|jäne|ал|al)\s+", question, flags=re.IGNORECASE, maxsplit=2)
    if len(joined) > 1 and all(len(words(part)) >= 3 and _QUESTION.search(part) for part in joined):
        return joined
    return []


# Residents can express personal presence through a person, a movement verb and an obligation.
# Keep all three signals together; ordinary travel, electronic submission and deadlines stay untouched.
_PERSON = re.compile(r"^(?:өзім|өзің|өзі|екеу|екіміз|өздер|бәріміз)")
_MOVEMENT = re.compile(r"^(?:кел(?:у|ем|се|ген)|бар(?:у|ам|са|ған)|қатыс(?:у|ам|са|қан))")
_DUTY = re.compile(r"^(?:керек|қажет|міндетті|талап)")
_ATTENDING = re.compile(r"тікелей\s+қатыс|міндетті\s+түрде\s+қатыс|жеке\s+(?:өз[іи]\w*\s+)?қатыс|"
                       r"қатысу\w*\s+міндетті|жеке\s+өз[іи]\w*\s+кел", re.I)
_ATTENDANCE_QUERY = "тікелей қатысуымен жеке өзі қатысуы міндетті"


def attendance_topic(part: str) -> list[str]:
    tokens = words(part)
    if not all(any(pattern.match(t) for t in tokens) for pattern in (_PERSON, _MOVEMENT, _DUTY)):
        return []
    return [t for t in tokens if _form(t) not in _STOP and not any(p.match(t) for p in (_PERSON, _MOVEMENT, _DUTY))
            and t not in {"бірге", "түрде"} and len(t) > 2]


def _attendance_candidate(index, topic):
    target = {_stem(t)[:4] for t in topic}
    ranked = index._window_search(" ".join([*topic, _ATTENDANCE_QUERY]), "fold", 140)
    best_score = 0
    best = None
    for rank, (aid, window, _) in enumerate(ranked, 1):
        if not index._active[aid]:
            continue
        p = index._passage(aid, window, 0)
        title = {_source_stem(w)[:4] for w in words(p.title)}
        for sentence in re.split(r"(?<=[.!?;])\s+", p.text):
            if not _ATTENDING.search(sentence):
                continue
            phrase = {_source_stem(w)[:4] for w in words(sentence)}
            common = target & phrase
            if not common or (len(common) == 1 and not common & title):
                continue
            score = (len(common) + 0.4 * len(common & title)) / len(target) + 0.15 / (1 + rank / 8)
            if score > best_score:
                best_score, best = score, p
    return best


@dataclass(frozen=True, slots=True)
class _Candidate:
    passage: Passage
    relevance: float
    active: bool


def _candidate_pool(index: LegalIndex, part: str, initial: list[Passage]) -> list[_Candidate]:
    from .retrieval import _latin

    content = " ".join(token for token in words(part) if _form(token) not in _STOP) or part
    channel = "latin" if _latin(part) else "native"
    streams = [index._window_search(content, channel, 160)]
    if channel == "native":
        streams.append(index._window_search(content, "fold", 160))
    votes = Counter()
    for rank, p in enumerate(initial[:8]):
        votes[p.doc_id.partition(":")[0]] += 1 / (3 + rank)
    for stream in streams:
        for rank, (aid, _, _) in enumerate(stream[:12]):
            votes[index._act_for_article[aid]] += 1 / (3 + rank)
    acts = {act for act, _ in votes.most_common(2)}

    scores = defaultdict(float)
    strongest = {}
    for stream in streams:
        for rank, (aid, wid, score) in enumerate(stream, 1):
            # Each facet can retain a different act; strong global matches always survive.
            if index._act_for_article[aid] not in acts and rank > 8:
                continue
            weight = (score / stream[0][2]) / (1 + rank / 18)
            scores[aid] += weight
            if aid not in strongest or weight > strongest[aid][0]:
                strongest[aid] = weight, wid
    for p in initial[:8]:
        aid = index._id_to_num[p.doc_id]
        if aid not in scores:
            scores[aid] = 0.0
            strongest[aid] = 0.0, index._first[aid] + int(p.chunk_id.rpartition("#")[2])
    order = sorted(scores, key=lambda a: (-scores[a], a))[:70]
    return [
        _Candidate(index._passage(a, strongest[a][1], scores[a]), scores[a], index._active[a]) for a in order
    ]


def _facet_winner(part: str, candidates: list[_Candidate]) -> Passage | None:
    terms = {_stem(token) for token in words(part) if _form(token) not in _STOP and len(token) > 1}
    if not terms or not candidates:
        return None
    profiles = []
    frequency = Counter()
    for c in candidates:
        title = set(map(_source_stem, words(c.passage.title)))
        sentences = [
            set(map(_source_stem, words(s))) for s in re.split(r"(?<=[.!?;])\s+(?=\D)", c.passage.text)
        ]
        segments = [title] + [
            s | sentences[i + 1] if i + 1 < len(sentences) else s for i, s in enumerate(sentences)
        ]
        frequency.update(terms.intersection(set.union(*segments)))
        profiles.append((title, segments))
    weights = {t: 0.4 + log1p((len(candidates) + 0.5) / (frequency[t] + 0.5)) for t in sorted(terms)}
    total = sum(weights.values())

    def coverage(tokens):
        return sum(weight for t, weight in weights.items() if t in tokens) / total

    # Evidence is more useful when key words occur in one or two nearby sentences.
    scores = []
    for candidate, (title, segments) in zip(candidates, profiles):
        score = (
            0.68 * max(coverage(seg) for seg in segments)
            + 0.22 * candidate.relevance / max(candidates[0].relevance, 1e-8)
            + 0.10 * coverage(title)
        )
        scores.append(score * (1.09 if candidate.active else 1.0))
    # Pool order supplies a deterministic tie break.
    best = max(range(len(candidates)), key=lambda i: (scores[i], -i))
    return candidates[best].passage


def refine(index: LegalIndex, parts: list[str], initial: list[Passage], limit: int) -> list[Passage]:
    if not parts or not initial:
        return initial[:limit]
    if limit == 1:
        return [replace(initial[0], score=1.0)]
    proposals = []
    for part in parts:
        topic = attendance_topic(part)
        candidate = _attendance_candidate(index, topic) if topic else None
        if candidate is None and len(parts) > 1:
            candidate = _facet_winner(part, _candidate_pool(index, part, initial))
        if candidate is not None:
            proposals.append(candidate)
    if len(parts) == 1 and (not proposals or proposals[0].chunk_id == initial[0].chunk_id):
        return initial[:limit]
    ordered = {}
    for p in [initial[0], *proposals, *initial[1:]]:
        ordered.setdefault(p.doc_id, p)
    # The final score expresses reciprocal position after facet coverage; it is
    # not a probability of legal support or a score comparable across modes.
    return [replace(p, score=1 / rank) for rank, p in enumerate(list(ordered.values())[:limit], 1)]
