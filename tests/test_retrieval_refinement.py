"""Regression checks for route selection and source coverage after facet ranking."""

import json
import tempfile
import unittest
from pathlib import Path

from dalel.retrieval import LegalIndex, build_index
from dalel.search_refinement import _attendance_candidate, attendance_topic, question_parts


def article(act, number, title, text):
    return {
        "act_id": act,
        "doc_id": f"{act}:{number}",
        "article": number,
        "act_title_ru": f"{act} туралы заң",
        "title": title,
        "text": text,
        "repealed_article": False,
        "act_status": "in_force",
        "valid_from": None,
        "valid_until": None,
    }


class MultipartTests(unittest.TestCase):
    def test_detects_two_actual_requests(self):
        self.assertFalse(question_parts("Ата-ана және балалар."))
        self.assertFalse(question_parts("Еңбек шартын қалай жасайды?"))
        self.assertEqual(len(question_parts("Жарнаға кім жауапты және төлемнің мөлшері қандай?")), 2)
        self.assertEqual(
            question_parts("Жаңа жұмысқа тұрдым. Шартты кім бекітеді? Демалыс қашан беріледі?"),
            ["Шартты кім бекітеді", "Демалыс қашан беріледі"],
        )

    def test_personal_visit_requires_person_motion_and_obligation(self):
        self.assertEqual(attendance_topic("Төлемді істеуге екеуміз де келуіміз қажет пе?"), ["төлемді", "істеуге"])
        for query in ("Өзім хабарлама жазуым керек пе?", "Дүкенге баруым керек пе?", "Ауылға бірге келеміз бе?"):
            self.assertEqual(attendance_topic(query), [])

    def test_personal_visit_needs_same_subject_and_actor_rule_in_the_passage(self):
        rows = [
            article("A", "1", "Сынақты тапсыру", "Сынақты тапсыру оқушының тікелей қатысуымен өтеді."),
            article("B", "2", "Марапат", "Марапат иегерінің тікелей қатысуымен табысталады."),
            article("C", "3", "Сынақты тапсыру", "Сынақты тапсыру туралы хабарлама электрондық түрде келуі мүмкін."),
        ]
        with tempfile.TemporaryDirectory() as temp:
            raw, db = Path(temp) / "input.jsonl", Path(temp) / "index.sqlite3"
            raw.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in rows), encoding="utf-8")
            build_index(raw, db)
            with LegalIndex(db) as index:
                q = "Сынақты тапсыруға өзім баруым керек пе?"
                found = _attendance_candidate(index, attendance_topic(q))
                self.assertEqual(found.doc_id, "A:1")
                self.assertEqual(found.text, index.article(found.doc_id).text[found.start:found.end])
                self.assertIsNone(_attendance_candidate(index, ["дәрігерге"]))

    def test_global_and_different_act_evidence_survive(self):
        rows = [
            article("Q001", "7", "Жазылу", "Клубқа жазылу үшін өтініш ресепшнге беріледі."),
            article("R002", "42", "Жолақы", "Жолақы құны 150 теңге. Төлем сапар басталған кезде алынады."),
            article("Q001", "11", "Комиссия", "Клубтың комиссиясы өтініштер журналын дербес жүргізеді."),
            article("T003", "3", "Жеткізу", "Жеткізу құны салмаққа байланысты болады."),
        ]
        with tempfile.TemporaryDirectory() as temp:
            raw, db = Path(temp) / "input.jsonl", Path(temp) / "index.sqlite3"
            raw.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in rows), encoding="utf-8")
            build_index(raw, db)
            with LegalIndex(db) as ix:
                question = "Клубқа жазылу үшін өтінішті қайда беремін? Жолақы құны қанша теңге?"
                result = ix.search(question)
                self.assertTrue({"Q001:7", "R002:42"} <= {p.doc_id for p in result[:5]})
                self.assertEqual(len(result), len({p.doc_id for p in result}))
                self.assertEqual(result[:3], ix.search(question, limit=3))
                self.assertEqual(result[:1], ix.search(question, limit=1))
                self.assertEqual([p.score for p in result], sorted((p.score for p in result), reverse=True))
                for passage in result:
                    self.assertEqual(
                        ix.article(passage.doc_id).text[passage.start : passage.end], passage.text
                    )
                explicit = ix.search("R002:42 туралы не айтады? Клубқа кім кіреді?")
                self.assertEqual(explicit[0].doc_id, "R002:42")
                # Generic interrogatives alone can have no useful content stems.
                ix.search("Қалай болады ма? Оның қалай болады?")
