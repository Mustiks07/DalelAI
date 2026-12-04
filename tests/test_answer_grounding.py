"""Independent proposition/condition checks for the shared B/C postprocessor."""

import unittest

from dalel.answer import MISSING, _parse_claims
from dalel.answer_grounding import EvidenceAlignment
from test_answer_quantity import source


def response(section, text, refs, status="supported"):
    return {"section": section, "part": "Сұрақ", "text": text, "refs": refs, "status": status}


class GroundingTests(unittest.TestCase):
    def test_distinct_consequence_selects_exact_complete_rule_instead_of_relabelling_the_model_text(self):
        correct = source("A", "Жоғалған картаны қайта шығару үшін иесі өтініш береді, оған телнұсқа беріледі.")
        price = source("B", "Жаңа картаның төлемі сегіз жүз теңге болады.")
        dorm = source("C", "Жатақхана ақысы шәкіртақы алатын студенттерге төмендетіледі.")
        question = "Жоғалған картаны қайта шығара аламын ба?"
        hallucination = "Егер сіз шәкіртақы алатын студент болсаңыз, жоғалған картаны қайта шығара аласыз."
        out = _parse_claims({"claims": [response(1, hallucination, ["B"], "conditional")]},
                            [question], [correct, price, dorm])[0]
        self.assertEqual(out.evidence, [correct.units[0][1]])
        self.assertEqual(out.text, "«" + correct.units[0][1].quote + "»")
        self.assertNotIn("шәкіртақы", out.text)

    def test_borrowed_condition_with_correct_citation_is_still_removed(self):
        norm = source("A", "Ақаулы тауарды ауыстыру туралы өтініш тіркеледі, сатып алушыға басқа тауар беріледі.")
        unrelated = source("B", "Нотариат куәландырған жазбаша келісім мұра рәсімдеу кезінде талап етіледі.")
        q = "Ақаулы тауарды ауыстыру мүмкін бе?"
        claim = "Егер нотариат куәландырған жазбаша келісім болса, ақаулы тауарды ауыстыруға болады."
        ans = _parse_claims({"claims": [response(1, claim, ["A"], "conditional")]}, [q], [norm, unrelated])[0]
        self.assertEqual(ans.evidence[0].doc_id, "A")
        self.assertNotIn("Нотариат", ans.text)
        self.assertIn(norm.units[0][1].quote, ans.text)

    def test_out_of_context_condition_without_decisive_alternative_opens_that_part_only(self):
        a = source("A", "Өтініш қабылданады.")
        b = source("B", "Уақытша тіркелген шетелдік азаматтар тізімге енгізіледі.")
        rows = [response(1, "Егер уақытша тіркелген шетелдік азамат болсаңыз, шағым бере аласыз.", ["A"], "conditional"),
                response(2, "Өтініш қабылданады.", ["A"])]
        out = _parse_claims({"claims": rows}, ["Шағымдануға бола ма?", "Өтініш қабылдана ма?"], [a, b])
        self.assertEqual([(c.section, c.status) for c in out], [(1, "missing"), (2, "supported")])
        self.assertEqual(out[0].evidence, [])
        self.assertEqual(out[1].text, rows[1]["text"])

    def test_topic_overlap_does_not_replace_a_supported_place_or_synonymous_answer(self):
        topic = source("A", "Электрондық өтінішті жіберу уақыты ақпараттық журналға тіркеледі.")
        destination = source("B", "Құжат ауылдық әкімдікке жолданады.")
        question = "Электрондық өтінішті қайда жіберемін?"
        model_text = "Құжатты ауылдық әкімдікке жолдайсыз."
        captured = _parse_claims({"claims": [response(1, model_text, ["B"])]}, [question], [topic, destination])[0]
        self.assertEqual((captured.text, captured.evidence), (model_text, [destination.units[0][1]]))

    def test_topic_with_a_better_question_match_cannot_displace_a_better_supported_consequence(self):
        topic = source("A", "Жеке шоттан қаражат аудару туралы мәлімет орталық тізілімге енгізіледі.")
        basis = source("B", "Өтініш иесі банкке расталған құжат пен жеке кілтті ұсынады.")
        q = "Жеке шоттан қаражат аудару үшін не істеу керек?"
        text = "Өтініш иесі банкке расталған құжат пен жеке кілтті ұсынады; содан кейін шоттан қаражат аударылады."
        found = _parse_claims({"claims": [response(1, text, ["B"])]}, [q], [topic, basis])[0]
        self.assertEqual((found.text, found.evidence), (text, [basis.units[0][1]]))

    def test_one_clause_does_not_replace_a_combined_answer_on_two_independent_issues(self):
        a = source("A", "Ашық байқауға тіркелу туралы өтінішті орталық инспекция қарайды.")
        b = source("B", "Құжат бөлімге беріледі, нәтижесі порталда көрсетіледі.")
        q = "Ашық байқауға тіркелу туралы өтінішті кім қабылдайды және нәтижені қайда көремін?"
        text = "Ашық байқауға тіркелу туралы құжат бөлімге беріледі, нәтижені порталда көресіз."
        row = response(1, text, ["B"])
        row["part"] = q
        out = _parse_claims({"claims": [row]}, [q], [a, b])[0]
        self.assertEqual((out.text, out.evidence), (text, [b.units[0][1]]))

    def test_clear_reversal_of_permission_returns_the_norm_and_retains_its_negative(self):
        a = source("A", "Ашық байқауға құжатсыз қатысуға тыйым салынады.")
        b = source("B", "Тұрақты тіркеу талап етіледі.")
        q = "Ашық байқауға құжатсыз қатысуға бола ма?"
        wrong = "Ашық байқауға құжатсыз қатысуға болады."
        out = _parse_claims({"claims": [response(1, wrong, ["A"])]}, [q], [a, b])[0]
        self.assertEqual(out.text, "«" + a.units[0][1].quote + "»")
        self.assertEqual(out.evidence, [a.units[0][1]])

    def test_exceptions_supplied_by_the_resident_or_cited_clause_survive(self):
        a = source("A", "Құжат тіркелген болса, өтініш иесіне хабарлама жіберіледі.")
        b = source("B", "Хабарламаға қол қойылады.")
        q = "Менің құжатым тіркелген. Хабарлама маған жіберіле ме?"
        text = "Егер құжатыңыз тіркелген болса, сізге хабарлама жіберіледі."
        actual = _parse_claims({"claims": [response(1, text, ["A"], "conditional")]}, [q], [a, b])[0]
        self.assertEqual((actual.text, actual.status), (text, "conditional"))

    def test_multi_source_conclusion_conflict_and_missing_are_not_repaired_by_topic_alone(self):
        a = source("A", "Электрондық өтінішті жіберу үшін өтініш иесі нысанды толтырады.")
        b = source("B", "Жазбаша шарт бойынша басқа мекенжай белгіленеді.")
        c = source("C", "Құжат орталық бөлімшеге беріледі.")
        q = "Электрондық өтінішті қайда жіберемін?"
        for state, keys in [("supported", ["B", "C"]), ("conflict", ["B", "C"]), ("missing", [])]:
            with self.subTest(state=state):
                row = response(1, "Екі мәтінді бірге салыстыру қажет.", keys, state)
                result = _parse_claims({"claims": [row]}, [q], [a, b, c])[0]
                self.assertEqual(result.text, MISSING if state == "missing" else row["text"])
                self.assertEqual(result.status, state)

    def test_model_declaring_gap_cannot_publish_an_invented_law_even_with_valid_cross_reference(self):
        a = source("A", "Алым төлеу туралы ереже осы Кодекстің 40-бабында белгіленеді.")
        q = "Алымның мөлшері қанша?"
        for refs in ([], ["A"]):
            row = response(1, "Құрылыс заңының жетінші бабына сәйкес алым белгісіз.", refs, "missing")
            result = _parse_claims({"claims": [row]}, [q], [a])[0]
            self.assertEqual((result.status, result.evidence, result.section), ("missing", [], 1))
            self.assertIn("мөлшер", result.text)
            self.assertNotIn("Құрылыс", result.text)

    def test_exact_default_rule_retains_its_exception_in_two_languages(self):
        examples = [
            ("Көлік кепілдігі қалай расталады?", "Сатушы кепілдік талонын береді.",
             "Егер шартта өзгеше көзделмесе, сатушы кепілдік талонын береді."),
            ("Кім өтінішті қарайды?", "Өтінішті аудандық хатшы қарайды.",
             "Өтінішті аудандық хатшы қарайды, заңда басқаша белгіленбесе."),
            ("Кому переводят выплату?", "Выплату всегда переводят заявителю.",
             "Выплату переводят заявителю, если иное не предусмотрено договором."),
        ]
        for q, plain, rule in examples:
            with self.subTest(q=q):
                ground = source("X", rule)
                out = _parse_claims({"claims": [response(1, plain, ["X"])]}, [q], [ground])[0]
                self.assertEqual(out.text, "«" + rule + "»")
                self.assertEqual(out.evidence, [ground.units[0][1]])

    def test_restoring_one_exception_preserves_the_other_sentence_and_all_original_evidence(self):
        first = source("X", "Заңда өзгеше көзделмесе, өтінішті аудандық хатшы қарайды.")
        second = source("Y", "Шағым аймақтық комиссияға беріледі.")
        answer = "Өтінішті аудандық хатшы қарайды. Шағым аймақтық комиссияға беріледі."
        out = _parse_claims({"claims": [response(1, answer, ["X", "Y"])]}, ["Кім қарайды?"], [first, second])[0]
        self.assertEqual(out.text, "«" + first.units[0][1].quote + "» Шағым аймақтық комиссияға беріледі.")
        self.assertEqual(out.evidence, [first.units[0][1], second.units[0][1]])

    def test_existing_qualifier_unrelated_sentence_non_exception_and_conflict_are_preserved(self):
        quoted = source("X", "Егер шартта өзгеше көзделмесе, сатушы кепілдік талонын береді.")
        ordinary = source("Y", "Сатушы кепілдік талонын береді, егер тауар тіркелген болса.")
        qualified = "Сатушы кепілдік талонын береді, бірақ шартта өзге тәртіп болуы мүмкін."
        cases = [
            (quoted, qualified, ["X"], "supported"),
            (quoted, "Сатушы кепілдік туралы шағымды бөлімге береді.", ["X"], "supported"),
            (quoted, "Сатушы кепілдік талонын өзгертеді.", ["X"], "supported"),
            (ordinary, "Сатушы кепілдік талонын береді.", ["Y"], "supported"),
            (quoted, "Сатушы кепілдік талонын береді.", ["X", "Y"], "conflict"),
        ]
        for norm, model_text, refs, state in cases:
            with self.subTest(model_text=model_text, state=state):
                out = _parse_claims({"claims": [response(1, model_text, refs, state)]}, ["Ережені түсіндіріңіз."],
                                    [quoted, ordinary])[0]
                self.assertEqual(out.text, model_text)
                self.assertEqual(out.status, state)

    def test_factual_absence_of_an_alternative_is_not_a_conditional_rule(self):
        ground = source("X", "Шартта өзге тәртіп көзделмеген, өтінішті аудандық хатшы қарайды.")
        plain = "Өтінішті аудандық хатшы қарайды."
        row = response(1, plain, ["X"])
        out = _parse_claims({"claims": [row]}, ["Өтінішті кім қарайды?"], [ground])[0]
        self.assertEqual(out.text, plain)

    def test_ranking_never_reintroduces_an_excluded_source(self):
        kept = source("P", "Ауызша өтініш журналға жазылады.")
        hidden = source("X", "Электрондық өтінішті жіберу мекенжайы азаматқа хабарланады.")
        q = ["Электрондық өтінішті қайда жіберемін?"]
        self.assertIn("X", EvidenceAlignment([kept, hidden]).hints(q)[0]["inspect_first"])
        self.assertNotIn("X", EvidenceAlignment([kept]).hints(q)[0]["inspect_first"])
