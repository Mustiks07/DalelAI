"""Check the subject of a generated proposition against the question and its own transmitted authority."""
from __future__ import annotations

import re
from dataclasses import replace

from .answer_grounding import CONDITION, facets, focus
from .contracts import Claim
from .recipient_scope import MISSING_RECIPIENT, dependent_holder, personal_objects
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


_CONDITIONAL_END = re.compile(r"^.{2,400}\b\w+(?:маса|месе|баса|бесе|паса|песе|са|се),\s*", re.I)
_DATIVE = re.compile(r"^([а-яәіңғүұқөһ]{3,})(?:ға|ге|қа|ке)$", re.I)
_FINITE = re.compile(r"(?:ады|еді|йды|йді|лады|леді|ған|ген|ды|ді|ты|ті)$", re.I)


def _exchanged_roles(statement, excerpt):
    """Recognize an explicit two-way nominative/dative swap with the same final verb.

    Keep plural clauses, changed predicates, passive rephrasings and unnamed actors intact.
    """
    def roles(text):
        clean = re.sub(r"^\s*\d+[.)]\s*", "", text.strip(" «»\t\r\n")).rstrip(".!?")
        if re.search(r"[,;:.!?]", clean):
            return None
        tokens = words(clean)
        if len(tokens) < 4 or not _FINITE.search(tokens[-1]):
            return None
        recipients = {m[1] for t in tokens[:-1] if (m := _DATIVE.fullmatch(t))}
        return tokens[-1], set(tokens[:-1]), recipients

    left, right = roles(statement), roles(excerpt)
    if not left or not right or left[0] != right[0]:
        return False
    # Both noun forms must be explicitly observed: an unmarked actor in one sentence is precisely
    # the marked recipient in the other, and vice versa. Word order and common nouns alone are insufficient.
    return bool((left[2] - right[2]) & right[1]) and bool((right[2] - left[2]) & left[1])


def _exception_neighbor(evidence, sources, subject):
    for source in sources:
        if source.passage.chunk_id != evidence.chunk_id:
            continue
        for (_, unit), (_, following) in zip(source.units, source.units[1:]):
            if unit != evidence or not 0 <= following.start - unit.end <= 3:
                continue
            # A new numbered paragraph or a different topic is not an exception to the cited rule.
            if re.match(r"^\s*\d+[.)]", following.quote) or not _CAVEAT.search(following.quote):
                continue
            shared = concepts(unit.quote) & concepts(following.quote)
            if len(shared) >= 2 and shared & subject:
                return following
    return None


MISSING_OTHER_PART = ("Берілген үзінділерде бұл бөлікке тікелей жауап беретін норма жоқ: "
                      "табылған ереже сұрақтың басқа бөлігіне қатысты.")


def _block_focus(sections):
    """Distinctive concepts of each block's actual request (background sentences excluded)."""
    subjects = [concepts(s) for s in sections]
    return [concepts(focus(s)) - set().union(*(o for j, o in enumerate(subjects) if j != i))
            for i, s in enumerate(sections)]


def place_by_subject(claims, sections):
    """Keep each assertion in the question block it actually answers.

    After one basis is withdrawn, a model often restates the remaining rule under the
    other block. Only lexical concepts of the question blocks, the claim and its own
    cited units are compared; no article, gold answer or earlier response is consulted.
    Only a block whose every assertion concerns another block is corrected: a claim that
    clearly answers another block moves there when it answers that block more fully than
    anything already there, otherwise it is withdrawn and its own block keeps a gap.
    The model's short label may only withdraw a claim, never establish one.
    Returns the new claim list and the blocks emptied by a withdrawal.
    """
    if len(sections) < 2:
        return list(claims), set()
    wanted = _block_focus(sections)
    assertions = {n: c for n, c in enumerate(claims) if c.status in {"supported", "conditional"} and c.evidence}
    flags, covers = {}, {}
    for n, claim in assertions.items():
        pos = claim.section - 1
        assertion = concepts(claim.text)
        cov = covers[n] = [len(assertion & goal) for goal in wanted]
        basis = set().union(*(concepts(e.quote) for e in claim.evidence))
        label = concepts(claim.part)
        open_slot = bool(_OPEN_SLOT.search(sections[pos]))
        target = max((j for j in range(len(sections)) if j != pos), key=lambda j: cov[j])
        # The statement concerns another block more than this one. It may move there only when
        # its own cited text also establishes that block's subject; otherwise it is withdrawn.
        if cov[target] >= 2 and cov[target] > cov[pos] and not (open_slot and cov[pos]):
            flags[n] = ("move" if len(basis & wanted[target]) >= 2 else "drop", target)
        # The model's own heading names only another block, and the statement repeats it.
        elif not label & wanted[pos] and label & wanted[target] and cov[target] >= 1 and not open_slot:
            flags[n] = ("drop", target)
    # A block is corrected only when every assertion in it concerns another block.
    corrected = {c.section for c in assertions.values()
                 if all(m in flags for m, o in assertions.items() if o.section == c.section)}

    def best_answer(section):
        """How fully the assertions that stay in a block answer it."""
        return max((covers[m][section - 1] for m, c in assertions.items()
                    if c.section == section and not (m in flags and section in corrected)), default=0)

    result, emptied, filled = [], set(), set()
    for n, claim in enumerate(claims):
        if n not in flags or claim.section not in corrected:
            result.append(claim)
            continue
        kind, target = flags[n]
        emptied.add(claim.section - 1)
        # A move adds the fuller answer and never displaces an equally or better grounded one.
        if kind == "move" and target + 1 not in filled and covers[n][target] > best_answer(target + 1):
            filled.add(target + 1)
            result.append(replace(claim, section=target + 1))
    # A grounded answer moved into a block supersedes the model's own empty marker there.
    result = [c for c in result if not (c.section in filled and c.status == "missing" and not c.evidence)]
    return result, {i for i in emptied if not any(c.section == i + 1 and c.status != "missing" for c in result)}


def constrain_scope(claims, sections, sources, missing):
    """A model's question label is not proof. Never consult candidates omitted from the prompt."""
    claims, misplaced = place_by_subject(claims, sections)
    subjects = [concepts(s) for s in sections]
    distinct = [s - set().union(*(o for j, o in enumerate(subjects) if i != j)) for i, s in enumerate(subjects)]
    question = " ".join(sections)
    owners = [personal_objects(s, question) for s in sections]
    kept, rejected, recipient_gaps = [], {}, set()
    for claim in claims:
        if claim.status not in {"supported", "conditional"} or not claim.evidence:
            kept.append(claim)
            continue
        pos = claim.section - 1
        unit = claim.evidence[0]
        if claim.status == "supported":
            affected = [i for i, owner in enumerate(owners) if owner and (i == pos or dependent_holder(owner, claim.text))
                        and all(dependent_holder(owner, e.quote) for e in claim.evidence)]
            if len(affected) == 1:
                target = affected[0]
                rejected.setdefault(target, sections[target])
                recipient_gaps.add(target)
                continue
        assertion, label = concepts(claim.text), concepts(claim.part)
        consequence = concepts(_CONDITIONAL_END.sub("", CONDITION.sub("", claim.text)))
        basis = set().union(*(concepts(e.quote) for e in claim.evidence))
        named_goal = distinct[pos] & label
        # Evidence must establish a stated object/action imported from a different question block.
        foreign = next((j for j, goal in enumerate(distinct)
                        if j != pos and len(consequence & goal) >= 2 and not basis & goal), None)
        if foreign is not None:
            rejected.setdefault(foreign, sections[foreign])
            continue
        # For a topic explicitly named in both the question and the model's own short heading,
        # a paragraph lacking every distinctive concept cannot substantiate a new legal finding.
        open_slot = bool(_OPEN_SLOT.search(sections[pos]))
        quoted_answer_to_slot = open_slot and len(assertion & basis) >= 2
        combined_heading = len(facets(sections[pos])) > 1 and label == subjects[pos]
        repeated_other_proposition = not assertion & named_goal and len(assertion & basis) >= 5 and not open_slot
        if not (quoted_answer_to_slot or combined_heading) and len(named_goal) >= 2 and not basis & named_goal and (
                len(assertion & named_goal) >= 2 or repeated_other_proposition):
            rejected.setdefault(pos, claim.part)
            continue
        if claim.status == "supported" and len(claim.evidence) == 1 and _exchanged_roles(claim.text, unit.quote):
            claim = replace(claim, text="«" + unit.quote + "»")
        # A conditional claim may encode historical applicability or an unresolved resident fact.
        # With multiple bases, extractive replacement could also erase another independent rule.
        if claim.status == "supported" and len(claim.evidence) == 1 and not _CAVEAT.search(claim.text):
            extra = _exception_neighbor(unit, sources, subjects[pos])
            if extra:
                claim = replace(claim, text="«" + unit.quote + "» «" + extra.quote + "»", evidence=[unit, extra])
        kept.append(claim)
    for pos, original in enumerate(sections):
        survivors = [c for c in kept if c.section == pos + 1]
        name = rejected.get(pos, original)
        if not survivors or (pos in rejected and len(facets(original)) > 1
                             and all(c.part != name for c in survivors)):
            reason = (MISSING_RECIPIENT if pos in recipient_gaps
                      else MISSING_OTHER_PART if pos in misplaced and pos not in rejected else missing)
            kept.append(Claim(name, reason, "missing", [], section=pos + 1))
    return kept
