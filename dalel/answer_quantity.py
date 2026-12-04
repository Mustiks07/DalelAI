"""Narrow evidence check for explicit requests for a quantity in Kazakh."""

import re

ASK = re.compile(
    r"\b(?:қанша(?!лықты)\w*|неше\w*|сколько|how much|how many)\b"
    r"|\b(?:мөлшер\w*|көлем\w*|ше[кг]\w*|сомасы|мерзім\w*|ставка\w*|шамасы)\s+(?:қандай|неше|қанша)"
    r"|\b(?:ең\s+(?:төменгі|жоғарғы)\s+(?:мөлшер|шек|сома|ставка)\w*)\s+(?:ата|көрсет|айт)\w*"
    r"|\bқандай\s+(?:мөлшер\w*|көлем\w*|мерзім\w*|көлемде|пайыз\w*)"
    r"|\b(?:каков\w*|какой|какая)\s+(?:размер|сумма|минимум|максимум|срок|ставка)"
)
OTHER_ASK = re.compile(r"\b(?:кім\w*|қайда|кімге|кто|куда|who|where)\b")
REFERENCE = re.compile(
    r"\b(?:\d+(?:[-–.]\d+)*\)?\s*(?:,|және|немесе|и|–)\s*)*\d+(?:[-–.]\d+)*\)?"
    r"\s*[-‐‑–]?\s*(?:баб\w*|бап\w*|тарма[қғ]\w*|тармақша\w*|бөлі[гмк]\w*|тарау\w*)"
    r"|\b(?:стать[яеию]\w*|пункт\w*|подпункт\w*|част[ьи]\w*|article|section)\s+[\d.]+(?:[-–]\d+)?"
    r"|№\s*[\w/-]+|(?m:^\s*\d+(?:\.\d+)*[.)]\s+)"
)
ACT_DATE = re.compile(r"\b(?:18|19|20)\d{2}\s+жылғы(?:\s+\d{1,2}[\s-]+[а-яәғқңөұүһі]+)?"
                      r"(?=[^.;!\n]{0,70}(?:заң|кодекс|қаулы|бұйрық|№))")
ORDINAL_REF = re.compile(
    r"\b(?:бірінші|екінші|үшінші|төртінші|бесінші|алтыншы|жетінші|сегізінші|тоғызыншы|оныншы)"
    r"\s+(?:баб\w*|бап\w*|тарма[қғ]\w*|бөлі[гмк]\w*)"
)
# A bare citation or rank is never a quantity. Cardinal and fractional forms
# can express the entire legally relevant amount without any Arabic digits.
CARDINAL = re.compile(
    r"\d|\b(?:екі|үш|төрт|бес|алты|жеті|сегіз|тоғыз|он|жиырма|отыз|қырық|елу|алпыс|"
    r"жетпіс|сексен|тоқсан|жүз|мың|миллион|миллиард|нөл|жарты\w*|жарым\w*|ширек\w*|"
    r"полтора|половин\w*|четверть|два|две|три|четыре|пять|десять|zero|half|twice)\b"
    r"|\bбір\s+(?:есе\w*|күн\w*|жыл\w*|ай\b|апта\w*|сағат\w*|пайыз\w*|теңг\w*|айлық\w*|адам\w*|рет\b|бірлік\w*)"
    r"|\bбір\s+(?:тәулік|тоқсан|дана)\w*|\bбірден\s+(?:аспай\w*|артық|кем)\b"
    r"|\b(?:біреу|екеу|үшеу|төртеу|бесеу|алтау|жетеу)\b"
    r"|\b(?:екі|үш|төрт|бес|алты|жеті|сегіз|тоғыз|он|жиырма|отыз|қырық|елу|жүз|мың)"
    r"(?:ден|дан|тан|тен|ға|ге|қа|ке|ға|на|не|пен|бен|мен|ды|ді|ты|ті)\b"
    r"|\b(?:екі|үш|төрт|бес|он|жүз)(?:нан|нен|дан|ден|тан|тен)\s+бір(?:і|ін|іне)?\b"
)
FORMULA = re.compile(
    r"пропорционал\w*|барабар\w*|көбейтінді\w*|көбейту|көбейтіл\w*|"
    r"бөлінді\w*|бөлу\s+арқылы|айырма(?:сы|сын|сына)\w*|қосынды\w*|"
    r"тең\s+(?:бөлік|үлес)\w*|теңдей\s+бөл\w*|орташа\s+(?:айлық\s+|күндік\s+)?"
    r"(?:жалақы|табыс|мөлшерлеме|еңбекақы)\w*|"
    r"(?:шығын\w*|құн\w*|сомасы\w*|залал\w*|жалақы\w*)\s+(?:толық|шегінде|мөлшерінде|көлемінде|тең)\b|"
    r"толық\s+(?:көлемде|мөлшерде|құны\w*|өтел\w*)|"
    r"(?:нақты|іс\s+жүзінде)\s+(?:жұмсалған\s+|келтірілген\s+)?(?:шығын|залал|құн)\w*|"
    r"(?:мөлшерлеме|құн|құны|борыш|табыс|табысы|ставка|тариф|шығыс|шығын)\w*"
    r"(?:\s+\w+){0,2}\s+(?:тең\b|аспай\w*|кем\s+емес|шегінде|мөлшерінде)|"
    r"разниц[аеуы]\s+между|произведени\w*|средн\w*\s+заработ\w*|фактически\w*\s+расход\w*|"
    r"[=×÷]|(?:\b\w+\s+[*/]\s+\w+\b)"
)
EXCEPTION = re.compile(
    r"(?:алынбайды|төленбейді|босатыл\w*|тегін|ақысыз|белгіленбеген|белгіленбейді|"
    r"шектелмейді|шектеу\s+жоқ|көзделмеген|қолданылмайды|есептелмейді|"
    r"не\s+(?:взимается|установлен\w*|ограничен\w*|выплачивается)|освобожда\w*|бесплатно)"
)
AGREEMENT = re.compile(r"(?:тарап\w*.{0,35}келіс\w*|өзара\s+келіс\w*|соглашени\w*\s+сторон)")
NO_FEE = re.compile(r"алынбайды|төленбейді|босатыл\w*|тегін|ақысыз|не\s+взимается|бесплатно")
ZERO = re.compile(r"\b(?:0(?:[.,]0+)?|нөл)\b")
DELEGATION = re.compile(r"(?:шарт|келісімшарт|договор)\w*.{0,35}(?:белгіле\w*|айқындал\w*|определя\w*)")


MONEY = re.compile(r"ақш|төлем|айыппұл|жәрдемақы|ақы\b|еңбекақы|сома|ставка|выплат|сумм|штраф")
TIME_ASK = re.compile(r"(?:қанша|неше|сколько)\s+(?:жұмыс\s+|күнтізбелік\s+)?(?:күн|ай\b|апта|сағат|жыл|дн)"
                      r"|мерзімі\s+қандай|срок")
ANCILLARY_DEADLINE = re.compile(
    r"\b(?:\d+|бір|екі|үш|төрт|бес|алты|жеті|сегіз|тоғыз|он|жиырма|отыз)"
    r"(?:\s+жұмыс|\s+күнтізбелік)?\s+(?:күн|сағат|апта|ай|жыл)(?:і|ы|нің|ның)?"
    r"\s+(?:ішінде|өткен(?:нен)?\s+соң)|\bв\s+течение\s+\d+\s+(?:дней|часов)"
)


def missing_quantity(section, part, text, evidence):
    """Return a resident-facing reason when cited material supplies no quantitative rule.

    These checks establish presence of a quantitative basis, not full semantic
    entailment or arithmetic equivalence. Use original sections, not just the
    model's wording, and inspect only the evidence attached to this claim.
    """
    original = section.casefold()
    if not ASK.search(original):
        return None
    if OTHER_ASK.search(original) and OTHER_ASK.search(part.casefold()) and not ASK.search(part.casefold()):
        return None
    quotes = "\n".join(e.quote.casefold() for e in evidence)
    body = ORDINAL_REF.sub(" ", REFERENCE.sub(" ", ACT_DATE.sub(" ", quotes)))
    answer = text.casefold()
    time_question = TIME_ASK.search(original)
    if MONEY.search(original) and not time_question:
        body = ANCILLARY_DEADLINE.sub(" ", body)
    if CARDINAL.search(body) or FORMULA.search(body):
        return None
    asserted = REFERENCE.sub(" ", answer)
    if NO_FEE.search(body) and ZERO.search(asserted) and not CARDINAL.search(ZERO.sub(" ", asserted)):
        return None
    if not CARDINAL.search(asserted) and any(rule.search(body) and rule.search(answer)
                                             for rule in (EXCEPTION, AGREEMENT, DELEGATION)):
        return None
    if time_question:
        return "Берілген үзіндіде сұралған мерзім немесе оны есептеу ережесі көрсетілмеген."
    return "Берілген үзіндіде сұралған мөлшер немесе оны есептеу ережесі көрсетілмеген."


# A request for the resident's own concrete sum cannot be answered by a rate or formula alone.
CONCRETE_SUM = re.compile(r"теңге\w*|\bтг\b|₸|\bсома(?:сы|м|мыз)?\b|нақты\s+(?:сома|қанша)|тенге|сумм\w*", re.I)


def _quantity_body(section, quote):
    body = ORDINAL_REF.sub(" ", REFERENCE.sub(" ", ACT_DATE.sub(" ", quote.casefold())))
    if MONEY.search(section.casefold()) and not TIME_ASK.search(section.casefold()):
        body = ANCILLARY_DEADLINE.sub(" ", body)
    return body


def omitted_quantity(section, text, evidence):
    """Return the cited unit whose quantity answers the question when the conclusion omits it.

    The asked quantity, or its formula, is in the cited text but not in the stated conclusion
    (for example: "depends on the rate" while the quote sets "not less than one and a half
    times the rate"). The caller then publishes that unit verbatim. A request for the
    resident's concrete sum is left alone: a rate does not give it.
    """
    original = section.casefold()
    if not ASK.search(original) or CONCRETE_SUM.search(original):
        return None
    stated = REFERENCE.sub(" ", text.casefold())
    if CARDINAL.search(stated) or FORMULA.search(stated):
        return None
    for unit in evidence:
        body = _quantity_body(section, unit.quote)
        if CARDINAL.search(body) or FORMULA.search(body):
            return unit
    return None


# An unspecified personal rate changes the amount in tenge, not the statutory multiplier.
_RATE_DEPENDENCE = re.compile(r"мөлшерлеме\w*\s+байланысты,?\s+(?:бірақ|алайда)\b")
_NUMBER_WORD = (r"(?:бір|екі|үш|төрт|бес|алты|жеті|сегіз|тоғыз|он|жиырма|отыз|қырық|елу|алпыс|"
                r"жетпіс|сексен|тоқсан|жүз|мың|миллион|жарым)")
_MIN_FACTOR = re.compile(rf"\b(\d+(?:[.,]\d+)?|{_NUMBER_WORD}(?:\s+{_NUMBER_WORD})*)\s+еседен\s+төмен\s+болма\w*")


def confirmed_minimum_rate(section, text, evidence):
    """Keep an explicitly stated minimum when the model qualified only the base rate."""
    question = section.casefold()
    if (len(evidence) != 1 or not ASK.search(question) or CONCRETE_SUM.search(question)
            or "ең төменгі" not in question or not _RATE_DEPENDENCE.search(text.casefold())):
        return None
    stated = _MIN_FACTOR.search(text.casefold())
    sourced = _MIN_FACTOR.search(evidence[0].quote.casefold())
    if stated and sourced and stated[1] == sourced[1]:
        return evidence[0]
    return None
