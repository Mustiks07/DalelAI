"""Portable jury scorecard built from a labelled diagnostic run (fixtures only)."""

from copy import deepcopy
import json
import re
import shutil
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from evaluation import scorecard

from .scorecard_demo import HTML_QUESTION, LABEL, MALFORMED_ID, build_run

ROOT = Path(__file__).resolve().parents[2]
PAYLOAD = re.compile(r'<script type=application/json id=scorecard-data>(.*?)</script>', re.S)


def payload(page: str) -> dict:
    return json.loads(PAYLOAD.search(page).group(1))


class ScorecardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = TemporaryDirectory()
        cls.base = Path(cls.tmp.name)
        cls.run_dir = build_run(cls.base)
        cls.html, cls.state = scorecard.build(cls.run_dir, cls.base / "card.html", label=LABEL)
        cls.page = cls.html.read_text(encoding="utf-8")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_diagnostic_and_incomplete_labels(self):
        self.assertFalse(self.state["official"])
        self.assertIn(LABEL, self.state["diagnostic"])
        self.assertTrue(any("не закреплён" in x for x in self.state["diagnostic"]))
        self.assertTrue(any("режим B не запускался" in x for x in self.state["incomplete"]))
        self.assertTrue(any("режим C" in x and "7/8" in x for x in self.state["incomplete"]))
        self.assertIn("ДИАГНОСТИКА", self.page)
        self.assertIn("НЕПОЛНЫЙ НАБОР", self.page)
        self.assertNotIn("ОФИЦИАЛЬНЫЙ ПРОГОН", self.page)

    def test_html_special_characters_stay_text(self):
        self.assertNotIn("<script>alert(1)</script>", self.page)
        self.assertNotIn("<b>уақыты</b>", self.page)
        self.assertEqual(self.page.count("<script"), 2)  # data block and the page script
        data = payload(self.page)
        q = next(x for x in data["questions"] if x["id"] == "D-004")
        self.assertEqual(q["question"], HTML_QUESTION)
        self.assertIn(HTML_QUESTION, q["modes"]["C"]["row"]["answer"])

    def test_absent_mode_has_no_measurements(self):
        data = payload(self.page)
        self.assertEqual(data["modes_present"], ["A", "C"])
        self.assertTrue(all("B" not in q["modes"] for q in data["questions"]))
        metrics = self.page[self.page.index('id=metrics'):self.page.index('id=errors')]
        b_rows = re.findall(r"<tr[^>]*><th scope=row>B</th>(.*?)</tr>", metrics)
        self.assertTrue(b_rows)
        self.assertTrue(all("не запускался" in row and not re.search(r"\d\.\d{3}", row) for row in b_rows))

    def test_rejected_row_shows_validator_reason_and_raw_line(self):
        q = next(x for x in payload(self.page)["questions"] if x["id"] == MALFORMED_ID)
        self.assertEqual(q["modes"]["C"]["state"], "rejected")
        self.assertEqual(q["modes"]["C"]["reasons"][0]["code"], "wrong_type")
        self.assertIn('"citations": "X:', q["modes"]["C"]["reasons"][0]["raw"])
        self.assertEqual(q["modes"]["A"]["state"], "accepted")
        self.assertIn(f'href="#q={MALFORMED_ID}"', self.page)

    def test_numbers_come_from_report_json_unchanged(self):
        with TemporaryDirectory() as tmp:
            run = Path(tmp) / "run"
            shutil.copytree(self.run_dir, run)
            path = run / "report" / "report.json"
            report = json.loads(path.read_text(encoding="utf-8"))
            report["official"]["C"]["MACRO"].update(token_f1=0.4242, judge_correctness=0.825, judge_faithfulness=0.916)
            report["official"]["C"]["complex"]["mrr@10"] = 0.6789
            report["supplementary"]["C"]["pairs"]["all"]["stable"] = {"numerator": 37, "denominator": 61, "value": 37 / 61}
            path.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
            page = scorecard.build(run, Path(tmp) / "x.html")[0].read_text(encoding="utf-8")
        self.assertIn("0.424", page)
        self.assertIn("0.825", page)
        self.assertIn("0.916", page)
        self.assertIn("0.679", page)
        self.assertIn("<strong>37/61</strong>", page)

    def test_provenance_and_portability(self):
        self.assertIn("Content-Security-Policy", self.page)
        self.assertNotRegex(self.page, r'(src|href)="(https?:|//)')
        self.assertNotIn(str(self.base), self.page)
        self.assertNotIn(str(self.base).replace("\\", "/"), self.page)
        for name in ("manifest.json", "report/report.json", "mode-A/predictions.jsonl", "mode-C/predictions.jsonl"):
            self.assertIn(f"<code>{name}</code>", self.page)
        self.assertIn("diag-fixture-model", self.page)
        self.assertIn("Самотест пар", self.page)

    def test_without_report_there_are_no_metrics(self):
        with TemporaryDirectory() as tmp:
            run = build_run(Path(tmp), modes=("A",), make_report=False)
            target, state = scorecard.build(run, Path(tmp) / "x.html")
            page = target.read_text(encoding="utf-8")
        self.assertTrue(any("report/report.json отсутствует" in x for x in state["incomplete"]))
        self.assertIn("Метрик нет", page)
        self.assertNotRegex(page[page.index("id=metrics"):page.index("id=errors")], r"\d\.\d{3}")

    def test_official_label_requires_every_condition(self):
        shared = {"product_sha": "a" * 40, "product_dirty_diff": None, "model_digest": "d"}
        ids = [str(i) for i in range(122)]
        gold = {"sha256": scorecard.OFFICIAL_GOLD_SHA256, "official": True}
        data = {"report": {"kit": {"pinned": True, "revision": scorecard.REVISION, "files": scorecard.KIT_FILES},
                           "gold": gold, "generation_evidence": {m: {"generation": True} for m in "ABC"},
                           "official": {m: {"MACRO": {"token_f1": 0.0}} for m in "ABC"},
                           "validation": {m: {"ok": True, "accepted": 122, "expected": 122} for m in "ABC"}},
                "manifest": {"shared_config": shared}, "gold_state": gold, "order": ids,
                "modes": {m: {"entry": {"status": "complete"}, "stored": dict.fromkeys(ids), "broken": []}
                          for m in "ABC"}}
        self.assertTrue(scorecard.status(data)["official"])
        for path in (("report","generation_evidence","B"), ("report","validation","C"),
                     ("report","validation","A","accepted"), ("report","official","C","MACRO"),
                     ("report","gold","sha256"), ("report","kit","files"), ("modes","B"),
                     ("gold_state","sha256"), ("modes","A","stored","1")):
            with self.subTest(missing=path):
                candidate = deepcopy(data)
                parent = candidate
                for key in path[:-1]:
                    parent = parent[key]
                del parent[path[-1]]
                self.assertFalse(scorecard.status(candidate)["official"])

    def test_run_mode_without_metrics_is_distinct_from_absent_mode(self):
        with TemporaryDirectory() as tmp:
            run = Path(tmp) / "run"
            shutil.copytree(self.run_dir, run)
            path = run / "report" / "report.json"
            report = json.loads(path.read_text(encoding="utf8"))
            del report["official"]["C"]
            path.write_text(json.dumps(report, ensure_ascii=False), encoding="utf8")
            card, state = scorecard.build(run, Path(tmp) / "x.html")
            page = card.read_text(encoding="utf8")
        macro = page[page.index("<h3>MACRO"):page.index("<h3>simple")]
        self.assertRegex(macro, r"B</th><td[^>]*>режим не запускался")
        self.assertRegex(macro, r"C</th><td[^>]*>в report.json нет этой группы")
        self.assertFalse(state["official"])

    def test_changed_prediction_after_scoring_is_not_shown_as_accepted(self):
        with TemporaryDirectory() as tmp:
            run = Path(tmp) / "run"
            shutil.copytree(self.run_dir, run)
            path = run / "mode-A" / "predictions.jsonl"
            rows = [json.loads(line) for line in path.read_text(encoding="utf8").splitlines()]
            rows[0]["answer"] = "changed after scoring"
            path.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf8")
            card, state = scorecard.build(run, Path(tmp) / "card.html")
            page = card.read_text(encoding="utf8")
        self.assertTrue(any("расходятся" in reason for reason in state["incomplete"]))
        row = next(q for q in payload(page)["questions"] if q["id"] == rows[0]["id"])
        self.assertEqual(row["modes"]["A"]["state"], "changed")

    def test_latest_and_errors(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("20261201T000000Z-a", "20261205T000000Z-b"):
                (root / name).mkdir()
                (root / name / "manifest.json").write_text("{}", encoding="utf-8")
            self.assertEqual(scorecard.latest_run(root).name, "20261205T000000Z-b")
            self.assertEqual(scorecard.main(["--run", str(root / "nothing")]), 2)

    def test_script_json_escaping(self):
        text = scorecard.json_for_script({"q": "</script><!--   & >"})
        self.assertNotIn("</", text)
        self.assertNotIn("<!--", text)
        self.assertEqual(json.loads(text)["q"], "</script><!--   & >")

    def test_committed_demo_is_labelled_diagnostic(self):
        page = (ROOT / "evaluation/demo/scorecard-diagnostic.html").read_text(encoding="utf-8")
        self.assertIn("ДИАГНОСТИКА", page)
        self.assertIn(LABEL, page)
        self.assertNotIn("ОФИЦИАЛЬНЫЙ ПРОГОН", page)


if __name__ == "__main__":
    unittest.main()
