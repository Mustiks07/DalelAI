"""Recognize a narrow mismatch between one's own object and an explicitly dependent holder."""
import re

from .search_storage import words


_OWNED = re.compile(r"^(.{2,}?)(?:ымыз|іміз|мыз|міз|ым|ім|м)(?:ды|ді|ты|ті|да|де|ға|ге|нан|нен|ның|нің|мен)?$")
_GENITIVE = re.compile(r".+(?:ның|нің|дың|дің|тың|тің)$")
_THIRD = re.compile(r"^(.{2,}?)(?:сы|сі|ы|і)(?:н|на|не|нан|нен|мен|ның|нің|да|де)?$")
_LIMITED = re.compile(r"кәмелетке\s+толмаған|ас[ыі]рауындағы|қамқорлығындағы|қарауындағы|қорғаншылығындағы")
_NUMERAL = r"(?:бір|екі|үш|төрт|бес|алты|жеті|сегіз|тоғыз|он|жиырма|отыз|қырық|елу|алпыс|жетпіс|сексен|тоқсан|\d{1,3})"
_SCOPE_DISCLOSED = re.compile(r"кәмелетке\s+толма|жасөспірім|жастам(?:ын|ыз)|қамқорлықтағы|"
                              r"асырауындам|балам\w*|баламыз\w*|ұлым\w*|қызым\w*|немерем\w*|"
                              r"қамқорлығымдағы|оның\s+атынан|заңды\s+өкілімін|"
                              + _NUMERAL + r"(?:да|де|та|те)м(?:ін|ын)\b")
MISSING_RECIPIENT = ("Берілген үзіндідегі құқық арнайы санаттағы адамға қатысты. "
                     "Бұл ереженің сұрақта айтылған адамға қолданылуы расталмаған.")


def personal_objects(section, original_question):
    # A parent acting for a dependent, a third-person query and a resident describing their
    # own protected status must still be able to use a provision naming that class.
    if _SCOPE_DISCLOSED.search(original_question.casefold()):
        return set()
    tokens = words(section)
    owned = {m[1] for t in tokens if (m := _OWNED.fullmatch(t))}
    for noun, reflexive, name in zip(tokens, tokens[1:], tokens[2:]):
        if reflexive == "өз" and name in {"атымда", "атыма", "атымызда", "атымызға"}:
            owned.add(noun)
    return owned


def _same_object(owned, cited):
    if owned == cited:
        return True
    # Possessive endings can absorb the final vowel of a stem.
    return len(owned) >= 3 and (owned in {cited + 'ы', cited + 'і'} or cited in {owned + 'ы', owned + 'і'})


def dependent_holder(own, excerpt):
    if not own or not _LIMITED.search(excerpt.casefold()):
        return False
    scoped = False
    for clause in re.split(r"[.!?;,\n]", excerpt.casefold()):
        tokens = words(clause)
        for i, holder in enumerate(tokens[:-1]):
            if not _GENITIVE.fullmatch(holder):
                continue
            form = _THIRD.fullmatch(tokens[i + 1])
            if not form or not any(_same_object(item, form[1]) for item in own):
                continue
            if not _LIMITED.search(" ".join(tokens[max(0, i - 4):i])):
                return False
            scoped = True
    return scoped
