import copy
import json
import unittest

from evaluation.independent_grounding import CASES, compact_comparison, differences


class IndependentGroundingTests(unittest.TestCase):
    def test_frozen_dimensions_and_ranges(self):
        frozen = json.loads(CASES.read_bytes())
        cases = frozen["cases"]
        claims = [c for row in cases for c in row["claims"]]
        self.assertEqual((len(cases), len(claims), sum(c["expected_support"] for c in claims)), (15,18,9))
        self.assertEqual(len({row["question"] for row in cases}), len(cases))
        for row in cases:
            for c in row["claims"]:
                self.assertIn(c["unit"], row["units"])
        for u in frozen["units"].values():
            self.assertEqual(len(u["quote"]), u["end"]-u["start"])

    def test_comparison_disallows_changed_inputs_and_keeps_rewrites(self):
        item = {"status":"supported","text":"original","evidence":[{"doc_id":"test","start":1,"end":2}]}
        claim = {"section":1,"expected_support":True,"answerable_from_context":True,
                 "verdict":"accepted_unchanged","output":item}
        baseline = {"corpus_sha256":"corpus","frozen_file_sha256":"fixture","runtime_head":"before",
                    "rows":[{"id":"one","status":"complete","sent":["fixed"],"claims":[claim]}]}
        after = copy.deepcopy(baseline)
        after["runtime_head"] = "after"
        after_claim = after["rows"][0]["claims"][0]
        after_claim.update(verdict="review_changed")
        after_claim["output"]["text"] = "rewritten"
        row = compact_comparison(baseline,after)["rows"][0]["claims"][0]
        self.assertEqual((row["before"]["text"],row["after"]["text"]),("original","rewritten"))
        after["evaluation_level"] = "parser"
        with self.assertRaisesRegex(ValueError, "execution levels"):
            differences(baseline, after)
        after["evaluation_level"] = "service"
        after["rows"][0]["sent"] = []
        with self.assertRaisesRegex(ValueError,"input context"):
            differences(baseline,after)
