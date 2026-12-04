"""Check that dependent-only authority is applied to an appropriate legal recipient."""
from dataclasses import replace
import json
from pathlib import Path
import unittest

from dalel.answer import Source, _parse_claims
from dalel.recipient_scope import MISSING_RECIPIENT
from test_answer_quantity import source
from test_claim_scope import row

ROOT = Path(__file__).resolve().parents[1]


class RecipientScopeTests(unittest.TestCase):
    def parse(self, question, quote, status="supported", archived=False):
        src = source("a", quote)
        if archived:
            src = Source(replace(src.passage, act_status="repealed"), src.units)
        item = row(1, "Сұрақ", quote, ["a"], status)
        out, = _parse_claims({"claims": [item]}, [question], [src])
        return out, src

    def test_independent_preregistered_and_later_cases(self):
        fixtures = json.loads((ROOT / "evaluation/cases/recipient_scope_probe.json").read_bytes())["cases"]
        later = json.loads((ROOT / "docs/evaluation/observations/claim-scope-evaluation/recipient-challenges.json").read_bytes())
        cases = [(r["id"], r["question"], r["quote"], r["expect_flag"]) for r in fixtures]
        cases.extend((r["id"], r["question"], r["quote"], r["expected"]) for r in later)
        for case, question, quote, flag in cases:
            with self.subTest(case=case):
                out, src = self.parse(question, quote)
                if flag:
                    self.assertEqual((out.status, out.text, out.evidence), ("missing", MISSING_RECIPIENT, []))
                else:
                    self.assertEqual((out.status, out.text, out.evidence), ("supported", quote, [src.units[0][1]]))

    def test_third_person_and_first_person_acting_for_another(self):
        quote = "Кәмелетке толмаған оқушының билеті мектепте ауыстырылады."
        for question in ("Оқушының билетін оның қамқоршысы қалай ауыстырады?",
                         "Мен баламның билетін оның атынан қалай ауыстырамын?"):
            with self.subTest(question=question):
                out, src = self.parse(question, quote)
                self.assertEqual((out.status, out.text, out.evidence), ("supported", quote, [src.units[0][1]]))

    def test_preserve_explicit_and_historical_applicability(self):
        q = "Билетімді ауыстыра аламын ба?"
        quote = "Кәмелетке толмаған оқушының билеті мектепте ауыстырылады."
        for status, archived in (("conditional", False), ("supported", True)):
            with self.subTest(status=status, archived=archived):
                out, src = self.parse(q, quote, status, archived)
                self.assertEqual((out.status, out.evidence), ("conditional", [src.units[0][1]]))
                self.assertIn(quote, out.text)
                if archived:
                    self.assertIn("Күшін жойған", out.text)

    def test_a_shared_rule_for_a_general_and_a_limited_group_within_one_quote(self):
        q = "Билетімді ауыстыра аламын ба?"
        quotes = ("Жолаушының билеті мектепте ауыстырылады. Кәмелетке толмаған оқушының билеті де мектепте ауыстырылады.",
                  "Кәмелетке толмаған оқушының билеті де, кез келген жолаушының билеті де мектепте ауыстырылады.")
        for quote in quotes:
            with self.subTest(quote=quote):
                out, src = self.parse(q, quote)
                self.assertEqual((out.status, out.text, out.evidence), ("supported", quote, [src.units[0][1]]))

    def test_a_general_authority_alongside_the_restriction_is_preserved(self):
        general = source("a", "Жолаушының билеті мектепте ауыстырылады.")
        scoped = source("b", "Кәмелетке толмаған оқушының билеті мектепте ауыстырылады.")
        item = row(1, "Сұрақ", general.units[0][1].quote, ["a", "b"])
        out, = _parse_claims({"claims": [item]}, ["Билетімді ауыстыра аламын ба?"], [general, scoped])
        self.assertEqual((out.status, out.evidence), ("supported", [general.units[0][1], scoped.units[0][1]]))

