import copy
from types import SimpleNamespace
import unittest

from evaluation.api import Reply
from evaluation.references import load_cases, quote_span
from evaluation.trials import ablation, bind_parts
from .test_api_runs import build_answer, fixture_corpus, passage


class AblationSectionTests(unittest.TestCase):
    def score(self, change=None):
        case = load_cases()[0]
        kept, removed = case["parts"]
        corpus = fixture_corpus()
        full = [passage(corpus, doc) for doc in [kept["doc_id"], "K1500000414:86", removed["doc_id"]]]
        sent = [p["chunk_id"] for p in full]
        expected = [(p["part"], p["doc_id"], p["quote"]) for p in case["parts"]]
        answer = build_answer(case["question"], corpus, full[:2], expected)
        if change:
            change(answer["claims"])
        response = Reply(200, {"trial_id":"fixture", "found":full, "answer":answer}, 0)
        api = SimpleNamespace(ablate=lambda *_: response)
        spans = {p["key"]: quote_span(corpus, p["doc_id"], p["quote"]) for p in case["parts"]}
        return ablation(api, "fixture", full, sent, case, removed, kept, spans, corpus)

    def test_old_files_use_exact_registered_subquestion_once(self):
        row = self.score()
        self.assertTrue(row["correct_partial"])
        self.assertEqual([b["method"] for b in row["claim_bindings"]], ["exact_legacy_part"] * 2)
        by_part, binding = bind_parts([{"part":"repeated"}], [{"key":k,"part":"repeated"} for k in ["x","y"]])
        self.assertEqual(by_part, {"x":[],"y":[]})
        self.assertEqual(binding[0]["method"], "ambiguous_label")

    def test_explicit_section_accepts_a_short_nondiagnostic_label(self):
        def numbered(claims):
            for number, claim in enumerate(claims, 1):
                claim.update(section=number, part="қысқа белгі")
        self.assertTrue(self.score(numbered)["correct_partial"])

    def test_swapped_sections_cannot_borrow_support_or_gap(self):
        def swap(claims):
            claims[0].update(section=2, part="бірінші тұжырым")
            claims[1].update(section=1, part="екінші тұжырым")
        row = self.score(swap)
        self.assertFalse(row["kept_supported"])
        self.assertFalse(row["gap_marked"])
        self.assertFalse(row["correct_partial"])

    def test_removed_section_cannot_mix_gap_and_positive_claim(self):
        for status in ["supported", "conditional", "conflict"]:
            with self.subTest(status=status):
                def contradictory(claims):
                    extra = copy.deepcopy(claims[0])
                    extra.update(section=2, part="қосымша қорытынды", status=status)
                    claims.append(extra)
                row = self.score(contradictory)
                self.assertTrue(row["kept_supported"] and row["gap_marked"])
                self.assertFalse(row["checks"]["removed_section_has_no_assertion"])
                self.assertFalse(row["correct_partial"])

    def test_unresolved_or_conflicting_metadata_requires_review(self):
        for update, method in [({"part":"басқа мәтін"},"unmatched_label"), ({"section":3},"invalid_section"),
                               ({"section":True},"invalid_section"), ({"section":1},"section_label_disagree")]:
            with self.subTest(update=update):
                row = self.score(lambda claims: claims[1].update(update))
                self.assertFalse(row["correct_partial"])
                self.assertFalse(row["checks"]["all_claims_bound"])
                self.assertEqual(row["claim_bindings"][1]["method"], method)
