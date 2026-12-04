"""Either-basis matrix and the re-check of archived 222d18a claims (no model calls)."""

import unittest
from pathlib import Path

from evaluation import either_basis_matrix as matrix
from evaluation.references import load_corpus
from evaluation.replay_either_basis import run as recheck

ROOT = Path(__file__).resolve().parents[2]
CORPUS = ROOT / "data" / "corpus.jsonl"
ARCHIVE = ROOT / "docs" / "evaluation" / "observations" / "two-source-222d18a"
# Known, separate weakness kept visible: an inference ("сондықтан") from a topically similar unit
# about the vacation schedule is not withdrawn. The either-basis placement does not address it.
KNOWN_OPEN = {"vacation/full/original/2", "vacation/full/swapped/2"}


class MatrixTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.result = matrix.run()
        cls.summary = cls.result["summary"]

    def test_every_defect_scenario_in_both_orders_and_sides(self):
        self.assertEqual(self.summary["defects_passed"], {"numerator": 10, "denominator": 10})

    def test_no_false_refusal_and_every_answerable_part_keeps_its_quote(self):
        self.assertEqual(self.summary["false_refusals"], 0)
        self.assertEqual(self.summary["correct_conclusion_with_quote"]["numerator"],
                         self.summary["correct_conclusion_with_quote"]["denominator"])

    def test_only_the_known_similar_fragment_control_remains_open(self):
        self.assertEqual(set(self.summary["failed"]), KNOWN_OPEN)
        self.assertEqual(self.summary["leaks"], len(KNOWN_OPEN))

    def test_no_model_is_called(self):
        self.assertEqual(self.result["new_model_calls"], 0)
        self.assertTrue(all(r["stub_calls"] == 1 for r in self.result["rows"]))

    def test_scenarios_are_synthetic_and_cover_both_orders(self):
        data = matrix.load()
        self.assertIn("SYNTHETIC", data["description"])
        orders = {(s["topic"], s["variant"], s["order"]) for s in data["scenarios"]}
        for topic, variant, _ in list(orders):
            self.assertIn((topic, variant, "original"), orders)
            self.assertIn((topic, variant, "swapped"), orders)


@unittest.skipUnless(CORPUS.is_file(), "pinned corpus not prepared")
class ArchiveRecheckTests(unittest.TestCase):
    def test_archived_claims_through_the_current_path(self):
        rows = {(r["case"], r["variant"]): r for r in recheck(ARCHIVE, load_corpus(CORPUS))["rows"]}
        for key in [("holiday", "full"), ("holiday", "reduced"), ("marriage", "full"), ("marriage", "reduced")]:
            self.assertTrue(rows[key]["recheck"]["identical_claims"], key)
        marriage = rows[("marriage", "reverse")]["recheck"]
        self.assertTrue(marriage["score"]["correct_partial"])
        holiday = rows[("holiday", "reverse")]["recheck"]
        # The misplaced payment rule is gone from the day-off part, and the kept minimum, generated as
        # "depends on the rate", is shown as the verbatim article-109 sentence with the 1.5 multiplier.
        self.assertTrue(holiday["score"]["correct_partial"])
        self.assertEqual([c["status"] for c in holiday["claims"]], ["missing", "supported"])
        self.assertIn("бір жарым еседен", holiday["claims"][1]["text"])


if __name__ == "__main__":
    unittest.main()
