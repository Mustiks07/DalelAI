"""Binding to the original question blocks must preserve content and abstentions."""
import unittest

from dalel.answer import _parse_claims
from test_answer_grounding import response
from test_answer_quantity import source


class ClaimSectionTests(unittest.TestCase):
    def setUp(self):
        self.sections = ["Техникалық құжатты кім бекітеді?", "Балаға жәрдемақы қалай төленеді?"]
        self.sources = [source("A", "Техникалық құжатты директор бекітеді."),
                        source("B", "Балаға жәрдемақы қазынадан төленеді.")]
        self.rows = [response(1, self.sources[0].units[0][1].quote, ["A"]),
                     response(1, self.sources[1].units[0][1].quote, ["B"])]
        self.rows[0]["part"] = "техникалық құжат"
        self.rows[1]["part"] = "жәрдемақы төлеу"

    def test_only_grounded_duplicate_moves_to_unclaimed_distinct_question(self):
        out = _parse_claims({"claims": self.rows}, self.sections, self.sources)
        self.assertEqual([c.section for c in out], [1, 2])
        self.assertEqual([c.text for c in out], [r["text"] for r in self.rows])
        self.assertEqual([c.evidence[0].doc_id for c in out], ["A", "B"])
        self.assertTrue(all(c.status == "supported" for c in out))

    def test_explicit_open_section_is_not_overridden(self):
        self.rows.append(response(2, "Негіз жеткіліксіз.", [], "missing"))
        out = _parse_claims({"claims": self.rows}, self.sections, self.sources)
        self.assertEqual([(c.section, c.status) for c in out], [(1, "supported"), (1, "supported"), (2, "missing")])

    def test_uncorroborated_label_or_ambiguous_shared_subject_cannot_move_the_claim(self):
        for questions, label in [(self.sections, "ұйым туралы"),
                                  ([self.sections[0], self.sections[1], "Балаға жәрдемақы қашан төленеді?"],
                                   "жәрдемақы төлеу")]:
            with self.subTest(questions=questions):
                self.rows[1]["part"] = label
                out = _parse_claims({"claims": self.rows}, questions, self.sources)
                self.assertTrue(all(c.section == 1 for c in out if c.evidence))

    def test_conflict_or_two_possible_migrants_are_left_with_their_original_section(self):
        self.rows.append(dict(self.rows[1]))
        out = _parse_claims({"claims": self.rows}, self.sections, self.sources)
        self.assertTrue(all(c.section == 1 for c in out if c.evidence))
        self.rows.pop()
        self.rows[1]["refs"] = ["A", "B"]
        self.rows[1]["status"] = "conflict"
        out = _parse_claims({"claims": self.rows}, self.sections, self.sources)
        self.assertEqual([(c.section, c.status) for c in out], [(1, "supported"), (1, "conflict"), (2, "missing")])

    def test_fully_exchanged_blocks_are_placed_by_subject_and_single_section_stays(self):
        # Both claims sit under the other question and each cites a unit about that other question.
        # Since either-basis placement (claim_scope.place_by_subject) such an exchange is corrected;
        # text, status and evidence are unchanged. Before it, the answers stayed under the wrong question.
        self.rows[0]["section"] = 2
        out = _parse_claims({"claims": self.rows}, self.sections, self.sources)
        self.assertEqual([(c.section, c.evidence[0].doc_id) for c in out], [(1, "A"), (2, "B")])
        self.assertEqual([c.text for c in out], [self.rows[0]["text"], self.rows[1]["text"]])
        for row in self.rows:
            row["section"] = 1
        out = _parse_claims({"claims": self.rows}, [self.sections[0]], self.sources)
        self.assertEqual([c.section for c in out], [1, 1])
