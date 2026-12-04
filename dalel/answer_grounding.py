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


def terms(text):
    words = re.findall(r"[^\W\d_]+", text.casefold())
    return [w[:4] for w in words if len(w) >= 3 and w not in STOP and not w.startswith(AUX)]


def focus(section):
    # First-person background sometimes precedes the actual request. The original
    # section is still sent verbatim to the model and used to assess its conditions.
    sentences = [s.strip() for s in re.split(r"[.!]\s+", section) if s.strip()]
    return sentences[-1] if sentences else section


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
            ranked = self.rank(section)
            if ASK.search(section.casefold()):
                ranked = [m for m in ranked if not missing_quantity(section, section, "", [m.evidence])]
            results.append({"section": i, "inspect_first": [m.key for m in ranked[:2]]})
        return results

    def check(self, section, text, state, evidence):
        if not evidence or state == "conflict" or ASK.search(section.casefold()):
            return text, state, evidence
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
        transferred = (set(terms(consequence)) & best_terms) - cited_terms
        cited_only = (target_terms & cited_terms & self.rare) - best_terms
        wrong_unit = (strong and len(evidence) == 1 and best.evidence not in cited
                      and best.score - cited_score >= 2 and not cited_only
                      and len(transferred) >= 2 and transferred & target_terms)
        qualifiers = CONDITION.findall(text)
        source_terms = set(terms(section)) | cited_terms
        other_terms = {t for key, ev in self.units.items() if ev not in cited for t in self.words[key]}
        borrowed_condition = False
        for condition in qualifiers:
            words = set(terms(condition)) - source_terms
            if len(words) >= 2 and (words & other_terms or len(words) >= 3):
                borrowed_condition = True
                break
        if not wrong_unit and not borrowed_condition:
            return text, state, evidence
        if strong:
            # Publish a directly auditable norm. Do not merely attach a better
            # citation to a paraphrase that may still contain the invented condition.
            return "«" + best.evidence.quote + "»", "supported", [best.evidence]
        if borrowed_condition:
            return MISSING_BASIS, "missing", []
        return text, state, evidence
