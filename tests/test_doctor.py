import io
import json
import unittest
from unittest.mock import patch

from dalel.doctor import inspect_models


class DoctorTests(unittest.TestCase):
    def test_pins_exact_pulled_model(self):
        body = {"models": [{"name": "qwen3:8b", "digest": "test-digest"}]}
        with patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())):
            model = inspect_models("http://localhost:11434", "qwen3:8b")
        self.assertEqual(model, {"ok": True, "model": "qwen3:8b", "digest": "test-digest"})

    def test_missing_model_and_offline_server_are_distinct(self):
        with patch("urllib.request.urlopen", return_value=io.BytesIO(b'{"models":[]}')):
            missing = inspect_models("http://localhost:11434", "qwen3:8b")
        with patch("urllib.request.urlopen", side_effect=OSError("offline")):
            offline = inspect_models("http://localhost:11434", "qwen3:8b")
        self.assertFalse(missing["ok"])
        self.assertEqual(offline["error"], "offline")
