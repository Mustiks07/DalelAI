"""Controlled transport and source fixtures. These are tests, not competition runs."""

import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from contextlib import nullcontext
from dataclasses import asdict, replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import Mock

from dalel.answer import AnswerService, blocks
from dalel.contracts import Article, ArticleSummary, Passage
from dalel.ollama import Ollama, ServiceError, local_url
from dalel.server import LocalServer, Trials, WebApp, handler_for
from run import read_questions, run_batch


class TestIndex:
    def __init__(self):
        texts = ["Атауы.\nБірінші негіз бар.", "Екінші негіз жеткілікті.", "Басқа тақырып."]
        self.articles = [Article(f"T:{i}", "T", "Test", str(i), "Тақырып", "in_force", False, None, None, t)
                         for i, t in enumerate(texts, 1)]
        self.passages = [Passage(a.doc_id, a.doc_id + "#0", 0, len(a.text), a.text, a.title,
                                 a.act_status, False, None, None, 1.0) for a in self.articles]
        self.searches = []

    def article(self, doc_id):
        return next((a for a in self.articles if a.doc_id == doc_id), None)

    def catalog(self, query="", *, offset=0, limit=20):
        return [ArticleSummary(**{k: v for k, v in asdict(a).items() if k != "text"})
                for a in self.articles[offset:offset + limit]]

    def search(self, q, *, mode="C", limit=10):
        self.searches.append((q, mode))
        return self.passages[:limit]


class TestModel:
    model = "test"

    def __init__(self, custom=None):
        self.custom = custom
        self.calls = []

    def slot(self):
        return nullcontext()

    def ready(self):
        return True

    def weight_digest(self):
        return "test-fixture-weights"

    def generate(self, messages, *, schema):
        self.calls.append((messages, schema))
        if self.custom:
            return self.custom(messages, schema)
        if "claims" not in schema["properties"]:
            return json.dumps({"answer": "Бақылау.", "abstain": False})
        context = json.loads(messages[-1]["content"])
        keys = {key for entry in context["sources"] for key in entry["units"]}
        result = []
        for i, part in enumerate(blocks(context["original_question"]), 1):
            key = ["s1.2", "s2.1"][i - 1]
            known = key in keys
            result.append({"section": i, "part": part, "text": "Бар." if known else "Дерек жетпейді.",
                           "status": "supported" if known else "missing", "refs": [key] if known else []})
        return json.dumps({"claims": result})


class AnswerTests(unittest.TestCase):
    def setUp(self):
        self.index, self.model = TestIndex(), TestModel()
        self.service = AnswerService(self.index, self.model)

    def test_complete_exact_offsets_and_identical_generation_modes(self):
        for mode in ("B", "C"):
            result = self.service.answer("Бірінші ме? Екінші ме?", mode)
            self.assertEqual((result.status, result.abstain, result.llm_calls), ("complete", False, 1))
            self.assertEqual(result.retrieved, ["T:1#0", "T:2#0", "T:3#0"])
            self.assertEqual(result.citations, ["T:1", "T:2"])
            e = result.claims[0].evidence[0]
            self.assertEqual(self.index.article(e.doc_id).text[e.start:e.end], "Бірінші негіз бар.")
        self.assertEqual(self.model.calls[0], self.model.calls[1])

    def test_empty_index_no_model_and_unverified_control_no_search(self):
        self.index.passages = []
        answer = self.service.answer("Жауап бар ма?")
        self.assertEqual((answer.status, answer.llm_calls, answer.abstain), ("insufficient", 0, True))
        control = self.service.answer("Қазақша?", "A")
        self.assertEqual((control.status, control.retrieved, control.citations), ("unverified", [], []))
        self.assertEqual(len(self.index.searches), 1)
        self.assertEqual(self.model.calls[0][0][-1]["content"], "Қазақша?")

    def test_private_identifier_in_a_compound_question_with_nonempty_retrieval(self):
        from dalel.personal_records import PERSONAL_RECORD_MISSING
        for mode in ("B", "C"):
            result = self.service.answer("Бірінші ме? Авиабилетімнің нөмірі қандай?", mode)
            self.assertTrue(result.retrieved)
            self.assertEqual((result.status, result.abstain), ("partial", False))
            self.assertEqual([c.status for c in result.claims], ["supported", "missing"])
            self.assertEqual(result.claims[1].text, PERSONAL_RECORD_MISSING)
            self.assertEqual(result.claims[1].evidence, [])
            self.assertEqual(result.citations, ["T:1"])

    def test_control_recognises_explicit_admission_without_treating_a_negative_answer_as_refusal(self):
        for body, expected in [("Жеке нөміріңізді білмеймін.", True), ("Жоқ, мұндай міндет жоқ.", False)]:
            self.model.custom = lambda *a: json.dumps({"answer": body, "abstain": False})
            self.assertEqual(self.service.answer("Сұрақ?", "A").abstain, expected)

    def test_trials_remove_either_ground_and_preserve_found_without_new_search(self):
        app = WebApp(self.service)
        full = app.api("POST", "/trials", {}, {"question": "Бірінші ме? Екінші ме?"})
        path = "/trials/" + full["trial_id"] + "/ablate"
        for remove, left in [("T:1#0", "T:2"), ("T:2#0", "T:1")]:
            result = app.api("POST", path, {}, {"exclude_chunk_ids": [remove]})
            self.assertEqual(result["found"], full["found"])
            self.assertEqual(result["answer"]["status"], "partial")
            self.assertEqual(result["answer"]["citations"], [left])
            self.assertFalse(result["answer"]["abstain"])
            self.assertNotIn(remove, result["answer"]["retrieved"])
            self.assertIn("T:3#0", result["answer"]["retrieved"])
            grammar = self.model.calls[-1][1]["properties"]["claims"]["items"]["properties"]["refs"]
            expected = "s1.2" if remove == "T:1#0" else "s2.1"
            self.assertNotIn(expected, grammar["items"]["enum"])
        self.assertEqual(len(self.index.searches), 1)
        for body in ({"exclude_chunk_ids": ["Z"]}, {"exclude_chunk_ids": ["T:1#0"], "found": []}):
            with self.assertRaises(ServiceError):
                app.api("POST", path, {}, body)

    def test_corrupt_source_is_technical_failure(self):
        self.index.passages[0] = replace(self.index.passages[0], end=999)
        with self.assertRaises(ServiceError) as caught:
            self.service.answer("Жауап?")
        self.assertEqual(caught.exception.code, "index_corrupt")
        self.assertFalse(self.model.calls)

    def test_invalid_model_output_retries_once(self):
        def bad(messages, schema):
            return "{}" if len(self.model.calls) == 1 else "wrong JSON"
        self.model.custom = bad
        with self.assertRaises(ServiceError) as caught:
            self.service.answer("Жауап?")
        self.assertEqual(caught.exception.code, "invalid_model_response")
        self.assertEqual(len(self.model.calls), 2)

    def test_truncated_grounded_response_retries_with_a_bounded_schema(self):
        def truncated_once(messages, schema):
            if len(self.model.calls) == 1:
                raise ServiceError("incomplete_generation", "cut off", 502)
            return json.dumps({"claims": [
                {"section": 1, "status": "supported", "refs": ["s1.2"]},
                {"section": 2, "status": "supported", "refs": ["s2.1"]},
            ]})

        self.model.custom = truncated_once
        result = self.service.answer("Бірінші ме? Екінші ме?", "C")
        self.assertEqual((result.llm_calls, result.status), (2, "complete"))
        initial, retry = (call[1]["properties"]["claims"] for call in self.model.calls)
        self.assertNotIn("maxItems", initial)
        self.assertEqual(retry["maxItems"], 3)
        short = retry["items"]["properties"]
        self.assertNotIn("text", short)
        self.assertNotIn("part", short)
        for claim in result.claims:
            self.assertIn(claim.evidence[0].quote, claim.text)
        self.assertEqual(short["refs"]["items"], initial["items"]["properties"]["refs"]["items"])

    def test_invalid_reference_corrected_on_retry_and_calls_counted(self):
        def result(messages, schema):
            key = "alien" if len(self.model.calls) == 1 else "s1.2"
            return json.dumps({"claims": [{"section": 1, "part": "Мәтін?", "text": "Бар.",
                               "status": "supported", "refs": [key]}]})
        self.model.custom = result
        answer = self.service.answer("Мәтін?")
        self.assertEqual(answer.llm_calls, 2)
        self.assertEqual(answer.citations, ["T:1"])

    def test_retry_drops_only_the_still_unverified_conclusion(self):
        self.model.custom = lambda *a: json.dumps({"claims": [
            {"section": 1, "part": "Бірінші?", "text": "Бар.", "status": "supported", "refs": ["s1.2"]},
            {"section": 2, "part": "Екінші?", "text": "Invented conclusion", "status": "supported", "refs": ["x.6"]},
        ]})
        answer = self.service.answer("Бірінші? Екінші?")
        self.assertEqual((answer.status, answer.llm_calls, answer.citations), ("partial", 2, ["T:1"]))
        self.assertNotIn("Invented", answer.answer)
        self.assertEqual(answer.claims[1].evidence, [])

    def test_repealed_source_is_qualified_at_the_claim(self):
        self.index.passages = [replace(self.index.passages[0], repealed_article=True)]
        self.index.articles[0] = replace(self.index.articles[0], repealed_article=True)
        answer = self.service.answer("Бірінші?")
        self.assertEqual(answer.claims[0].status, "conditional")
        self.assertIn("Оқиға болған", answer.claims[0].text)
        self.assertEqual(answer.citations, ["T:1"])

    def test_current_and_historical_queries_use_different_citable_keys_for_the_same_hits(self):
        from dalel.answer import citation_sources
        self.index.passages[1] = replace(self.index.passages[1], act_status="repealed")
        self.index.articles[1] = replace(self.index.articles[1], act_status="repealed")
        sources = self.service.context("Бүгін?", "C").sources
        self.assertEqual(len(sources), 3)
        self.assertEqual([s.passage.doc_id for s in citation_sources(sources, "Бүгін?")], ["T:1", "T:3"])
        self.assertEqual(len(citation_sources(sources, "Бұрын 2011 жылы?")), 3)

    def test_window_cut_mid_condition_cannot_be_cited_as_complete(self):
        from dalel.answer import pack_sources
        text = "Алдыңғы тармақтың жалғасы. Тұтас норма бар. Келесі шарт ұзақ."
        a = replace(self.index.articles[0], text=text)
        self.index.articles[0] = a
        start, end = text.index("жалғасы"), text.index(" ұзақ")
        p = replace(self.index.passages[0], start=start, end=end, text=text[start:end])
        packed = pack_sources(self.index, [p], "Норма?")
        self.assertEqual([e.quote for _, e in packed[0].units], ["Тұтас норма бар."])

    def test_numbered_point_keeps_number_and_text_in_the_same_quote(self):
        from dalel.answer import unit_ranges
        original = "1. Бірінші тармақ.\n2. Екінші тармақ."
        self.assertEqual([original[a:b] for a, b in unit_ranges(original)],
                         ["1. Бірінші тармақ.", "2. Екінші тармақ."])

    def test_conditional_and_conflict_require_sources(self):
        for kind, refs in (("conditional", ["s1.2"]), ("conflict", ["s1.2", "s2.1"])):
            self.model.custom = lambda *a: json.dumps({"claims": [
                {"section": 1, "part": "Мәтін?", "text": "Шарттары әртүрлі.", "status": kind, "refs": refs}
            ]})
            answer = self.service.answer("Мәтін?")
            self.assertEqual(answer.claims[0].status, kind)
            self.assertEqual(len(answer.claims[0].evidence), len(refs))

    def test_missing_explicit_second_question_keeps_first(self):
        self.model.custom = lambda *a: json.dumps({"claims": [{"section": 1, "part": "Бірінші?",
            "text": "Иә.", "status": "supported", "refs": ["s1.2"]}]})
        answer = self.service.answer("Бірінші? Екінші?")
        self.assertEqual((answer.status, answer.claims[1].part), ("partial", "Екінші?"))

    def test_technical_failure_never_becomes_abstention_or_partial_output(self):
        def fail(*args):
            raise ServiceError("model_timeout", "Timeout", 504)
        self.model.custom = fail
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "result.jsonl"
            out.write_text("previous")
            with self.assertRaises(ServiceError) as caught:
                run_batch(self.service, "C", [("Q", "Қалай?")], out)
            self.assertEqual(caught.exception.code, "model_timeout")
            self.assertEqual(out.read_text(), "previous")
            self.assertEqual(list(Path(tmp).glob("*.part")), [])
        self.assertEqual(len(self.model.calls), 1)

    def test_resumed_batch_reuses_only_completed_rows_for_same_inputs(self):
        rows = [("first", "Бірінші?"), ("second", "Екінші?")]
        def transient(messages, schema):
            if len(self.model.calls) == 2:
                raise ServiceError("model_timeout", "Time", 504)
            return json.dumps({"answer": "Бақылау.", "abstain": False})
        self.model.custom = transient
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "pred.jsonl"
            with self.assertRaises(ServiceError):
                run_batch(self.service, "A", rows, out, resume=True)
            self.assertFalse(out.exists())
            run_batch(self.service, "A", rows, out, resume=True)
            self.assertEqual(len(self.model.calls), 3)
            self.assertEqual([json.loads(s)["id"] for s in out.read_text(encoding="utf-8").splitlines()],
                             ["first", "second"])
            with self.assertRaises(ValueError):
                run_batch(self.service, "A", rows[::-1], out, resume=True)
            self.assertEqual(len(self.model.calls), 3)

    def test_catalog_access_and_model_health_independent(self):
        self.model.ready = lambda: False
        app = WebApp(self.service)
        self.assertEqual(app.api("GET", "/health", {})["status"], "degraded")
        self.assertEqual(len(app.api("GET", "/catalog", {"limit": ["2"]})["items"]), 2)
        self.assertEqual(app.api("GET", "/articles/T:1", {})["text"], self.index.articles[0].text)

    def test_trial_lifetime_and_bounded_storage(self):
        trials = Trials(max_items=1)
        old = trials.put("Q", None)
        new = trials.put("Q2", None)
        self.assertEqual(trials.get(new), ("Q2", None))
        with self.assertRaises(ServiceError):
            trials.get(old)
        trials = Trials(ttl=0)
        with self.assertRaises(ServiceError):
            trials.get(trials.put("Q", None))

    def test_cli_discards_gold_and_rejects_duplicate(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "q.jsonl"
            row = json.dumps({"id": "aaa", "question": "Қалай?", "gold_articles": ["SECRET"]})
            path.write_text(row, encoding="utf-8")
            self.assertEqual(read_questions(path), [("aaa", "Қалай?")])
            path.write_text(row + "\n" + row, encoding="utf-8")
            with self.assertRaises(ValueError):
                read_questions(path)


class HTTPTests(unittest.TestCase):
    def test_windows_disconnect_while_writing_headers_or_body(self):
        handler_type = handler_for(WebApp(AnswerService(TestIndex(), TestModel()), None))
        for stage in ("headers", "body"):
            with self.subTest(stage=stage):
                handler = Mock(command="GET", close_connection=False)
                write = handler.end_headers if stage == "headers" else handler.wfile.write
                write.side_effect = ConnectionAbortedError(10053, "client disconnected")
                handler_type._send(handler, 200, b"article", "text/plain")
                self.assertTrue(handler.close_connection)
                handler.send_response.assert_called_once_with(200)

    def test_routes_static_and_errors_over_http(self):
        with tempfile.TemporaryDirectory() as directory:
            dist = Path(directory)
            (dist / "index.html").write_text("dalel-web")
            (dist / "assets").mkdir()
            (dist / "assets" / "app.js").write_text("let ready = true")
            app = WebApp(AnswerService(TestIndex(), TestModel()), dist)
            with LocalServer(("127.0.0.1", 0), handler_for(app)) as server:
                th = threading.Thread(target=server.serve_forever, daemon=True)
                th.start()
                root = f"http://127.0.0.1:{server.server_port}"
                try:
                    def read(path, data=None, headers=None):
                        payload = None if data is None else json.dumps(data).encode()
                        req = Request(root + path, data=payload,
                                      headers={"Content-Type": "application/json", **(headers or {})})
                        with urlopen(req, timeout=3) as resp:
                            return resp.read()
                    self.assertEqual(read("/explain/new"), b"dalel-web")
                    self.assertIn(b"ready", read("/assets/app.js"))
                    for path in ("/api/v1/missing", "/api/v2/health", "/assets/missing.js", "/%2e%2e/private"):
                        with self.assertRaises(HTTPError) as caught:
                            read(path)
                        self.assertEqual(caught.exception.code, 404)
                    self.assertTrue(json.loads(read("/api/v1/health"))["index_ready"])
                    self.assertEqual(json.loads(read("/api/v1/articles/T%3A1"))["doc_id"], "T:1")
                    answer = json.loads(read("/api/v1/answers", {"question": "Бірінші?", "mode": "B"}))
                    self.assertEqual(answer["status"], "complete")
                    with self.assertRaises(HTTPError) as origin:
                        read("/api/v1/answers", {"question": "Бірінші?"}, {"Origin": "https://example.org"})
                    self.assertEqual(origin.exception.code, 403)
                finally:
                    server.shutdown()
                    th.join()


class OllamaTransportTests(unittest.TestCase):
    def test_loopback_only(self):
        for bad in ("http://127.0.0.1@example.org", "https://remote.example", "http://127.0.0.1/x",
                    "http://localhost/redirect", "http://user:secret@localhost"):
            with self.assertRaises(ValueError):
                local_url(bad)
        self.assertEqual(local_url("http://[::1]:11434/"), "http://[::1]:11434")

    def test_real_cli_unlabelled_question_over_controlled_local_transport(self):
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({"models": [{"name": "test-model", "digest": "fixture"}]}).encode())

            def do_POST(self):
                req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if self.path == "/api/show":
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b'{"details":{"parameter_size":"4B"}}')
                    return
                calls.append(req)
                answer = {"message": {"content": json.dumps({"answer": "Бақылау.", "abstain": False})},
                          "done": True, "done_reason": "stop"}
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps(answer).encode())
            def log_message(self, *args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server, tempfile.TemporaryDirectory() as directory:
            url = f"http://127.0.0.1:{server.server_port}"
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                root = Path(directory)
                source, out = root / "questions.jsonl", root / "predictions.jsonl"
                source.write_text(json.dumps({"question": "Сұрақ?", "id": "q1"}), encoding="utf-8")
                repo = Path(__file__).resolve().parents[1]
                proc = subprocess.run([sys.executable, str(repo / "run.py"), "--mode", "A", "--questions", str(source),
                                      "--out", str(out), "--model", "test-model"], cwd=repo,
                                      env={**os.environ, "DALEL_OLLAMA_URL": url, "DALEL_MODEL_DIGEST": ""},
                                      capture_output=True, timeout=10)
                self.assertEqual(proc.returncode, 0, proc.stderr)
                prediction = json.loads(out.read_text(encoding="utf-8"))
                self.assertEqual(prediction["retrieved"], [])
                self.assertEqual(set(prediction), {"answer", "id", "citations", "retrieved", "abstain", "latency_s", "llm_calls"})
                self.assertEqual(calls[0]["messages"][-1]["content"], "Сұрақ?")
            finally:
                server.shutdown()
                thread.join()

    def test_disconnecting_client_interrupts_inflight_inference(self):
        entered, cancelled, release = threading.Event(), threading.Event(), threading.Event()

        class WaitingHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                entered.set()
                release.wait(5)
            def log_message(self, *args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), WaitingHandler) as server:
            th = threading.Thread(target=server.serve_forever, daemon=True)
            th.start()
            errors = []
            client = Ollama(url=f"http://127.0.0.1:{server.server_port}", timeout=5)
            def generate():
                with client.client_connection(cancelled.is_set):
                    try:
                        client._request("/api/chat", {"messages": []}, timeout=5)
                    except ServiceError as exc:
                        errors.append(exc.code)
            request = threading.Thread(target=generate)
            request.start()
            try:
                self.assertTrue(entered.wait(2))
                cancelled.set()
                request.join(2)
                self.assertEqual(errors, ["client_disconnected"])
            finally:
                release.set()
                server.shutdown()
                th.join()
                request.join(2)

    def test_model_digest_and_local_size_are_verified(self):
        client = Ollama(model="test")
        digest, info = ["v1"], {"details": {"parameter_size": "4.2B"}}
        client._expected_digest = None
        client._request = lambda path, *a, **kw: ({"models": [{"name": "test", "digest": digest[0]}]}
                                                  if path == "/api/tags" else info)
        client._check_local_weights()
        digest[0] = "v2"
        with self.assertRaises(ServiceError) as changed:
            client._check_local_weights()
        self.assertEqual(changed.exception.code, "model_changed")
        client._digest = None
        info["remote_host"] = "cloud"
        with self.assertRaises(ServiceError) as cloud:
            client._check_local_weights()
        self.assertEqual(cloud.exception.code, "cloud_model_denied")
        del info["remote_host"]
        info["details"]["parameter_size"] = "32B"
        with self.assertRaises(ServiceError) as size:
            client._check_local_weights()
        self.assertEqual(size.exception.code, "model_size_unverified")
        info["details"]["parameter_size"] = "9200M"
        with self.assertRaises(ServiceError):
            client._check_local_weights()

    def test_truncated_answer_detected(self):
        client = Ollama()
        client._check_local_weights = lambda: None
        client._request = lambda *a, **kw: {"done": True, "done_reason": "length", "message": {"content": "half"}}
        with self.assertRaises(ServiceError) as caught:
            client.generate([])
        self.assertEqual(caught.exception.code, "incomplete_generation")
