"""Does the stated conclusion follow from its own cited text? Zero extra model calls.

Three questions are kept apart: the quote is verbatim (checked by the evidence contract),
the conclusion follows from the quote (this module), and the conclusion answers the
question (claim scope and quantity checks). Only units actually sent in the current
request are consulted: no article id, gold answer, removed text or earlier response.
"""

from __future__ import annotations

import math
import re

from .answer_grounding import MISSING_BASIS
from .claim_scope import _key, concepts
from .search_refinement import grounds_span, grounds_topic

# Particles, negation and quantifier words carry no legal specifics of their own.
_PARTICLES = {_key(w) for w in """емес жоқ иә көп кем кемінде артық аз болса болмайды болады болу болған
болмаса айдан айына тек ғана әрі сондай егер бап бабы бабына тармақ""".split()}


_DISPOSITION = re.compile(r"(?:арызды қанағаттандыру туралы шешім|сот(?:тың)? шешім)", re.I)


# Withdrawing a statement whose specifics occur nowhere in the context was measured (variant C in
# docs/evaluation/observations/evidence-runtime) and caused a false refusal on a real paraphrase;
# it is off by default. Set a number (e.g. 3) only for that comparison.
INVENTED_MIN = None
# Variant A of the comparison (quantity check only) turns the whole module off.
ENABLED = True


def _content(text):
    return {c for c in concepts(text) if c not in _PARTICLES}


def _absent(words, known):
    """Concepts not matched by any known concept on a three-letter stem (tolerates inflection)."""
    stems = {k[:3] for k in known}
    return {w for w in words if w[:3] not in stems}


def anchor_statement(section, text, state, evidence, units):
    """Re-anchor or withdraw a conclusion whose specific content is absent from its own quote.

    - If the specifics are together in one other sent unit that answers the question at
      least as well, publish that unit verbatim (the statement already relied on it).
    - If they come only from a unit that answers the question worse, the conclusion is not
      established by what was sent: withdraw it and keep an explicit gap.
    - Otherwise keep it; a paraphrase with new wording is not a reason for refusal.
    """
    if not ENABLED or state not in ("supported", "conditional") or not evidence:
        return text, state, evidence
    # A court disposition may authorize implementation without enumerating the
    # conditions asked for. Use the actual list only if it is in the sent context.
    if state == "supported" and len(evidence) == 1 and _DISPOSITION.search(evidence[0].quote):
        topic = grounds_topic(section)
        if topic and grounds_span(topic, evidence[0].quote) is None:
            matching = [u for u in units if grounds_span(topic, u.quote) is not None]
            if len(matching) == 1:
                unit = matching[0]
                return "«" + unit.quote + "»", state, [unit]
            qualified = "«" + evidence[0].quote + "» Сұралған негіздердің толық тізбесі бұл дәйексөзбен расталмайды."
            return qualified, "conditional", evidence
    asked = concepts(section)
    cited = set().union(*(concepts(e.quote) for e in evidence))
    novel = _absent(_content(text), asked | cited)
    if len(novel) < 2:
        return text, state, evidence
    asked_cited = len(asked & cited)
    others = [u for u in units if u not in evidence]
    need = max(2, math.ceil(0.75 * len(novel)))
    holders = []
    for unit in others:
        carried = novel - _absent(novel, concepts(unit.quote))
        if len(carried) >= need:
            holders.append((len(carried), len(asked & concepts(unit.quote)), unit))
    if holders:
        holders.sort(key=lambda h: (-h[0], -h[1]))
        best = holders[0]
        unique = len(holders) == 1 or holders[1][:2] != best[:2]
        if unique and best[1] >= asked_cited:
            return "«" + best[2].quote + "»", state, [best[2]]
        return MISSING_BASIS, "missing", []
    everywhere = set().union(*(concepts(u.quote) for u in units)) if units else set()
    if INVENTED_MIN is not None and len(novel) >= INVENTED_MIN and novel == _absent(novel, everywhere):
        return MISSING_BASIS, "missing", []
    return text, state, evidence
