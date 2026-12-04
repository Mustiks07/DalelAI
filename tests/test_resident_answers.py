"""POST /api/v1/resident/answers: an unambiguous personal-record request is answered at once.

Everything else, and every competition path, keeps the original generation.
"""
import time
import unittest

from dalel.answer import AnswerService
from dalel.personal_records import PERSONAL_RECORD_MISSING
from dalel.server import WebApp
from test_answer_runtime import TestIndex, TestModel

PURE = (
    "Менің атым Меруерт Қанатқызы. Қонақүйдегі брондау нөмірім қандай?",
    "Менің атым Айбек Серікұлы. Әуе билетімнің нөмірі қандай?",
    "Сақтандыру полисімнің нөмірі қандай?",
    "Менің өтінішімнің тіркеу нөмірі қандай?",
    "Дананың авиабилетінің нөмірі қандай?",
    "Какой у меня номер заявки?",
)
ORDINARY = (
    "Брондау нөмірін қалай білуге болады?",
    "Өтініште нөмір қайда көрсетіледі?",
    "Менің брондау нөмірім 4471. Оны тегін ауыстыруға бола ма?",
    "Нөмірім қандай?",
    "Мереке күні жұмыс істедім. Басқа демалыс күнін таңдай аламын ба?",
)


class NoModel(TestModel):
    def generate(self, messages, *, schema):
        raise AssertionError("the fast resident answer must not call the model")


class ResidentAnswerTests(unittest.TestCase):
    def test_pure_record_requests_are_answered_without_search_or_generation(self):
        index, model = TestIndex(), NoModel()
        app = WebApp(AnswerService(index, model))
        for question in PURE:
            with self.subTest(question=question):
                started = time.perf_counter()
                body = app.api("POST", "/resident/answers", {}, {"question": question, "mode": "C"})
                wall = time.perf_counter() - started
                self.assertEqual((body["status"], body["abstain"], body["llm_calls"]), ("insufficient", True, 0))
                self.assertEqual((body["citations"], body["retrieved"]), ([], []))
                self.assertEqual([c["text"] for c in body["claims"]], [PERSONAL_RECORD_MISSING])
                self.assertEqual(set(body), {"question", "mode", "status", "answer", "claims", "retrieved", "citations",
                                             "abstain", "latency_s", "llm_calls", "snapshot"})
                self.assertLess(wall, 1.0)
        self.assertEqual(index.searches, [])

    def test_everything_else_takes_the_ordinary_generation(self):
        for question in ORDINARY:
            with self.subTest(question=question):
                model = TestModel()
                body = WebApp(AnswerService(TestIndex(), model)).api(
                    "POST", "/resident/answers", {}, {"question": question, "mode": "C"})
                self.assertGreaterEqual(body["llm_calls"], 1)
                self.assertEqual(len(model.calls), body["llm_calls"])

    def test_mixed_question_keeps_the_legal_part_and_marks_the_record_gap(self):
        model = TestModel()
        body = WebApp(AnswerService(TestIndex(), model)).api(
            "POST", "/resident/answers", {}, {"question": "Брондау нөмірім қандай? Бірінші негіз бар ма?", "mode": "C"})
        self.assertEqual(body["llm_calls"], 1)
        self.assertEqual(body["claims"][0]["text"], PERSONAL_RECORD_MISSING)
        self.assertNotEqual(body["claims"][1]["text"], PERSONAL_RECORD_MISSING)

    def test_competition_and_ordinary_routes_are_unchanged(self):
        model = TestModel()
        app = WebApp(AnswerService(TestIndex(), model))
        body = app.api("POST", "/answers", {}, {"question": PURE[0], "mode": "C"})
        self.assertGreaterEqual(body["llm_calls"], 1)  # /answers never takes the shortcut
        control = app.api("POST", "/resident/answers", {}, {"question": PURE[0], "mode": "A"})
        self.assertGreaterEqual(control["llm_calls"], 1)  # mode A stays the model-only control

    def test_unknown_fields_are_rejected_as_on_answers(self):
        app = WebApp(AnswerService(TestIndex(), TestModel()))
        with self.assertRaises(Exception):
            app.api("POST", "/resident/answers", {}, {"question": PURE[0], "mode": "C", "extra": 1})


if __name__ == "__main__":
    unittest.main()
