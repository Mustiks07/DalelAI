"""Either basis can be withdrawn: the remaining part stays answered, the missing part stays a gap.

The subject here (registration after moving, fee for an identity card) is deliberately unrelated to
the two jury cases, and both question orders and both removal sides are exercised. Model outputs
are synthetic and supplied by a stub; the product never sees gold answers or the removed text.
"""
import json
import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path

from dalel.answer import AnswerService, Context, _parse_claims
from dalel.claim_scope import MISSING_OTHER_PART
from dalel.contracts import Article, Passage
from run import run_batch
from test_answer_quantity import source

REG_Q = "Жатақханаға көшкенде тұрақты тіркеуді ауыстыруым керек пе?"
FEE_Q = "Жеке куәлікті ауыстыру үшін мемлекеттік баж қанша төленеді?"
REG = "Тұрғылықты жерін ауыстырған азамат он күн ішінде жаңа мекенжай бойынша тұрақты тіркеуге тұруға міндетті."
FEE = "Жеке куәлікті ауыстыру үшін мемлекеттік баж бір айлық есептік көрсеткіш мөлшерінде төленеді."
REG_CLAIM = "Тұрғылықты жерін ауыстырған азамат он күн ішінде тұрақты тіркеуге тұруы тиіс."
FEE_CLAIM = "Жеке куәлікті ауыстыруға мемлекеттік баж бір айлық есептік көрсеткіш мөлшерінде төленеді."
# A misplaced registration rule that echoes the registration question. A variant sharing only one
# distinctive concept with that block is below the rule's threshold (documented limitation).
REG_IN_FEE = "Жатақханаға көшкен соң он күн ішінде тұрақты тіркеуге тұру керек."


def row(section, part, text, refs, status="supported"):
    return {"section": section, "part": part, "text": text, "refs": refs, "status": status}


def placed(claims):
    return [(c.section, c.status, [e.doc_id for e in c.evidence]) for c in claims]


class EitherBasisTests(unittest.TestCase):
    def orders(self):
        # (sections, section of the registration block, section of the fee block)
        yield [REG_Q, FEE_Q], 1, 2
        yield [FEE_Q, REG_Q], 2, 1

    def test_full_answer_and_conditional_norm_are_unchanged(self):
        for sections, reg, fee in self.orders():
            with self.subTest(order=sections[0][:12]):
                sources = [source("R", REG), source("F", FEE)]
                rows = [row(reg, "тіркеу", REG_CLAIM, ["R"]), row(fee, "баж мөлшері", FEE_CLAIM, ["F"])]
                out = _parse_claims({"claims": rows}, sections, sources)
                self.assertEqual(sorted(placed(out)), sorted([(reg, "supported", ["R"]), (fee, "supported", ["F"])]))
                self.assertEqual({c.text for c in out}, {REG_CLAIM, FEE_CLAIM})
                conditional = "Егер жатақханаға тұрақты көшсеңіз, он күн ішінде тұрақты тіркеуге тұруыңыз тиіс."
                rows[0] = row(reg, "тіркеу", conditional, ["R"], "conditional")
                out = _parse_claims({"claims": rows}, sections, sources)
                self.assertIn((reg, "conditional", ["R"]), placed(out))

    def test_removed_registration_basis_leaves_one_explained_gap(self):
        for sections, reg, fee in self.orders():
            with self.subTest(order=sections[0][:12]):
                sources = [source("F", FEE)]  # the registration rule was withdrawn before generation
                rows = [row(reg, "көшу кезіндегі тіркеу", FEE_CLAIM, ["F"]), row(fee, "баж мөлшері", FEE_CLAIM, ["F"])]
                out = _parse_claims({"claims": rows}, sections, sources)
                self.assertEqual(sorted(placed(out)), sorted([(reg, "missing", []), (fee, "supported", ["F"])]))
                self.assertEqual(next(c.text for c in out if c.section == reg), MISSING_OTHER_PART)

    def test_answer_placed_only_under_the_wrong_block_moves_to_its_block(self):
        for sections, reg, fee in self.orders():
            with self.subTest(order=sections[0][:12]):
                sources = [source("F", FEE)]
                rows = [row(reg, "көшу кезіндегі тіркеу", FEE_CLAIM, ["F"]),
                        row(fee, "баж мөлшері", "Дерек жоқ.", [], "missing")]
                out = _parse_claims({"claims": rows}, sections, sources)
                self.assertEqual(sorted(placed(out)), sorted([(reg, "missing", []), (fee, "supported", ["F"])]))
                self.assertEqual(next(c.text for c in out if c.section == fee), FEE_CLAIM)

    def test_removed_fee_basis_keeps_registration_and_does_not_answer_the_amount(self):
        for sections, reg, fee in self.orders():
            with self.subTest(order=sections[0][:12]):
                sources = [source("R", REG)]
                rows = [row(reg, "тіркеу", REG_CLAIM, ["R"]), row(fee, "баж мөлшері", REG_IN_FEE, ["R"])]
                out = _parse_claims({"claims": rows}, sections, sources)
                self.assertEqual(sorted(placed(out)), sorted([(reg, "supported", ["R"]), (fee, "missing", [])]))

    def test_a_less_complete_answer_never_displaces_an_existing_one(self):
        sources = [source("R", REG), source("F", FEE)]
        weaker = "Тіркеу үшін баж төленеді."
        rows = [row(1, "тіркеу", weaker, ["F"]), row(2, "баж мөлшері", FEE_CLAIM, ["F"])]
        out = _parse_claims({"claims": rows}, [REG_Q, FEE_Q], sources)
        self.assertEqual([c for c in out if c.section == 2 and c.status == "supported"][0].text, FEE_CLAIM)
        self.assertEqual(len([c for c in out if c.section == 2]), 1)


class SharedPathTests(unittest.TestCase):
    """The same rule runs in the service behind the UI/HTTP and in the competition CLI."""

    class Index:
        def __init__(self):
            texts = {"T:1": REG, "T:2": FEE}
            self.articles = {d: Article(d, "T", "Test", d[-1], "Тақырып", "in_force", False, None, None, t)
                             for d, t in texts.items()}

        def article(self, doc_id):
            return self.articles.get(doc_id)

        def search(self, question, *, mode="C", limit=10):
            return [Passage(a.doc_id, a.doc_id + "#0", 0, len(a.text), a.text, a.title, a.act_status, False,
                            None, None, 1.0) for a in self.articles.values()][:limit]

    class Model:
        model = "stub"

        def __init__(self):
            self.calls = 0

        def slot(self):
            return nullcontext()

        def weight_digest(self):
            return "stub"

        def generate(self, messages, *, schema):
            self.calls += 1
            prompt = json.loads(messages[-1]["content"])
            keys = {quote: key for src in prompt["sources"] for key, quote in src["units"].items()}
            sections = {1: [], 2: []}
            fee_key = keys.get(FEE)
            claims = []
            if fee_key:  # the model writes the fee rule under the registration block as well
                claims += [row(1, "көшу кезіндегі тіркеу", FEE_CLAIM, [fee_key]),
                           row(2, "баж мөлшері", FEE_CLAIM, [fee_key])]
            else:
                claims += [row(1, "тіркеу", REG_CLAIM, [keys[REG]]), row(2, "баж", "Дерек жоқ.", [], "missing")]
            del sections
            return json.dumps({"claims": claims}, ensure_ascii=False)

    def test_trial_ablation_and_cli_use_the_same_correction(self):
        service = AnswerService(self.Index(), self.Model())
        question = REG_Q + " " + FEE_Q
        context = service.context(question, "C")
        reg_chunk = next(s.passage.chunk_id for s in context.sources if s.passage.doc_id == "T:1")
        reduced = service.answer(question, "C", context=context, excluded={reg_chunk})
        self.assertEqual([(c.section, c.status) for c in reduced.claims], [(1, "missing"), (2, "supported")])
        self.assertEqual((reduced.status, reduced.citations), ("partial", ["T:2"]))
        self.assertNotIn(reg_chunk, reduced.retrieved)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "predictions.jsonl"
            run_batch(AnswerService(self.Index(), self.Model()), "C", [("Q-1", question)], out)
            exported = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(set(exported), {"id", "answer", "citations", "retrieved", "abstain", "llm_calls", "latency_s"})
        self.assertEqual(exported["citations"], ["T:2"])
        self.assertIn(FEE_CLAIM, exported["answer"])
        self.assertIn(MISSING_OTHER_PART, exported["answer"])


if __name__ == "__main__":
    unittest.main()
