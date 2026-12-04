"""Regression from the published HTTP report, and independent synthetic statute examples."""

import json
import re
import unittest
from pathlib import Path

from dalel.answer import AnswerService, Context, Source, _parse_claims, blocks
from dalel.answer_quantity import missing_quantity
from dalel.contracts import Claim, Evidence, Passage
from test_answer_runtime import TestIndex, TestModel


def source(doc, quote, offset=0):
    chunk = doc + "#0"
    end = offset + len(quote)
    ev = Evidence(doc, chunk, offset, end, quote)
    p = Passage(doc, chunk, offset, end, quote, "Тақырып", "in_force", False, None, None, 1.0)
    return Source(p, ((doc, ev),))


class QuantityTests(unittest.TestCase):
    def test_published_full_and_ablated_http_claims(self):
        report = (Path(__file__).resolve().parents[1] / "docs" / "runtime.md").read_text(encoding="utf-8")
        report = report.split("## Реальная проверка через HTTP", 1)[1].split("\n## ", 1)[0]
        question, quote85, quote109 = re.findall(r"^> (.+)$", report, re.M)[:3]
        lines = re.findall(r"^\d+\. \*\*\x60(\w+)\x60\*\* (.+?) Основание модели — \x60([^\x60]+)\x60", report, re.M)
        self.assertEqual(len(lines), 4)
        sources = [source("K1500000414:85", quote85, 502), source("K1500000414:109", quote109)]
        sections = blocks(question)
        for label, rows, available in [("full", lines[:2], sources), ("cut", lines[2:], sources[:1])]:
            with self.subTest(label):
                model_rows = [{"section": n, "part": sections[n-1], "text": text, "status": status, "refs": [doc]}
                              for n, (status, text, doc) in enumerate(rows, 1)]
                model = TestModel(lambda *_: json.dumps({"claims": model_rows}))
                ctx = Context(tuple(s.passage for s in sources), tuple(available),
                              frozenset(s.passage.chunk_id for s in available))
                result = AnswerService(None, model).answer(question, context=ctx)
                first, amount = result.claims
                self.assertEqual([first.section, amount.section], [1, 2])
                if label == "full":
                    self.assertIn(quote85, first.text)
                    self.assertEqual(first.evidence[0].quote, quote85)
                    self.assertNotIn("вахталық", first.text)
                    self.assertEqual(amount.text, rows[1][1])
                    self.assertEqual(amount.evidence[0].quote, quote109)
                else:
                    self.assertEqual(first.text, rows[0][1])
                    self.assertEqual(first.evidence[0].quote, quote85)
                    self.assertEqual((amount.status, amount.evidence, result.abstain), ("missing", [], False))
                    self.assertIn("мөлшер", amount.text)
                    self.assertNotIn("барабар", result.answer)
                    self.assertEqual(result.citations, ["K1500000414:85"])

    def test_standalone_measures_formulas_and_exceptions_survive(self):
        examples = [
            ("Төлем мөлшері қандай?", "Бір өтініш үшін 12 500 теңге алынады.", "12 500 теңге."),
            ("Ең аз төлем қанша?", "Бір жарым еселенген күндік ставкадан төмен болмауға тиіс.", "Кемінде бір жарым ставка."),
            ("Шәкіртақы қанша?", "Қаражаттың үштен бірі бөлінеді.", "Қаражаттың үштен бірі."),
            ("Қанша күн ішінде?", "Жауап жеті жұмыс күні ішінде жіберіледі.", "Жеті жұмыс күні ішінде."),
            ("Өтем мөлшері қандай?", "Өтем нақты жұмсалған шығындардың шегінде беріледі.", "Нақты шығын шегінде."),
            ("Қызмет ақысы қанша?", "Сома сағат саны мен тарифтің көбейтіндісіне тең.", "Сағат санын тарифке көбейтеді."),
            ("Төлем сомасы қанша?", "Азық құны жеткізілген тауардың құнына барабар.", "Жеткізілген құнына барабар."),
            ("Алым қанша?", "Осы санаттағы тұлғалардан алым алынбайды.", "Нөл теңге."),
            ("Ең жоғары шек қандай?", "Қатысушылар саны шектелмейді.", "Шек белгіленбеген."),
            ("Төлем мөлшері қандай?", "Мөлшерді тараптар өзара келісіммен белгілейді.", "Тараптар келіседі."),
            ("Жеңілдік қанша?", "7-бапта көзделген тұлғаларға 30 пайыз жеңілдік беріледі.", "30 пайыз."),
        ]
        for question, quote, answer in examples:
            with self.subTest(quote=quote):
                evidence = source("TEST:1", quote).units[0][1]
                self.assertIsNone(missing_quantity(question, question, answer, [evidence]))

    def test_cross_references_deadlines_and_legal_identifiers_are_not_amounts(self):
        examples = [
            "2. Қарыздың мөлшері осы актінің 3-бабында белгіленген тәртіпке сәйкес айқындалады.",
            "4. Төлем осы Кодекстің 11, 12 және 17-баптарында көзделген мөлшерде жүргізіледі.",
            "Мөлшері осы актінің екінші бабына сәйкес белгіленеді.",
            "Мөлшері осы баптың 2) және 4) тармақшаларына сәйкес белгіленеді.",
            "Мөлшері 2020 жылғы 15 мамырдағы № 73 Заңның 8-бабында көзделген.",
            "Қаражат 5 жұмыс күні ішінде жіберіледі, мөлшері 21-бапта көрсетіледі.",
            "Размер определяется согласно статье 42 и пункту 5.",
            "Қаражат өтініш тіркелген соң төленеді.",
        ]
        for quote in examples:
            with self.subTest(quote=quote):
                ev = source("TEST:1", quote).units[0][1]
                reason = missing_quantity("Төлемнің ең төменгі мөлшері қандай?", "Төлем?",
                                          "Мөлшері жалақыға пропорционалды.", [ev])
                self.assertIsNotNone(reason)
        ev = source("TEST:1", "Мөлшерді тараптар өзара келісіммен белгілейді.").units[0][1]
        self.assertIsNotNone(missing_quantity("Төлем қанша?", "", "Тараптар келіскен 25 пайыз.", [ev]))

    def test_qualitative_claim_and_credible_basis_in_another_claim(self):
        ref = source("TEST:1", "Төлем осы актінің 4-бабына сәйкес жүргізіледі.")
        number = source("TEST:2", "Өзге төлем 18 000 теңгені құрайды.")
        sections = ["Өтінішті кім береді?", "Төлем қанша?"]
        data = {"claims": [
            {"section": 2, "part": "Қаражат", "text": "Екі еселенген мөлшер.", "status": "conditional", "refs": ["TEST:1"]},
            {"section": 1, "part": "Кім?", "text": "Азамат береді.", "status": "supported", "refs": ["TEST:2"]},
        ]}
        a, b = _parse_claims(data, sections, [ref, number])
        self.assertEqual((a.section, a.status, a.text), (1, "supported", "Азамат береді."))
        self.assertEqual((b.section, b.status, b.evidence), (2, "missing", []))
        mixed = "Өтінішті кім береді және алым қанша?"
        self.assertIsNone(missing_quantity(mixed, "Өтінішті кім береді?", "Азамат береді.", [ref.units[0][1]]))

    def test_stable_sections_for_legacy_instances_control_and_unanswered_parts(self):
        self.assertIsNone(Claim("Q", "A", "unverified", []).section)
        ix = TestIndex()
        model = TestModel(lambda *_: json.dumps({"parts": [{"section": 2, "answer": "Екінші жауап.", "abstain": False}]}))
        svc = AnswerService(ix, model)
        a = svc.answer("Бірінші? Екінші?", "A")
        self.assertEqual([(c.section, c.status) for c in a.claims], [(1, "unverified"), (2, "unverified")])
        self.assertEqual(a.claims[1].text, "Екінші жауап.")
        self.assertFalse(ix.searches)
        ix.passages = []
        for mode in ["B", "C"]:
            ans = svc.answer("Бірінші? Екінші?", mode)
            self.assertEqual([(c.section, c.status) for c in ans.claims], [(1, "missing"), (2, "missing")])
