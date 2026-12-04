import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier

from dalel.retrieval import IndexError, LegalIndex, build_index


def article(doc_id, title, text, *, status="in_force", repealed=False, since=None, until=None):
    act, _, number = doc_id.partition(":")
    return {
        "doc_id": doc_id,
        "act_id": act,
        "act_title_ru": "Тестовый закон " + act,
        "article": number,
        "title": title,
        "text": text,
        "act_status": status,
        "repealed_article": repealed,
        "valid_from": since,
        "valid_until": until,
    }


class RetrievalTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        path = Path(self.tmp.name)
        self.corpus, self.db = path / "corpus.jsonl", path / "search.sqlite3"
        common = "Жәрдемақы беріледі. Төлем көмек алушыға тиесілі."
        rows = [
            article("A000:1", "Отбасы", common, since="2024-01-01"),
            article("B000:1", "Отбасы", common, status="repealed", since="2000-01-01", until="2024-01-01"),
            article(
                "A000:2",
                "Құжат",
                "Куәлікті алу үшін органға өтініш жіберіледі. Осы Заңның 3-бабында мерзімі көрсетілген.",
            ),
            article("A000:3", "Мерзім", "Өтініш берілген соң құжат бес күн ішінде әзірленеді."),
            article("A000:4", "Ескерту", "", repealed=True),
            article(
                "A000:5",
                "Өнеркәсіп",
                "өңдеу керек. " * 75 + "🌱\0 o\u0308нер ауылшаруашылық өндіріс. " + "өңдеу керек. " * 75,
            ),
            article("A000:6", "Сессия", "Студент емтиханнан өте алады. Нәтиже үш күн ішінде жарияланады."),
        ]
        self.corpus.write_text(
            "\n".join(json.dumps(row, ensure_ascii=False) for row in rows), encoding="utf-8"
        )
        build_index(self.corpus, self.db)
        self.index = LegalIndex(self.db)
        self.addCleanup(self.index.close)

    def test_quote_lookup_keeps_duplicate_editions_and_separates_near_matches(self):
        quote = "Төлем көмек алушыға тиесілі."
        self.assertEqual(self.index.quote_candidates(quote, limit=1), (["A000:1"], 2))
        self.assertEqual(self.index.quote_candidates(quote, offset=1, limit=1), (["B000:1"], 2))
        candidates, exact = self.index.quote_candidates(quote.replace("көмек", "басқа"))
        self.assertEqual(exact, 0)
        self.assertIn("A000:1", candidates)
        self.assertEqual(self.index.quote_candidates("жұлдызаралық бөтен галактика"), ([], 0))

    def test_grounds_window_reselects_an_original_span_without_changing_the_ranking(self):
        from dalel.search_refinement import grounds_topic

        header = "Лицензияны тоқтатуға мыналар негіздер болып табылады: 1) жалған өтініш; 2) алымның төленбеуі."
        body = header + " " + "Лицензияны тоқтату туралы шешім беріледі. " * 65
        corpus = self.corpus.with_name("grounds.jsonl")
        corpus.write_text(json.dumps(article("G:9", "Лицензия", body), ensure_ascii=False), encoding="utf-8")
        db = self.db.with_name("grounds.sqlite3")
        build_index(corpus, db)
        with LegalIndex(db) as index:
            aid = index._id_to_num["G:9"]
            later = index._passage(aid, index._first[aid] + 1, 0.68)
            for question in ("Лицензияны тоқтатудың негіздері қандай?", "Лицензияны токтатудын негиздери кандай?"):
                actual = index._grounds_window(later, grounds_topic(question))
                self.assertEqual((actual.doc_id, actual.score), (later.doc_id, later.score))
                self.assertEqual(actual.text, body[actual.start:actual.end])
                self.assertIn(header, actual.text)
            unrelated = grounds_topic("Жәрдемақы төлеудің негіздері қандай?")
            self.assertEqual(index._grounds_window(later, unrelated), later)

    def test_originals_colliding_numbers_and_pagination(self):
        current = self.index.article("A000:1")
        old = self.index.article("B000:1")
        self.assertEqual(current.text, old.text)
        self.assertEqual(old.valid_until, "2024-01-01")
        self.assertIsNone(current.valid_until)
        self.assertIsNone(self.index.article("missing"))
        all_docs = self.index.catalog()
        self.assertEqual(self.index.catalog(limit=3) + self.index.catalog(offset=3), all_docs)
        self.assertEqual(self.index.catalog("B000:1")[0].doc_id, "B000:1")
        self.assertTrue(self.index.catalog("жәрдемақы"))
        self.assertTrue(self.index.article("A000:4").repealed_article)
        self.assertEqual(self.index.search("A000:4"), [])
        self.assertEqual(self.index.search("B000:999"), [])
        self.assertEqual(self.index.catalog("###"), [])
        self.assertEqual(self.index.catalog(offset=100), [])

    def test_catalog_filters_count_all_rows_before_paging(self):
        for query in ("", "жәрдемақы", "A000:4", "###"):
            complete = self.index.catalog(query, limit=100)
            for status in ("all", "active", "repealed"):
                expected = [a for a in complete if status == "all"
                            or status == "active" and a.act_status == "in_force" and not a.repealed_article
                            or status == "repealed" and (a.act_status == "repealed" or a.repealed_article)]
                for offset in (0, 1, 100):
                    rows, total, acts = self.index.catalog_page(query, status=status, offset=offset, limit=1)
                    self.assertEqual(rows, expected[offset:offset+1])
                    self.assertEqual((total, acts), (len(expected), len({a.act_id for a in expected})))
        with self.assertRaises(ValueError):
            self.index.catalog_page("", status="unknown", offset=0, limit=1)

    def test_modes_ranges_and_repeated_text(self):
        for mode in ("B", "C"):
            result = self.index.search("ауылшаруашылық өндіріс", mode=mode)
            self.assertEqual(result[0].doc_id, "A000:5")
            self.assertGreater(result[0].start, 0)
            for p in result:
                self.assertEqual(self.index.article(p.doc_id).text[p.start : p.end], p.text)
                self.assertTrue(p.chunk_id.startswith(p.doc_id + "#"))
            self.assertIn("o\u0308нер", result[0].text)
            self.assertEqual(self.index.search("  ;!? ", mode=mode), [])
        self.assertEqual(self.index.search("aýyl!", limit=0), [])
        with self.assertRaises(ValueError):
            self.index.search("question", mode="A")
        with self.assertRaises(ValueError):
            self.index.catalog(offset=-1)

    def test_latin_keyboard_and_surface_typo(self):
        for query in ("järdemaqy", "жардемакы", "жәрдемақыы"):
            self.assertEqual(self.index.search(query)[0].doc_id, "A000:1")
        self.assertEqual(self.index.search("Kunstwortunbekannt"), [])

    def test_temporal_and_exact_ids(self):
        self.assertEqual(self.index.search("жәрдемақы")[0].doc_id, "A000:1")
        self.assertEqual(self.index.search("2005-01-01 жәрдемақы")[0].doc_id, "B000:1")
        self.assertEqual(
            [p.doc_id for p in self.index.search("B000:1 және A000:1")[:2]], ["B000:1", "A000:1"]
        )

    def test_compound_requests_and_reference(self):
        requests = [
            ("Куәлікті алу үшін өтініш қалай жіберіледі? Құжат қашан әзірленеді?", {"A000:2", "A000:3"}),
            ("Студенттің емтихан нәтижесі қашан жарияланады? Жәрдемақы кімге тиесілі?", {"A000:1", "A000:6"}),
        ]
        for text, expected in requests:
            self.assertTrue(expected.issubset({p.doc_id for p in self.index.search(text, limit=5)}))
        # A newly built index links by retrieved text across unrelated synthetic article numbers.
        self.assertIn(
            "A000:3", [p.doc_id for p in self.index.search("Куәлікті қалай аламын? Кімге жіберіледі?")]
        )

    def test_threaded_readers_share_index(self):
        gate = Barrier(4)

        def read(_):
            gate.wait(timeout=10)
            modes = []
            for mode in ("C", "B"):
                p = self.index.search("жәрдемақы", mode=mode)[0]
                modes.append(
                    (
                        p.doc_id,
                        p.text,
                        self.index.article(p.doc_id).title,
                        len(self.index.catalog("жәрдемақы")),
                    )
                )
            return modes

        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(read, range(4)))
        self.assertEqual(len({tuple(row) for row in results}), 1)

    def test_input_failure_preserves_published_snapshot_and_rejects_corruption(self):
        before = self.db.read_bytes()
        self.corpus.write_text('{"bad":true}', encoding="utf-8")
        with self.assertRaises((KeyError, ValueError)):
            build_index(self.corpus, self.db)
        self.assertEqual(before, self.db.read_bytes())
        self.assertFalse(list(self.db.parent.glob("*.building")))
        bad = self.db.with_name("bad.sqlite3")
        bad.write_bytes(b"not a SQLite database")
        with self.assertRaises(IndexError):
            LegalIndex(bad)
        bad.write_bytes(before)
        with closing(sqlite3.connect(bad)) as conn:
            conn.execute("UPDATE meta SET value='incompatible' WHERE key='version'")
            conn.commit()
        with self.assertRaisesRegex(IndexError, "version"):
            LegalIndex(bad)
