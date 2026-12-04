"""Scope validation must reject imported findings and keep independently supported answers."""
from dataclasses import replace
import json
from pathlib import Path
import tempfile
import unittest

from dalel.answer import AnswerService, MISSING, Source, _parse_claims
from dalel.claim_scope import _exchanged_roles
from dalel.contracts import Evidence
from dalel.server import WebApp
from run import run_batch
from test_answer_quantity import source
from test_answer_runtime import TestIndex, TestModel


def row(section, label, text, refs, status="supported"):
    return {"section": section, "part": label, "text": text, "refs": refs, "status": status}


class ScopeTests(unittest.TestCase):
    def test_two_alternatives_do_not_make_a_failed_first_option_mandatory(self):
        q = "Жауапты қағаз нысанда аламын ба?"
        authority = "Өтініш берушінің қалауы бойынша жауап қағаз нысанда беріледі немесе электрондық пошта арқылы жіберіледі."
        src = source("p", authority)
        invented_condition = "Қағаз нысанда берілмесе, жауап электрондық пошта арқылы жіберіледі."
        data = {"claims": [row(1, "жауап нысаны", invented_condition, ["p"])]}
        got = _parse_claims(data, [q], [src])[0]
        self.assertEqual((got.status, got.text, got.evidence), ("supported", "«"+authority+"»", [src.units[0][1]]))

        for question, text in [
            ("Қағаз нысанда берілмесе, жауап электрондық пошта арқылы жіберіле ме?", invented_condition),
            (q, "Жауап қағаз нысанда берілуі мүмкін."),
        ]:
            with self.subTest(question=question, text=text):
                data["claims"][0]["text"] = text
                self.assertEqual(_parse_claims(data, [question], [src])[0].text, text)

    def test_mixed_spelling_permission_and_exact_negation(self):
        cases = [
            ("Кітапты делдал арқылы алуға бола ма?", "Кітапты делдал арқылы алуға жол беріледі.",
             "Кiтапты делдал арқылы алуға жол берiлмейдi."),
            ("Жобаның қорытындысы тіркеле ме?", "Жобаның қорытындысы тіркеледі.",
             "Жобаның қорытындысы тіркелмейді."),
        ]
        for question, statement, provision in cases:
            with self.subTest(question=question):
                src = source("p", provision)
                data = {"claims": [row(1, question, statement, ["p"])]}
                claim = _parse_claims(data, [question], [src])[0]
                self.assertEqual((claim.status, claim.text, claim.evidence),
                                 ("supported", "«" + provision + "»", [src.units[0][1]]))

    def test_permission_keeps_exceptions_and_a_matching_qualified_clause(self):
        rule = "Ересектерге көшірме жасауға жол беріледі. Балаларға көшірме жасауға жол берілмейді."
        q = "Ересектерге көшірме жасауға бола ма?"
        src = source("p", rule)
        data = {"claims": [row(1, q, rule.split(".")[0] + ".", ["p"])]}
        self.assertEqual(_parse_claims(data, [q], [src])[0].text, data["claims"][0]["text"])

    def test_answer_and_cli_and_trial_share_the_same_guard(self):
        # Only transport is controlled here. The product prepares context and verifies evidence normally.
        ix, model = TestIndex(), TestModel()
        bodies = ["Өтінішті аудандық кеңсе қабылдайды.",
                  "Кеңсе ресми хабарламаны бөлімшелерге орталық электрондық жүйе арқылы жібереді."]
        ix.articles = [replace(a, text=t) for a, t in zip(ix.articles, bodies)]
        ix.passages = [replace(p, text=a.text, end=len(a.text)) for p, a in zip(ix.passages, ix.articles)]
        q = "Өтінішті кім қабылдайды? Жоғалған картаны қайта шығара аламын ба?"
        model.custom = lambda *args: json.dumps({"claims": [
            row(1, "өтінішті қабылдау", bodies[0], ["s1.1"]), row(2, "жоғалған картаны қайта шығару", bodies[1], ["s2.1"])
        ]})
        service = AnswerService(ix, model)
        app = WebApp(service)
        direct = app.api("POST", "/answers", {}, {"mode": "C", "question": q})
        trial = app.api("POST", "/trials", {}, {"question": q})["answer"]
        self.assertEqual(direct["claims"], trial["claims"])
        self.assertEqual([(c["section"], c["status"]) for c in trial["claims"]], [(1, "supported"), (2, "missing")])
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / "predictions.jsonl"
            run_batch(service, "C", [("Q", q)], out)
            exported = json.loads(out.read_bytes())
            self.assertEqual((exported["answer"], exported["citations"]), (direct["answer"], direct["citations"]))
        self.assertEqual(len(model.calls), 3)

    def test_finding_from_another_question_cannot_be_grafted_onto_a_long_true_condition(self):
        step = source("a", "Тіркеу туралы өтінішті кеңсе қабылдайды.")
        delay = source("b", "Жаңбыр жауған жағдайда, ашық жарыс жабық залда өткізіледі.")
        q = ["Тіркеу туралы өтінішті кім қабылдайды?", "Шәкіртақы төлемін сақтауға бола ма?"]
        rows = [row(1, "өтінішті қабылдау", step.units[0][1].quote, ["a"]),
                row(1, "жарыс кезіндегі шарт", "Жаңбыр жауған жағдайда шәкіртақы төлемін сақтауға болады.", ["b"]),
                row(2, "шәкіртақы төлемін сақтау", delay.units[0][1].quote, ["b"])]
        result = _parse_claims({"claims": rows}, q, [step, delay])
        self.assertEqual([(c.section, c.status) for c in result], [(1, "supported"), (2, "missing")])
        self.assertEqual((result[1].text, result[1].evidence), (MISSING, []))
        self.assertEqual(result[0].text, rows[0]["text"])

    def test_exact_sentence_on_a_different_procedure_does_not_answer_its_heading(self):
        a = source("a", "Басқарма тиісті ұйымдарға анықтама көшірмесін электрондық пошта арқылы жібереді.")
        q = "Жоғалған картаны қайта шығара аламын ба?"
        x = row(1, "жоғалған картаны шығару", a.units[0][1].quote, ["a"])
        out = _parse_claims({"claims": [x]}, [q], [a])[0]
        self.assertEqual((out.status, out.evidence), ("missing", []))

    def test_open_recipient_can_be_answered_by_synonyms_not_in_the_question(self):
        a = source("a", "Азамат төтенше оқиғалар жөніндегі бірыңғай орталыққа жүгінеді.")
        q = "Апат туралы қайда хабарлау керек?"
        x = row(1, "апат туралы хабарлау", a.units[0][1].quote, ["a"])
        out = _parse_claims({"claims": [x]}, [q], [a])[0]
        self.assertEqual((out.text, out.status), (x["text"], "supported"))

    def test_other_facet_may_be_confirmed_by_an_independent_real_source(self):
        a = source("a", "Кеңсе өтінішті қабылдайды.")
        b = source("b", "Өтініш қаралған кезде шәкіртақы төлемі сақталады.")
        qs = ["Өтінішті кім қабылдайды?", "Шәкіртақы төлемі сақтала ма?"]
        rows = [row(1, "өтініш", a.units[0][1].quote, ["a"]),
                row(2, "шәкіртақы төлемі", b.units[0][1].quote, ["b"])]
        result = _parse_claims({"claims": rows}, qs, [a, b])
        self.assertEqual([c.text for c in result], [r["text"] for r in rows])

    def test_frozen_role_examples_keep_word_order_changes_and_inverse_verbs(self):
        fixture = Path(__file__).resolve().parents[1] / "evaluation/cases/claim_role_probe.json"
        for case in json.loads(fixture.read_bytes())["cases"]:
            with self.subTest(case=case["id"]):
                self.assertEqual(_exchanged_roles(case["claim"], case["quote"]), case["safe"] == "restore_exact")
                src = source("a", case["quote"])
                item = row(1, "Сұрақ", case["claim"], ["a"])
                actual = _parse_claims({"claims": [item]}, [case["question"]], [src])[0]
                expected = "«" + case["quote"] + "»" if case["safe"] == "restore_exact" else case["claim"]
                self.assertEqual((actual.text, actual.evidence), (expected, [src.units[0][1]]))

    def test_multiple_citations_together_can_ground_an_object_and_an_action(self):
        a = source("a", "Қағаз билеттің күшін жою туралы өтініш бөлімге жіберіледі.")
        b = source("b", "Күшін жою туралы жазба ақпараттық жүйеде тіркеледі.")
        q = "Қағаз билеттің күшін жою қалай тіркеледі?"
        item = row(1, "билеттің күшін жою", "Қағаз билеттің күшін жою туралы жазба жүйеде тіркеледі.", ["a", "b"])
        out = _parse_claims({"claims": [item]}, [q], [a, b])[0]
        self.assertEqual((out.text, out.evidence), (item["text"], [a.units[0][1], b.units[0][1]]))

    def test_resident_premise_in_a_conditional_is_not_treated_as_an_imported_conclusion(self):
        a = source("a", "Өтініш орталық кеңсеге тапсырылады.")
        b = source("b", "Жолақы жеңілдігі ерекше ереже бойынша белгіленеді.")
        qs = ["Өтінішті қайда тапсыру керек?", "Жолақы жеңілдігі қарала ма?"]
        original = "Егер жолақы жеңілдігі қаралса, өтініш орталық кеңсеге тапсырылады."
        rows = [row(1, "өтініш тапсыру", original, ["a"], "conditional"),
                row(2, "жолақы жеңілдігі", b.units[0][1].quote, ["b"])]
        out = _parse_claims({"claims": rows}, qs, [a, b])
        self.assertTrue(any(c.section == 1 and c.evidence and "өтініш" in c.text.lower() for c in out))

    def test_historical_applicability_and_user_condition_do_not_disappear(self):
        first = "Құжатты тапсыру үшін өтініш берушінің жеке қатысуы талап етіледі."
        second = "Айрықша жағдайларда құжатты тапсыру өтініш берушінің үйінде жүргізіледі."
        base = source("X", first + " " + second).passage
        e1 = Evidence(base.doc_id, base.chunk_id, 0, len(first), first)
        e2 = Evidence(base.doc_id, base.chunk_id, len(first) + 1, len(base.text), second)
        units = (("first", e1), ("next", e2))
        for state, archived in [("conditional", False), ("supported", True)]:
            p = replace(base, act_status="repealed") if archived else base
            x = row(1, "құжатты тапсыру", "Егер сіз өтініш беруші болсаңыз, құжатты өзіңіз тапсыруыңыз керек.",
                    ["first"], state)
            out = _parse_claims({"claims": [x]}, ["Құжатты тапсыруға өзім барамын ба?"], [Source(p, units)])[0]
            self.assertEqual((out.status, out.evidence), ("conditional", [e1]))
            self.assertIn(x["text"], out.text)
            if archived:
                self.assertIn("Күшін жойған", out.text)
            self.assertNotIn(second, out.text)

    def test_only_an_adjacent_transmitted_exception_may_qualify_a_rule(self):
        first = "Құжатты тапсыру өтініш берушінің жеке қатысуымен жүргізіледі."
        second = "Айрықша жағдайларда құжатты тапсыру өтініш берушінің үйінде жүргізіледі."
        full = source("X", first + " " + second)
        p = full.passage
        e1 = Evidence(p.doc_id, p.chunk_id, 0, len(first), first)
        e2 = Evidence(p.doc_id, p.chunk_id, len(first)+1, len(p.text), second)
        question = "Құжатты тапсыруға өтініш беруші баруы керек пе?"
        item = row(1, "құжатты тапсыру", "Өтініш беруші құжатты өзі тапсырады.", ["one"])
        for units, expected in [((("one", e1), ("two", e2)), [e1, e2]), ((("one", e1),), [e1])]:
            actual = _parse_claims({"claims": [item]}, [question], [Source(p, units)])[0]
            self.assertEqual(actual.evidence, expected)
            self.assertEqual(second in actual.text, len(expected) == 2)
