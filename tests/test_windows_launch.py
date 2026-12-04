import hashlib
import json
import os
import sqlite3
import socket
import threading
import time
import tempfile
import unittest
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import patch

from dalel import windows
from dalel.ollama import Ollama


class WindowsLaunchTests(unittest.TestCase):
    def test_verifies_actual_index_rows_even_when_the_metadata_digest_matches(self):
        row = dict(doc_id="TEST:1", act_id="TEST", article="1", title="Тақырып", text="Мәтін", act_title_ru="Тест",
                   act_status="in_force", repealed_article=False, valid_from=None, valid_until=None)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            corpus, db = root / "corpus.jsonl", root / "index.sqlite3"
            corpus.write_text(json.dumps(row, ensure_ascii=False) + "\n", encoding="utf-8")
            windows.build_index(corpus, db)
            checksum = windows.digest(corpus)
            with patch.object(windows, "FILES", [("corpus", "corpus.jsonl", checksum)]), \
                    patch.object(windows, "SNAPSHOT", "custom:" + checksum):
                with windows.LegalIndex(db) as index:
                    windows.check_index(index, corpus)
                conn = sqlite3.connect(db)
                with conn:
                    conn.execute("UPDATE articles SET text='Иное содержание'")
                conn.close()
                with windows.LegalIndex(db) as index, self.assertRaisesRegex(ValueError, "TEST:1"):
                    windows.check_index(index, corpus)

    def test_pinned_manifest_rejects_same_size_damage_and_missing_blobs(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Path(tmp)
            blobs = store / "blobs"
            blobs.mkdir()
            def put(content):
                key = hashlib.sha256(content).hexdigest()
                (blobs / ("sha256-" + key)).write_bytes(content)
                return {"size": len(content), "digest": "sha256:" + key}
            weights = put(b"weights")
            manifest = put(json.dumps({"config": put(b"config"), "layers": [weights]}).encode())
            with patch.object(windows, "MODEL_DIGEST", manifest["digest"][7:]):
                windows.check_weight_files(store)
                blob = blobs / weights["digest"].replace(":", "-")
                blob.write_bytes(b"damaged")
                with self.assertRaisesRegex(ValueError, "damaged Ollama blob"):
                    windows.check_weight_files(store)
                blob.unlink()
                with self.assertRaisesRegex(ValueError, "damaged Ollama blob"):
                    windows.check_weight_files(store)

    def test_existing_ollama_is_checked_without_starting_or_stopping_it(self):
        with patch.object(windows, "listening", return_value=True), \
                patch.object(Ollama, "weight_digest", return_value=windows.MODEL_DIGEST) as verify, \
                patch("subprocess.Popen") as popen:
            with windows.local_model("http://127.0.0.1:11434", Path(".")) as model:
                self.assertEqual(model.model, windows.DEFAULT_MODEL)
            verify.assert_called_once()
            popen.assert_not_called()

    def test_cold_ollama_validation_retries_a_transient_timeout(self):
        with patch.object(windows, "listening", return_value=True), patch("time.sleep"), \
                patch.object(Ollama, "weight_digest", side_effect=[
                    windows.ServiceError("model_timeout", "busy starting", 504), windows.MODEL_DIGEST,
                ]) as check:
            with windows.local_model("http://127.0.0.1:11434", Path(".")):
                pass
            self.assertEqual(check.call_count, 2)

    def test_cpu_keeps_generation_parameters_and_explicitly_disables_gpu(self):
        params = []
        for cpu in ("0", "1"):
            with patch.dict(os.environ, {"DALEL_CPU_ONLY": cpu}), patch.object(Ollama, "_check_local_weights"), \
                    patch.object(Ollama, "_request", return_value={"done": True, "message": {"content": "Иә."}}) as send:
                Ollama().generate([])
                params.append(dict(send.call_args.args[1]["options"]))
        self.assertEqual(params[1].pop("num_gpu"), 0)
        self.assertEqual(params[0], params[1])

    def test_shutdown_releases_an_idle_client_before_the_http_timeout(self):
        reading = threading.Event()

        class IdleHandler(BaseHTTPRequestHandler):
            timeout = 15

            def handle(self):
                reading.set()
                super().handle()

            def log_message(self, *args):
                pass

        with windows.WindowsLocalServer(("127.0.0.1", 0), IdleHandler) as server:
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                with socket.create_connection(server.server_address) as client:
                    client.sendall(b"GET / HT")
                    self.assertTrue(reading.wait(2))
                    start = time.monotonic()
                    server.shutdown()
                    server.server_close()
                    self.assertLess(time.monotonic() - start, 3)
            finally:
                server.shutdown()
                worker.join()

    def test_shutdown_notifies_an_inflight_api_request_while_the_client_is_still_open(self):
        entered, aborted = threading.Event(), threading.Event()

        class Model:
            @contextmanager
            def client_connection(self, disconnected):
                self.disconnected = disconnected
                yield

        model = Model()

        class BusyApp:
            service = SimpleNamespace(model=model)

            def api(self, *args):
                entered.set()
                deadline = time.monotonic() + 5
                while not model.disconnected() and time.monotonic() < deadline:
                    time.sleep(.02)
                if model.disconnected():
                    aborted.set()
                return {}

        with windows.WindowsLocalServer(("127.0.0.1", 0), windows.handler_for(BusyApp())) as server:
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                with socket.create_connection(server.server_address) as client:
                    client.sendall(b"GET /api/v1/health HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
                    self.assertTrue(entered.wait(2))
                    server.shutdown()
                    server.server_close()
                    self.assertTrue(aborted.is_set())
            finally:
                server.shutdown()
                worker.join()

    def test_missing_frontend_asset_is_named(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp)
            (dist / "index.html").write_text('<script src="./assets/missing.js"></script>', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "missing.js"):
                windows.check_ui(dist)
