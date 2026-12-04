import json
import unittest
from dataclasses import asdict
from pathlib import Path
from tempfile import TemporaryDirectory

from dalel.contracts import Answer, Article, Claim, Evidence, Passage, SNAPSHOT, evidence_for
from dalel.prepare import prepare


class FoundationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = Path(__file__).resolve().parents[1] / "contracts" / "examples.json"
        cls.example = json.loads(path.read_text(encoding="utf-8"))

    def test_example_matches_shared_types_and_source(self):
        article = Article(**self.example["article"])
        passage = Passage(**self.example["search"]["items"][0])
        wire = self.example["answer"]
        claims = [Claim(**{**row, "evidence": [Evidence(**span) for span in row["evidence"]]}) for row in wire["claims"]]
        response = Answer(**{**wire, "claims": claims})
        self.assertEqual(asdict(response), wire)
        self.assertEqual(response.snapshot, SNAPSHOT)
        self.assertEqual(evidence_for(article, passage, 0, len(article.text)), claims[0].evidence[0])

    def test_refuses_unsubmitted_text(self):
        article = Article(**self.example["article"])
        passage = Passage(**{**self.example["search"]["items"][0], "text": "changed"})
        with self.assertRaises(ValueError):
            evidence_for(article, passage, 0, 1)

    def test_offline_missing_data_is_visible(self):
        with TemporaryDirectory() as directory, self.assertRaises(ValueError):
            prepare(Path(directory), offline=True)
