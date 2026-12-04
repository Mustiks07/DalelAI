"""Question-part alignment over complete evidence units actually sent to the local model."""

import math
import re
from collections import Counter
from dataclasses import dataclass

from .answer_quantity import ASK, missing_quantity
from .contracts import Evidence

STOP = set("""ал немесе және да де та те ма ме ба бе па пе бұл сол осы оның мен сіз біз
ол олар үшін бойынша туралы егер онда ғана қалай қандай қайсы кім қанша неше
могу ли я мы вы может можно как какой какую сколько или при для the can may
what how when who and if of to by in are""".split())
AUX = ("аламы", "аласы", "болады", "болсам", "болсаң", "болсаңыз", "болғанда", "болатын")
OPERATIVE = re.compile(r"\b(?:құқылы|құқығы|міндетті|тиіс|қажет|тыйым|рұқсат|"
                       r"[\w-]{2,}(?:лады|леді|нады|неді|тады|теді|йды|йді|майды|мейді|"
                       r"пайды|пейді|байды|бейді|дырылады|діріледі)|обязан\w*|вправе|"
                       r"разреш\w*|запрещ\w*|допуска\w*|предоставля\w*)\b", re.I)
CONDITION = re.compile(r"\b(?:егер(?:\s+де)?|тек\s+егер|если|только\s+при|provided\s+that|only\s+if|if)\s+"
                       r"([^,;.!?]{3,230})[,;]", re.I)
MISSING_BASIS = "Берілген үзінділер сұралған қорытындыны және оған қойылған шарттарды растамайды."
INTERROGATIVE = re.compile(r"\b(?:кім\w*|қашан|қандай|қалай|қанша\w*|неше\w*|қай\w*|нені|не|"
                           r"ма|ме|ба|бе|па|пе|кто|где|како\w*|как|ли)\b", re.I)
GENERIC_CONDITIONS = {"болм", "жағд", "мүмк", "туын", "шарт", "белг", "көрс", "қолд"}


ALLOW = re.compile(r"\b(?:құқылы\b|құқығы\s+бар|рұқсат\s+етіледі|жол\s+беріледі|"
                   r"тыйым\s+салынбайды|\w+(?:уға|уге)\s+болады)", re.I)
PROHIBIT = re.compile(r"\b(?:құқығы\s+жоқ|тыйым\s+салынады|тыйым\s+салынған|"
                      r"рұқсат\s+етілмейді|жол\s+берілмейді|\w+(?:уға|уге)\s+болмайды)", re.I)


def explicitly_opposite(statement, provision):
    # Older Kazakh acts use Latin i inside Cyrillic words. Only the comparison
    # sees this normalized spelling; evidence offsets and displayed text stay exact.
    statement, provision = map(comparison_spelling, (statement, provision))
    first = (bool(ALLOW.search(statement)), bool(PROHIBIT.search(statement)))
    second = (bool(ALLOW.search(provision)), bool(PROHIBIT.search(provision)))
    return first in {(True, False), (False, True)} and second == first[::-1]


_LEGACY_I = re.compile(r"(?<=[а-яәіңғүұқөһ])i|i(?=[а-яәіңғүұқөһ])")
_FINITE_POLARITY = re.compile(r"^(.{3,}?)(майды|мейді|байды|бейді|пайды|пейді|ады|еді|йды|йді)$")


def comparison_spelling(text):
    return _LEGACY_I.sub("і", text.casefold())


def near_quoted_opposite(question, statement, evidence):
    """A near-verbatim proposition cannot overturn a cited permission or prohibition."""
    statement = comparison_spelling(statement)
    provision = comparison_spelling(evidence.quote)
    sentences = [s.strip() for s in re.split(r"[.!?;]+", provision) if s.strip()]
    # The same rule can be allowed for one actor and denied to another.
    # A verb cannot invalidate an exact sentence already present in the quote.
    if statement.strip(" «».!?") in sentences:
        return False

    def final_verb(clause):
        words = re.findall(r"[^\W\d_]+", clause)
        verb = _FINITE_POLARITY.fullmatch(words[-1]) if words else None
        if verb is None:
            return None
        return verb[1], len(verb[2]) > 3, words[:-1]

    def subject_words(clause):
        return set(terms(ALLOW.sub(" ", PROHIBIT.sub(" ", clause)))) - BOILERPLATE

    asserted = subject_words(statement)
    requested = set(terms(comparison_spelling(question)))
    opposite = explicitly_opposite(statement, provision)
    left = final_verb(statement)
    for sentence in sentences:
        if opposite and explicitly_opposite(statement, sentence):
            subject = subject_words(sentence)
            shared = asserted & subject
            if (len(shared) >= 2 and shared & requested and
                    len(shared) >= .75 * max(len(asserted), len(subject))):
                return True
        # Other finite verbs can be compared only on an otherwise identical
        # clause. Keep token order and particles to preserve actors and exceptions.
        right = final_verb(sentence)
        if (len(sentences) == 1 and left and right and left[0] == right[0]
                and left[1] != right[1] and left[2] == right[2]
                and len(left[2]) >= 2 and requested & set(terms(" ".join(left[2])))):
            return True
    return False


def facets(section):
    pieces = re.split(r"\s+(?:және|ал|сондай-ақ|и|а также)\s+|;\s*", section)
    return pieces if len(pieces) > 1 and all(INTERROGATIVE.search(p) for p in pieces) else [section]


def terms(text):
    words = re.findall(r"[^\W\d_]+", text.casefold())
    return [w[:4] for w in words if len(w) >= 3 and w not in STOP and not w.startswith(AUX)]


# Narrow default-rule exception: the actual sentence says that another provision
# can override this rule. This differs from recognizing arbitrary "if" language.
ALTERNATIVE = re.compile(r"\b(?:өзгеше|өзгедей|басқаша|өзге\s+(?:тәртіп|мерзім|талап|ереже)\w*|"
                         r"басқа\s+(?:тәртіп|мерзім|талап|ереже)\w*|иное|иной\s+порядок)\b", re.I)
OVERRIDE = re.compile(r"көзде(?:лме|ме)\w*|белгіле(?:нбе|ме)\w*|көрсет(?:ілме|пе)\w*|айқындалма\w*|болма(?:са|ған)\w*|"
                      r"не\s+(?:установлен\w*|предусмотрен\w*|определен\w*|оговорен\w*)", re.I)
AUTHORITY = re.compile(r"\b(?:заң\w*|кодекс\w*|шарт\w*|келісім\w*|ереже\w*|акт\w*|"
                       r"закон\w*|кодекс\w*|договор\w*|соглашен\w*|правил\w*)\b", re.I)
DEFAULT_IF = re.compile(r"\b(?:егер|если)\b|(?:маса|месе|баса|бесе|паса|песе)\b|"
                        r"(?:маған|меген|баған|беген|паған|пеген)\s+(?:жағдайда|кезде|болса)\b", re.I)
BOILERPLATE = {"тала", "етіл", "тиіс", "құқы", "кере", "бола", "қаже", "обяз", "може", "долж", "если"}
ABSOLUTE = re.compile(r"\b(?:әрқашан|сөзсіз|қандай\s+жағдайда\s+да|всегда|безусловно|в\s+любом\s+случае)\b", re.I)


def preserve_exception(text, section, evidence):
    """Restore only the same proposition in a sentence explicitly subject to an override."""
    if ALTERNATIVE.search(text) or (ALTERNATIVE.search(section) and OVERRIDE.search(section)):
        return text
    split = r"(?<=[.!?;])\s+"
    candidates = []
    for ev in evidence:
        for sentence in re.split(split, ev.quote):
            clauses = sentence.split(",")
            for i, clause in enumerate(clauses):
                if all(pattern.search(clause) for pattern in (ALTERNATIVE, AUTHORITY, OVERRIDE, DEFAULT_IF)):
                    main_rule = set(terms(" ".join(clauses[:i] + clauses[i + 1:])))
                    if main_rule:
                        candidates.append((sentence, main_rule))
                    break
    if not candidates:
        return text
    original = re.split(split, text)
    rendered = []
    for claim in original:
        stated = set(terms(ABSOLUTE.sub(" ", claim)))
        # Shared subject nouns cannot bridge a different action or recipient.
        matches = {s for s, rule in candidates
                   if len(stated) >= 3 and len(stated - BOILERPLATE) >= 2 and stated <= rule}
        rendered.append("«" + next(iter(matches)) + "»" if len(matches) == 1 else claim)
    return " ".join(rendered) if rendered != original else text


_ELECTION = re.compile(r"\b(?:қалауы|таңдауы)\s+бойынша\b", re.I)
_NEGATIVE_IF = re.compile(r"^([^,;.!?]{3,180}\w(?:маса|месе|баса|бесе|паса|песе)),\s*(.+)$", re.I)


def choice_as_prerequisite(section, statement, quote):
    """Within one elective rule, a denied first option cannot become a precondition for the second."""
    clause = _NEGATIVE_IF.match(comparison_spelling(statement.strip()))
    provision = comparison_spelling(quote)
    if not clause or not _ELECTION.search(provision) or "," in provision:
        return False
    options = re.split(r"\s+немесе\s+", provision)
    if len(options) != 2 or re.search(r"[;!?]|\.(?:\s+[^\W\d_])", re.sub(r"^\s*\d+\.\s*", "", provision)):
        return False
    premise, outcome = (set(terms(side)) - BOILERPLATE for side in clause.groups())
    asked = comparison_spelling(section)
    # A resident can introduce a real condition; this check concerns an added
    # condition in the answer, not a premise already supplied by the resident.
    if clause[1].split()[-1] in asked or clause[1].split()[-1] in provision:
        return False
    for a, b in (options, options[::-1]):
        first, second = set(terms(a)), set(terms(b))
        if len(premise & (first - second)) >= 2 and len(outcome & (second - first)) >= 2:
            return True
    return False


def focus(section):
    # First-person background sometimes precedes the actual request. The original
    # section is still sent verbatim to the model and used to assess its conditions.
    sentences = [s.strip() for s in re.split(r"[.!]\s+", section) if s.strip()]
    return sentences[-1] if sentences else section


def repair_sections(items, sections, units):
    """Resolve an isolated duplicate section only with distinct local evidence on both sides."""
    if len(sections) < 2:
        return {}
    count = Counter(item.get("section") for item in items if isinstance(item, dict) and type(item.get("section")) is int)
    vacant = [i for i in range(1, len(sections) + 1) if i not in count]
    if not vacant or all(n < 2 for n in count.values()):
        return {}
    topics = [set(terms(focus(s))) for s in sections]
    anchors = [t - set().union(*[u for j, u in enumerate(topics) if i != j]) for i, t in enumerate(topics)]
    scores, labels = {}, {}
    for i, item in enumerate(items):
        if not isinstance(item, dict) or item.get("status") != "supported":
            continue
        refs = item.get("refs")
        if not isinstance(refs, list) or len(refs) != 1 or not isinstance(refs[0], str) or refs[0] not in units:
            continue
        if not isinstance(item.get("text"), str) or not isinstance(item.get("part"), str):
            continue
        agreement = set(terms(item["text"])) & set(terms(units[refs[0]].quote))
        scores[i] = [len(agreement & anchor) for anchor in anchors]
        labels[i] = set(terms(item["part"]))
    proposals = {}
    for i, overlap in scores.items():
        old = items[i].get("section")
        if type(old) is not int or not 1 <= old <= len(sections) or count[old] < 2:
            continue
        target = max(range(len(sections)), key=overlap.__getitem__)
        if target + 1 not in vacant or not labels[i] & anchors[target]:
            continue
        runner_up = max(value for j, value in enumerate(overlap) if j != target)
        if overlap[target] < 2 or overlap[target] < runner_up + 2:
            continue
        # Leave a distinct, independently grounded claim in the originally declared section.
        if any(j != i and items[j].get("section") == old and other[old - 1] >= 2
               and other[old - 1] > max(v for k, v in enumerate(other) if k != old - 1)
               for j, other in scores.items()):
            proposals[i] = target + 1
    proposed = Counter(proposals.values())
    return {i: target for i, target in proposals.items() if proposed[target] == 1}


@dataclass(frozen=True)
class Match:
    key: str
    evidence: Evidence
    score: float
    matches: int
    pairs: int
    rare: bool


class EvidenceAlignment:
    def __init__(self, sources):
        self.units = {key: ev for src in sources for key, ev in src.units}
        self.words = {key: terms(ev.quote) for key, ev in self.units.items()}
        counts = Counter(t for tokens in self.words.values() for t in set(tokens))
        n = len(self.units)
        self.weights = {t: 1 + math.log((n + 1) / (count + 1)) for t, count in counts.items()}
        self.rare = {t for t, c in counts.items() if c <= max(1, n // 3)}

    def rank(self, section):
        target = terms(focus(section))
        if not target:
            return []
        desired = set(target)
        q_pairs = set(zip(target, target[1:]))
        ranked = []
        for key, ev in self.units.items():
            words = self.words[key]
            shared = desired.intersection(words)
            if not shared:
                continue
            pairs = q_pairs.intersection(zip(words, words[1:]))
            score = sum(self.weights[t] for t in sorted(shared)) + 2 * len(pairs)
            ranked.append(Match(key, ev, score, len(shared), len(pairs), bool(shared & self.rare)))
        return sorted(ranked, key=lambda x: -x.score)

    def hints(self, sections):
        results = []
        for i, section in enumerate(sections, 1):
            parts = facets(section)
            keys = []
            for part in parts:
                ranked = self.rank(part)
                if ASK.search(part.casefold()):
                    ranked = [m for m in ranked if not missing_quantity(part, part, "", [m.evidence])]
                keys.extend(m.key for m in ranked[:2 if len(parts) == 1 else 1])
            results.append({"section": i, "inspect_first": list(dict.fromkeys(keys))})
        return results

    def check(self, section, text, state, evidence, *, model_part=""):
        if not evidence or state == "conflict":
            return text, state, evidence
        if (state == "supported" and len(evidence) == 1 and
                (near_quoted_opposite(section, text, evidence[0])
                 or choice_as_prerequisite(section, text, evidence[0].quote))):
            return "«" + evidence[0].quote + "»", state, evidence
        qualified = preserve_exception(text, section, evidence)
        if qualified != text:
            return qualified, state, evidence
        if ASK.search(section.casefold()):
            return text, state, evidence
        parts = facets(section)
        if len(parts) > 1:
            # Never substitute a single sentence for a multi-issue conclusion.
            # A separated claim may use one facet only when its label localizes it.
            label = set(terms(model_part))
            coverage = sorted(((len(label & set(terms(p))), p) for p in parts), reverse=True)
            if coverage[0][0] < 2 or coverage[0][0] <= coverage[1][0]:
                return text, state, evidence
            section = coverage[0][1]
        ranked = self.rank(section)
        best = ranked[0] if ranked else None
        cited = set(evidence)
        next_score = ranked[1].score if len(ranked) > 1 else 0
        strong = (best is not None and best.matches >= 2 and best.rare and (best.pairs > 0 or best.matches >= 3)
                  and best.score >= next_score + 1.5 and OPERATIVE.search(best.evidence.quote))
        cited_score = max((m.score for m in ranked if m.evidence in cited), default=0)
        cited_terms = {t for ev in evidence for t in terms(ev.quote)}
        best_terms = set(self.words[best.key]) if best else set()
        target_terms = set(terms(focus(section)))
        # A match on the subject alone cannot justify replacing another adequate
        # authority. The stated consequence must use distinctive concepts from
        # the alternative, and the cited unit must not cover a unique query detail.
        consequence = CONDITION.sub(" ", text)
        stated = set(terms(consequence))
        transferred = (stated & best_terms) - cited_terms
        cited_only = (target_terms & cited_terms & self.rare) - best_terms
        original_support = len(stated & cited_terms) / max(1, len(stated))
        alternative_support = len(stated & best_terms) / max(1, len(stated))
        wrong_unit = (strong and len(evidence) == 1 and best.evidence not in cited
                      and best.score - cited_score >= 2 and not cited_only
                      and len(transferred) >= 2 and bool(transferred & target_terms)
                      and alternative_support >= original_support + 0.15)
        qualifiers = CONDITION.findall(text)
        source_terms = set(terms(section)) | cited_terms
        other_terms = {t for key, ev in self.units.items() if ev not in cited for t in self.words[key]}
        borrowed_condition = False
        for condition in qualifiers:
            words = set(terms(condition)) - source_terms - GENERIC_CONDITIONS
            if len(words) >= 2 and (words & other_terms or len(words) >= 3):
                borrowed_condition = True
                break
        if (len(evidence) == 1 and strong and best.evidence in cited
                and original_support >= 0.5 and explicitly_opposite(consequence, evidence[0].quote)):
            return "«" + evidence[0].quote + "»", "supported", evidence
        if not wrong_unit and not borrowed_condition:
            return text, state, evidence
        if wrong_unit or (strong and best.evidence in cited):
            # Publish a directly auditable norm. Do not merely attach a better
            # citation to a paraphrase that may still contain the invented condition.
            return "«" + best.evidence.quote + "»", "supported", [best.evidence]
        if borrowed_condition and len(evidence) == 1 and original_support >= 0.6 and cited_score >= 2:
            return "«" + evidence[0].quote + "»", "supported", evidence
        return MISSING_BASIS, "missing", []
