"""A conclusion must follow from its own cited text and state the quantity that answers the question.

Topics are deliberately unrelated to the competition cases. Model outputs are synthetic.
"""
import unittest

from dalel.answer import _parse_claims
from dalel.answer_grounding import MISSING_BASIS
from test_answer_quantity import source

HOURS = "Жұмыс уақытының ұзақтығы тәулігіне он екі сағаттан аспауға тиіс."
TERM = "Өтінішті қарау мерзімі ол тіркелген күннен бастап он бес жұмыс күнін құрайды."
CONDITION = "Жәрдемақы тағайындау үшін өтініш берушінің кемінде алты ай еңбек өтілі болуы қажет."
GENERAL = "Жұмыскердің жазбаша келісімімен оны түнгі уақыттағы жұмысқа тартуға жол беріледі."
BAN = "Жүкті әйелдерді түнгі уақыттағы жұмысқа тартуға тыйым салынады."


def row(text, refs, status="supported", part="бөлім"):
    return {"section": 1, "part": part, "text": text, "refs": refs, "status": status}


def parse(question, rows, sources):
    return _parse_claims({"claims": rows}, [question], sources)[0]


class OmittedQuantityTests(unittest.TestCase):
    def test_conclusion_without_the_asked_quantity_shows_the_quoted_rule(self):
        for status in ("conditional", "supported"):
            with self.subTest(status=status):
                got = parse("Тәулігіне неше сағаттан артық жұмыс істетуге болмайды?",
                            [row("Ұзақтығы жұмыс режиміне байланысты.", ["H"], status)], [source("H", HOURS)])
                self.assertEqual((got.status, got.text, got.evidence[0].doc_id), ("supported", "«" + HOURS + "»", "H"))

    def test_stated_quantity_and_a_concrete_sum_request_are_left_alone(self):
        stated = parse("Тәулігіне неше сағаттан артық жұмыс істетуге болмайды?",
                       [row("Тәулігіне 12 сағаттан көп емес.", ["H"])], [source("H", HOURS)])
        self.assertEqual(stated.text, "Тәулігіне 12 сағаттан көп емес.")
        pay = "Үстеме жұмысқа ақы күндік мөлшерлемеден бір жарым еседен төмен болмайтын мөлшерде төленеді."
        concrete = parse("Маған теңгемен нақты қанша төленеді?",
                         [row("Сома жұмыскердің мөлшерлемесіне байланысты.", ["P"], "conditional")], [source("P", pay)])
        self.assertEqual(concrete.status, "conditional")


    def test_personal_base_rate_does_not_make_the_stated_statutory_multiplier_conditional(self):
        question = "Ең төменгі мөлшері қанша?"
        quote = "Сыйақы мөлшері сағаттық мөлшерлеменің екі еседен төмен болмайтын мөлшерінде белгіленеді."
        stated = "Сыйақы жұмыскердің мөлшерлемесіне байланысты, бірақ ол екі еседен төмен болмауы тиіс."
        for q, text, status in [(question, stated, "supported"),
                                ("Маған нақты қанша теңге төленеді?", stated, "conditional"),
                                (question, stated.replace("екі", "он екі"), "conditional"),
                                (question, stated.replace("екі", "үш"), "conditional")]:
            got = parse(q, [row(text, ["G"], "conditional")], [source("G", quote)])
            self.assertEqual(got.status, status)
            if status == "supported":
                self.assertEqual(got.text, "«" + quote + "»")


class ExplicitGroundsTests(unittest.TestCase):
    clean = "Лицензияны тоқтатудың негіздері қандай?"
    noisy = "Лицензияны токтатудын негиздери кандай?"
    procedure = "Лицензияны тоқтату үшін сот шешімі негіз болып табылады."
    grounds = "Лицензияны тоқтатуға мыналар негіздер болып табылады: 1) жалған өтініш; 2) алымның төленбеуі."
    unrelated = "Төлемді тағайындауға мыналар негіздер болып табылады: 1) өтінім; 2) тіркеу."

    def test_only_a_transmitted_matching_list_can_replace_a_disposition(self):
        for q in (self.clean, self.noisy):
            with self.subTest(q=q):
                sent = [source("P", self.procedure), source("G", self.grounds), source("U", self.unrelated)]
                got = parse(q, [row(self.procedure, ["P"])], sent)
                self.assertEqual((got.text, got.evidence[0].doc_id), ("«" + self.grounds + "»", "G"))
                removed = parse(q, [row(self.procedure, ["P"])], [sent[0], sent[2]])
                self.assertEqual((removed.status, [e.doc_id for e in removed.evidence]), ("conditional", ["P"]))
                self.assertNotIn("алымның", removed.text)

    def test_procedure_question_and_ambiguous_lists_keep_original_citation(self):
        sent = [source("P", self.procedure), source("G", self.grounds)]
        q = "Лицензияны тоқтату туралы шешімді кім қабылдайды?"
        for question, eligible in [(q, sent), (self.clean, sent + [source("H", self.grounds)])]:
            got = parse(question, [row(self.procedure, ["P"])], eligible)
            self.assertEqual(got.evidence[0].doc_id, "P")


class AnchorTests(unittest.TestCase):
    question = "Жәрдемақы алу үшін қандай шарт қажет?"

    def test_specifics_from_another_sent_unit_are_published_verbatim(self):
        got = parse(self.question, [row("Жәрдемақы алу үшін кемінде алты ай еңбек өтілі қажет.", ["T"])],
                    [source("T", TERM), source("C", CONDITION)])
        self.assertEqual((got.status, got.text, got.evidence[0].doc_id), ("supported", "«" + CONDITION + "»", "C"))

    def test_correct_paraphrases_are_kept(self):
        for text in ("Алты айдан кем емес еңбек өтілі болса, жәрдемақы тағайындалады.",
                     "Жәрдемақы алу үшін кемінде алты ай еңбек өтілі қажет."):
            with self.subTest(text=text):
                got = parse(self.question, [row(text, ["C"])], [source("T", TERM), source("C", CONDITION)])
                self.assertEqual((got.status, got.text, got.evidence[0].doc_id), ("supported", text, "C"))
        rhetorical = "Иә, сіз құқылысыз, себебі жәрдемақы алты ай еңбек өтілі болғанда тағайындалады."
        got = parse(self.question, [row(rhetorical, ["C"])], [source("T", TERM), source("C", CONDITION)])
        self.assertEqual(got.text, rhetorical)

    def test_specifics_borrowed_from_a_provision_answering_another_question_are_withdrawn(self):
        question = "Жүкті әйелді түнгі жұмысқа тартуға бола ма?"
        got = parse(question, [row("Жүкті әйелді жазбаша келісімімен түнгі жұмыскерлер қатарына тартуға жол беріледі.",
                                   ["B"])], [source("B", BAN), source("G", GENERAL)])
        self.assertNotEqual(got.evidence and got.evidence[0].doc_id, "G")
        self.assertTrue(got.status == "missing" or got.text == "«" + BAN + "»", got)

    def test_known_limit_specifics_found_nowhere_are_not_withdrawn(self):
        # Variant C (withdraw such statements) refused a real paraphrase, so the chosen variant B keeps
        # them. This test documents the limit; the semantic review still has to catch the statement.
        got = parse(self.question, [row("Жәрдемақы алу үшін облыстық сот шешімі қажет.", ["T"])], [source("T", TERM)])
        self.assertEqual(got.status, "supported")
        self.assertTrue(MISSING_BASIS.startswith("Берілген"))


if __name__ == "__main__":
    unittest.main()
