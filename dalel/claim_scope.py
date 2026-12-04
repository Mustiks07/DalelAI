"""Check the subject of a generated proposition against the question and its own transmitted authority."""
from __future__ import annotations

import re
from dataclasses import replace

from .answer_grounding import facets
from .contracts import Claim
from .search_refinement import _stem
from .search_storage import words


def _key(token):
    return _stem(token)[:4]


# Interrogatives, pronouns and auxiliary verbs cannot establish the legal subject.
_FUNCTION = {_key(w) for w in """мен біз сіз олар ол оның осы бұл сол үшін бойынша туралы қандай қай қалай кім
қанша неше қайда қашан ма ме бе ба пе па де да та те және немесе ғана керек қажет тиіс болады бола ала
аламын аламыз алады өзінің өз әрқайсысы әрқайсымыз екеуі екеуміз біреу екіншісі жағдай түрде
салдар нәтиже тәртіп последствие порядок
если кто как что может можно какой сколько должен нужно для при его она они каждый лично""".split()}
_CAVEAT = re.compile(r"айрықша\s+жағдай|ерекше\s+жағдай|жағдайлар\w*\s+қоспағанда|"
                     r"исключительн\w*\s+случа|за\s+исключением", re.I)


# An authority, place, date or amount can correctly answer an open slot using entirely new words.
_OPEN_SLOT = re.compile(r"\b(?:кім(?:ге|де|нің)?|қайда|қашан|қанша\w*|неше\w*|кто|кому|куда|где|когда|сколько)\b", re.I)


def concepts(text):
    return {_key(t) for t in words(text) if len(t) >= 3 and not t.isdigit()} - _FUNCTION


def _exception_neighbor(evidence, sources):
    for source in sources:
        if source.passage.chunk_id != evidence.chunk_id:
            continue
        for (_, unit), (_, following) in zip(source.units, source.units[1:]):
            if unit != evidence or not 0 <= following.start - unit.end <= 3:
                continue
            # A new numbered paragraph or a different topic is not an exception to the cited rule.
            if re.match(r"^\s*\d+[.)]", following.quote) or not _CAVEAT.search(following.quote):
                continue
            if len(concepts(unit.quote) & concepts(following.quote)) >= 2:
                return following
    return None


def constrain_scope(claims, sections, sources, missing):
    """A model's question label is not proof. Never consult candidates omitted from the prompt."""
    subjects = [concepts(s) for s in sections]
    distinct = [s - set().union(*(o for j, o in enumerate(subjects) if i != j)) for i, s in enumerate(subjects)]
    kept, rejected = [], {}
    for claim in claims:
        if claim.status not in {"supported", "conditional"} or len(claim.evidence) != 1:
            kept.append(claim)
            continue
        pos = claim.section - 1
        unit = claim.evidence[0]
        assertion, basis, label = concepts(claim.text), concepts(unit.quote), concepts(claim.part)
        named_goal = distinct[pos] & label
        # Evidence must establish a stated object/action imported from a different question block.
        foreign = next((j for j, goal in enumerate(distinct)
                        if j != pos and len(assertion & goal) >= 2 and not basis & goal), None)
        if foreign is not None:
            rejected.setdefault(foreign, sections[foreign])
            continue
        # For a topic explicitly named in both the question and the model's own short heading,
        # a paragraph lacking every distinctive concept cannot substantiate a new legal finding.
        repeated_other_proposition = (not assertion & named_goal and len(assertion & basis) >= 5
                                      and not _OPEN_SLOT.search(sections[pos]))
        if len(named_goal) >= 2 and not basis & named_goal and (
                len(assertion & named_goal) >= 2 or repeated_other_proposition):
            rejected.setdefault(pos, claim.part)
            continue
        extra = _exception_neighbor(unit, sources)
        if extra and not _CAVEAT.search(claim.text):
            claim = replace(claim, text="«" + unit.quote + "» «" + extra.quote + "»", evidence=[unit, extra])
        kept.append(claim)
    for pos, original in enumerate(sections):
        survivors = [c for c in kept if c.section == pos + 1]
        name = rejected.get(pos, original)
        if not survivors or (pos in rejected and len(facets(original)) > 1
                             and all(c.part != name for c in survivors)):
            kept.append(Claim(name, missing, "missing", [], section=pos + 1))
    return kept
