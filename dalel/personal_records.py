"""Recognize a request to look up a resident's actual record in a corpus of statutes."""
import re

from .contracts import Claim
from .answer_grounding import facets

PERSONAL_RECORD_MISSING = ("Бұл жеке жазбаның нақты нөмірі заңдар корпусында жоқ. "
                           "Оны тиісті құжаттан немесе растау хабарламасынан тексеріңіз.")

_ID_WORD = r"(?:н[өо]м[іи]р\w*|номер\w*|код(?!екс)\w*|идентификатор\w*|number|reference|identifier)"
_RECORD = re.compile(r"\b(?:\w*билет\w*|брон\w*|өтініш\w*|өтінім\w*|полис\w*|шарт\w*|келісімшарт\w*|"
                     r"тапсырыс\w*|заяв\w*|заказ\w*|договор\w*|booking|ticket|order|policy|application|contract)\b")
_OWNER = re.compile(r"\b(?:менің|біздің|оның|олардың|мой|моя|моё|мое|моего|моей|мои|мою|наш\w*|у меня|у нас|"
                    r"его|её|их|my|our|her|his|their)\b|"
                    r"\b\w*(?:н[өо]м[іи]р|код|билет|шарт|полис|өтініш|өтінім|брон|тапсырыс)(?:ым|ім|м|іміз|ымыз)\w*\b")
_SPECIFIC_RECORD = re.compile(r"\b(?:[а-яәіңғүұқөһ]{2,}(?:ның|нің|дың|дің|тың|тің)\s+(?:жеке\s+)?|жеке\s+)"
                              r"(?:брон\w*|\w*билет\w*|өтіні[шс]\w*|өтінім\w*|полис\w*|тапсырыс\w*|"
                              r"(?:еңбек\s+)?шарт\w*|келісімшарт\w*)\b")
_LOOKUP = re.compile(
    rf"\b{_ID_WORD}\s+(?:(?:нақты|дәл)\s+)?(?:қандай|қанша|неше|атаңыз|айтып бер\w*|көрсет\w*|жазыңыз)\b|"
    rf"\b(?:какой|каков|назов\w*|скаж\w*|сообщ\w*|подскаж\w*|what(?:'s| is)|tell me|give me)"
    rf"(?:\s+[\w-]+){{0,5}}\s+{_ID_WORD}\b", re.I)
_PROCEDURE = re.compile(r"\b(?:қайдан|қайда|қалай|міндет\w*|қажет|керек|тиіс|тәртіп\w*|бап\w*|"
                        r"формат\w*|үлгі\w*|құрылым\w*|образец|структур\w*|format|pattern|example|"
                        r"где|куда|зачем|долж\w*|обязан\w*|поряд\w*|стать[яиюе]\w*|"
                        r"найти|узнать|указыва\w*|подать|обжал\w*|how|where|should|must|article)\b")


def asks_for_record_id(section):
    # Earlier facts in the same question can contain identifiers supplied by the resident.
    request = re.split(r"[.!;\n]+", section.casefold().strip(" .!;\n"))[-1].strip()
    return bool(_RECORD.search(request) and (_OWNER.search(request) or _SPECIFIC_RECORD.search(request))
                and _LOOKUP.search(request)
                and not _PROCEDURE.search(request))


def record_sections(sections):
    result = []
    for section in sections:
        parts = facets(section)
        if len(parts) > 1 and any(asks_for_record_id(p) for p in parts):
            result.extend(p.strip() for p in parts)
        else:
            result.append(section)
    return result


def with_record_gaps(claims, sections):
    private = {number for number, text in enumerate(sections, 1) if asks_for_record_id(text)}
    if not private:
        return claims
    result = [c for c in claims if c.section not in private]
    for number in sorted(private):
        result.append(Claim(sections[number - 1], PERSONAL_RECORD_MISSING, "missing", [], section=number))
    return sorted(result, key=lambda claim: claim.section)
