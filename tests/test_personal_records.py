import unittest

from dalel.personal_records import asks_for_record_id, record_sections


class PersonalIdentifierRequests(unittest.TestCase):
    def test_direct_lookup(self):
        for question in (
            "Авиабилетімнің нөмірі қандай?",
            "Менің өтінішімнің тіркеу кодын айтып беріңіз.",
            "Қонақүйдегі брондау нөмірім қандай?",
            "Назовите номер моего страхового полиса.",
            "Какой у меня номер заявки?",
            "What is my booking reference?",
            "Қонақтың жеке бронь нөмірі қандай?",
            "Дананың авиабилетінің нөмірі қандай?",
            "What is their policy number?",
        ):
            with self.subTest(question=question):
                self.assertTrue(asks_for_record_id(question))

    def test_legal_questions_and_user_supplied_facts(self):
        for question in (
            "Билетімнің нөмірін қайдан табуға болады?",
            "Менің өтінішіме нөмір беруге міндетті ме?",
            "Кодекс бойынша өтініш қанша күнде тіркеледі?",
            "Мой номер заявки 734. Как обжаловать отказ?",
            "Обязан ли работодатель указать номер моего договора?",
            "Какая статья определяет, где указан номер моего полиса?",
            "Какой номер статьи регулирует мой договор?",
            "Как найти номер моего полиса?",
            "What should I do if I lose my booking reference?",
            "Менің өтінішім бойынша қандай кодекске жүгіну керек?",
            "Мой номер заявки указан в письме, какая положена выплата?",
            "Келушінің жеке бронь нөмірі қандай форматта беріледі?",
            "Қызметкердің еңбек шартының нөмірі қандай болуы керек?",
            "Какой формат должен иметь номер его полиса?",
        ):
            with self.subTest(question=question):
                self.assertFalse(asks_for_record_id(question))

    def test_preserves_a_second_question_in_the_same_sentence(self):
        joint = "Авиабилетімнің нөмірі қандай және жолаушының қандай құқықтары бар?"
        self.assertEqual(record_sections([joint]), ["Авиабилетімнің нөмірі қандай", "жолаушының қандай құқықтары бар?"])
