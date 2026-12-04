"""Unit fixtures and an opt-in integration check against the real local corpus."""

import os
import unittest
from dataclasses import replace

from dalel.contracts import Article
from dalel.references import article_references
from dalel.retrieval import LegalIndex


def source(number, text="", *, act="K123", title="Учебный кодекс", **metadata):
    return Article(
        doc_id=f"{act}:{number}",
        act_id=act,
        act_title_ru=title,
        article=number,
        title=f"Source {number}",
        text=text,
        act_status=metadata.get("status", "in_force"),
        repealed_article=metadata.get("repealed", False),
        valid_from=None,
        valid_until=None,
    )


class ArticleLookup:
    def __init__(self, *articles):
        self.docs = {a.doc_id: a for a in articles}
        self.lookups = []

    def article(self, doc_id):
        self.lookups.append(doc_id)
        return self.docs.get(doc_id)


class ReferenceTests(unittest.TestCase):
    def test_same_act_repeats_keep_original_spans_and_target_metadata(self):
        phrase = "осы Кодекстің 109-бабында"
        text = (
            f"🌱 c\u0308анын: {phrase}, сыртта. {phrase} белгіленген. Осы Кодекстің 44‑2-бабының 2-тармағы."
        )
        origin = source("85", text)
        index = ArticleLookup(
            source("109", status="repealed", repealed=True), source("109", act="K999"), source("44-2")
        )
        refs = article_references(index, origin)
        self.assertEqual([r["target_doc_id"] for r in refs], ["K123:109", "K123:109", "K123:44-2"])
        self.assertEqual(refs[0]["source_start"], text.index(phrase))
        self.assertEqual(refs[1]["source_start"], text.index(phrase, refs[0]["source_end"]))
        self.assertEqual(refs[0]["target_title"], "Source 109")
        self.assertEqual(refs[0]["target_act_status"], "repealed")
        self.assertTrue(refs[0]["target_repealed_article"])
        self.assertEqual(index.lookups, ["K123:109", "K123:44-2"])
        for r in refs:
            self.assertEqual(r["mention"], text[r["source_start"] : r["source_end"]])

    def test_excludes_other_acts_ambiguous_ranges_lists_and_missing_targets(self):
        text = (
            "ҚР Азаматтық кодексінің 4-бабына сәйкес, 5-бапта және басқа Заңның 6-бабында. "
            "Осы Кодекстің 5, 6 және 7-баптарында. Осы Кодекстің 5–7-баптарында. "
            "Осы Кодекстің 5-7-баптарында. Осы Кодекстің 5-бабынан 7-бабына дейін. "
            "Осы Кодекстің 5-бабы мен 7-бабы. Осы Кодекстің 5-бабы – 7-бабы. "
            "Осы Кодекстің 51-тармағына сай. Осы Заңның 5-бабында. Осы Кодекстің 99-бабына сай. "
            "Статьи 5-7 настоящего Кодекса. Статьи 5, 6 и 7 настоящего Кодекса. "
            "Осы Кодекстің 5-бабынан бастап осы Кодекстің 7-бабына дейін. Со статьи 5 по статью 7 настоящего Кодекса. "
            "Налоговый кодекс, статья 7. По статье 7 и статье 9 настоящего Кодекса. "
        )
        index = ArticleLookup(
            *(source(n) for n in ["4", "5", "6", "7", "9", "5-7"]), source("99", act="K888")
        )
        self.assertEqual(article_references(index, source("1", text)), [])

    def test_safe_explicit_russian_and_law_forms(self):
        text = "Осы Заңның 8-бабында. По статье 9 настоящего Закона. Статья 12-1 настоящего Закона."
        refs = article_references(
            ArticleLookup(*(source(n, act="Z123", title="О защите") for n in ["8", "9", "12-1"])),
            source("1", text, act="Z123", title="О защите"),
        )
        self.assertEqual([r["target_doc_id"] for r in refs], ["Z123:8", "Z123:9", "Z123:12-1"])

    def test_quoted_foreign_act_and_empty_text(self):
        text = "Құжатта «мәтін «термин» осы Кодекстің 4-бабы» делінген. “Осы Кодекстің 4-бабы”. Осы Кодекстің 5-бабына сәйкес."
        index = ArticleLookup(source("4"), source("5"))
        self.assertEqual(
            [r["target_doc_id"] for r in article_references(index, source("9", text))], ["K123:5"]
        )
        self.assertEqual(article_references(index, source("9")), [])
        self.assertEqual(
            article_references(index, source("9", text, title="Конституция Республики Казахстан")), []
        )

    def test_rejects_mismatched_lookup_responses(self):
        index = ArticleLookup()
        for wrong in [source("4", act="K999"), replace(source("4"), article="5")]:
            index.docs["K123:4"] = wrong
            self.assertEqual(article_references(index, source("7", "Осы Кодекстің 4-бабына сәйкес.")), [])


@unittest.skipUnless(os.environ.get("DALEL_REFERENCE_TEST_INDEX"), "full local corpus index is optional")
class PartnerCorpusReferenceTests(unittest.TestCase):
    def test_full_snapshot_and_labour_code_85(self):
        with LegalIndex(os.environ["DALEL_REFERENCE_TEST_INDEX"]) as ix:
            refs = article_references(ix, ix.article("K1500000414:85"))
            self.assertEqual([r["target_doc_id"].split(":")[1] for r in refs], ["84", "86", "109", "84"])
            self.assertEqual((refs[2]["source_start"], refs[2]["source_end"]), (616, 641))
            self.assertEqual(refs[2]["mention"], "осы Кодекстің 109-бабында")
            offset = 0
            checked = linked = articles_with_links = 0
            unique = set()
            while page := ix.catalog(offset=offset, limit=200):
                offset += len(page)
                for summary in page:
                    full = ix.article(summary.doc_id)
                    checked += 1
                    refs = article_references(ix, full)
                    articles_with_links += bool(refs)
                    previous = 0
                    for r in refs:
                        self.assertGreaterEqual(r["source_start"], previous)
                        self.assertGreater(r["source_end"], r["source_start"])
                        previous = r["source_end"]
                        self.assertEqual(r["mention"], full.text[r["source_start"] : r["source_end"]])
                        target = ix.article(r["target_doc_id"])
                        self.assertEqual(target.act_id, full.act_id)
                        self.assertEqual(target.title, r["target_title"])
                        self.assertEqual(target.act_status, r["target_act_status"])
                        self.assertEqual(target.repealed_article, r["target_repealed_article"])
                        linked += 1
                        unique.add(target.doc_id)
            self.assertEqual(checked, 12277)
            self.assertGreater(linked, 0)
            print(
                f"Audited {checked} source articles, {articles_with_links} with {linked} mentions to {len(unique)} distinct targets."
            )
