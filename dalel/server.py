"""Local DalelAI API and offline web application. Standard library only."""

import argparse
import json
import mimetypes
import os
import re
import secrets
import select
import socket
import sqlite3
import threading
import time
from collections import OrderedDict
from contextlib import nullcontext
from dataclasses import asdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from .answer import AnswerService, check_mode, question_text
from .contracts import SNAPSHOT
from .ollama import Ollama, ServiceError, is_loopback
from .references import article_references
from .voice import LocalVoice, MAX_AUDIO_BYTES, too_large

API = "/api/v1"
PROJECT = Path(__file__).resolve().parent.parent


def invalid(message="Сұрау пішімі қате."):
    return ServiceError("invalid_request", message, 400)


def bounded_integer(value, low, high):
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,9}", value):
        value = int(value)
    if type(value) is not int or not low <= value <= high:
        raise invalid()
    return value


def open_index(path):
    try:
        from .retrieval import LegalIndex
    except ModuleNotFoundError as exc:
        if exc.name != "dalel.retrieval":
            raise
        raise ServiceError("index_unavailable", "Іздеу модулі қолжетімсіз.", 503) from exc
    try:
        return LegalIndex(path)
    except (OSError, sqlite3.Error, ValueError, RuntimeError) as exc:
        raise ServiceError("index_unavailable", "Деректер индексін ашу мүмкін болмады.", 503) from exc


def close_index(index):
    close = getattr(index, "close", None)
    if close:
        close()


class Trials:
    def __init__(self, *, max_items=24, ttl=900):
        self.max_items, self.ttl = max_items, ttl
        self._lock = threading.Lock()
        self._items = OrderedDict()

    def _prune(self, now):
        while self._items and next(iter(self._items.values()))[0] <= now:
            self._items.popitem(last=False)

    def put(self, question, context):
        with self._lock:
            now = time.monotonic()
            self._prune(now)
            if len(self._items) >= self.max_items:
                self._items.popitem(last=False)
            key = secrets.token_urlsafe(24)
            self._items[key] = (now + self.ttl, question, context)
            return key

    def get(self, key):
        with self._lock:
            self._prune(time.monotonic())
            if key not in self._items:
                raise ServiceError("trial_expired", "Тексеру табылмады немесе мерзімі аяқталды. Жаңасын бастаңыз.", 410)
            return self._items[key][1:]


def trial_wire(key, context, answer, model):
    record = getattr(model, "generation_record", None)
    return {"trial_id": key, "found": [asdict(p) for p in context.found], "answer": asdict(answer),
            "generation": record() if record and answer.llm_calls else None,
            "sent": [{"chunk_id": s.passage.chunk_id, "citable": s.passage.chunk_id in context.citable,
                      "units": [asdict(e) for _, e in s.units]}
                     for s in context.sources if s.passage.chunk_id in answer.retrieved]}


class WebApp:
    def __init__(self, service, dist=None, *, voice=None):
        self.service = service
        self.trials = Trials()
        self.voice = voice if voice is not None else LocalVoice(PROJECT / "data/voice")
        self.dist = Path(dist or PROJECT / "web" / "dist").resolve()

    def api(self, method, path, qs, body=None):
        service = self.service
        if method == "GET":
            if path == "/voice/status":
                return self.voice.status()
            if path == "/health":
                model_ready = service.model.ready()
                index_ready = service.index is not None
                return {"status": "ok" if index_ready and model_ready else "degraded", "index_ready": index_ready,
                        "model_ready": model_ready, "model": service.model.model, "snapshot": SNAPSHOT}
            if path == "/catalog":
                offset = bounded_integer(qs.get("offset", ["0"])[0], 0, 10_000_000)
                limit = bounded_integer(qs.get("limit", ["20"])[0], 1, 100)
                q = qs.get("q", [""])[0]
                if len(q) > 1800:
                    raise invalid()
                if "status" in qs:
                    status = qs["status"][0]
                    if status not in {"all", "active", "repealed"}:
                        raise invalid()
                    rows, total, acts = service.require_index().catalog_page(q, status=status, offset=offset, limit=limit)
                    return {"items": [asdict(r) for r in rows], "offset": offset, "limit": limit, "total": total, "acts": acts}
                rows = service.require_index().catalog(q, offset=offset, limit=limit)
                return {"items": [asdict(r) for r in rows], "offset": offset, "limit": limit}
            if path.startswith("/articles/"):
                key, _, detail = path.removeprefix("/articles/").partition("/")
                index = service.require_index()
                a = index.article(key) if key and detail in ("", "references") else None
                if a:
                    if detail == "references":
                        return {"doc_id": key, "items": article_references(index, a)}
                    return asdict(a)
                raise ServiceError("article_not_found", "Мақала табылмады.", 404)
        if method == "POST":
            if path == "/answers":
                self._fields(body, {"question", "mode"})
                return asdict(service.answer(question_text(body.get("question")), check_mode(body.get("mode", "C"))))
            if path == "/resident/answers":
                # Resident screen: same Answer contract; an unambiguous personal-record request is
                # answered without generation, everything else delegates to service.answer.
                self._fields(body, {"question", "mode"})
                return asdict(service.resident_answer(question_text(body.get("question")),
                                                      check_mode(body.get("mode", "C"))))
            if path == "/quote-sources":
                self._fields(body, {"quote", "offset"})
                quote = body.get("quote")
                if not isinstance(quote, str) or len(quote) > 3000 or not quote.strip():
                    raise invalid()
                quote = quote.strip()
                if len(re.findall(r"[^\W_]+", quote)) < 3:
                    raise invalid("Дәйексөзден кемінде үш сөз енгізіңіз.")
                offset = bounded_integer(body.get("offset", 0), 0, 1000000)
                ids, total = service.require_index().quote_candidates(quote, offset)
                return {"doc_ids": ids, "total_exact": total, "snapshot": SNAPSHOT}
            if path == "/search":
                self._fields(body, {"question", "mode", "limit"})
                mode = check_mode(body.get("mode", "C"), ("B", "C"))
                rows = service.search(body.get("question"), mode, bounded_integer(body.get("limit", 10), 1, 50))
                return {"mode": mode, "items": [asdict(r) for r in rows]}
            if path == "/trials":
                self._fields(body, {"question"})
                question = question_text(body.get("question"))
                started = time.monotonic()
                context = service.context(question, "C")
                answer = service.answer(question, "C", context=context, started=started)
                key = self.trials.put(question, context)
                return trial_wire(key, context, answer, service.model)
            match = re.fullmatch(r"/trials/([a-zA-Z0-9_-]{1,64})/ablate", path)
            if match:
                self._fields(body, {"exclude_chunk_ids"})
                key = match[1]
                question, context = self.trials.get(key)
                excluded = body.get("exclude_chunk_ids")
                known = {p.passage.chunk_id for p in context.sources}
                if (not isinstance(excluded, list) or not excluded or len(excluded) > 50
                        or any(not isinstance(cid, str) or cid not in known for cid in excluded)):
                    raise invalid("Алынатын фрагмент бастапқы берілген контексте болуы тиіс.")
                answer = service.answer(question, "C", context=context, excluded=set(excluded))
                return trial_wire(key, context, answer, service.model)
        raise ServiceError("route_not_found", "Мұндай API жолы жоқ.", 404)

    @staticmethod
    def _fields(data, allowed):
        if not isinstance(data, dict) or set(data) - allowed:
            raise invalid()

    def static(self, path):
        if ("\\" in path or "\0" in path or ":" in path or not path.startswith("/")
                or any(x in (".", "..") or x.startswith(".") for x in path.split("/") if x)):
            raise ServiceError("not_found", "Бет табылмады.", 404)
        file = (self.dist / path.lstrip("/")).resolve()
        if not file.is_relative_to(self.dist):
            raise ServiceError("not_found", "Бет табылмады.", 404)
        if not file.is_file() and not Path(path).suffix and not path.startswith("/assets/"):
            file = (self.dist / "index.html").resolve()
        if not file.is_relative_to(self.dist) or not file.is_file():
            raise ServiceError("not_found", "Бет табылмады.", 404)
        return file


def handler_for(app):
    class Handler(BaseHTTPRequestHandler):
        server_version = "DalelAI"
        timeout = 15

        def log_message(self, format, *args):
            # Access logs would persist resident questions sent to the catalog.
            pass

        def _send(self, code, content, mime):
            self.send_response(code)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(content)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cache-Control", "no-store")
            try:
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(content)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                self.close_connection = True

        def _json(self, code, value):
            self._send(code, json.dumps(value, ensure_ascii=False, allow_nan=False).encode(), "application/json; charset=utf-8")

        def _disconnected(self):
            try:
                ready, _, _ = select.select([self.connection], [], [], 0)
                return bool(ready) and not self.connection.recv(1, socket.MSG_PEEK)
            except (OSError, ValueError):
                # A closing server may have detached the peer socket.
                return True

        def _serve(self):
            try:
                if len(self.path) > 16_384:
                    raise invalid()
                host = urlsplit("//" + self.headers.get("Host", "")).hostname
                if not is_loopback(host):
                    raise ServiceError("origin_denied", "Жергілікті мекенжай қажет.", 403)
                origin = self.headers.get("Origin")
                if origin and (urlsplit(origin).scheme not in ("http", "https") or not is_loopback(urlsplit(origin).hostname)):
                    raise ServiceError("origin_denied", "Қолданба басқа мекенжайдан сұрау қабылдамайды.", 403)
                parsed = urlsplit(self.path)
                path = unquote(parsed.path, errors="strict")
                if path.startswith("/api/") or path == "/api":
                    if not (path.startswith(API + "/") or path == API):
                        raise ServiceError("route_not_found", "Мұндай API жолы жоқ.", 404)
                    route = path[len(API):]
                    if self.command == "POST" and route == "/voice/transcribe":
                        if self.headers.get_content_type() != "audio/wav":
                            raise ServiceError("invalid_media_type", "WAV жазбасы қажет.", 415)
                        size = self.headers.get("Content-Length", "")
                        if not re.fullmatch(r"[0-9]{1,19}", size) or int(size) == 0:
                            raise ServiceError("invalid_audio", "Дыбыс жазбасының өлшемі көрсетілмеген.", 400)
                        if int(size) > MAX_AUDIO_BYTES:
                            raise too_large()
                        audio = self.rfile.read(int(size))
                        if len(audio) != int(size):
                            raise ServiceError("invalid_audio", "Дыбыс жазбасы толық жеткізілмеді.", 400)
                        return self._json(200, app.voice.transcribe(audio, self._disconnected))
                    body = None
                    if self.command == "POST":
                        if self.headers.get_content_type() != "application/json":
                            raise ServiceError("invalid_media_type", "JSON қажет.", 415)
                        length = bounded_integer(self.headers.get("Content-Length"), 1, 32_768)
                        body = json.loads(self.rfile.read(length).decode("utf-8"))
                    qs = parse_qs(parsed.query, max_num_fields=8)
                    bind_client = getattr(app.service.model, "client_connection", None)
                    with bind_client(self._disconnected) if bind_client else nullcontext():
                        result = app.api("GET" if self.command == "HEAD" else self.command, route, qs, body)
                    return self._json(200, result)
                if self.command not in ("GET", "HEAD"):
                    raise ServiceError("route_not_found", "Бет табылмады.", 404)
                file = app.static(path)
                mime = {"js": "text/javascript", "css": "text/css", "html": "text/html"}.get(file.suffix[1:])
                self._send(200, file.read_bytes(), mime or mimetypes.guess_type(file.name)[0] or "application/octet-stream")
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                return
            except ServiceError as exc:
                if exc.code != "client_disconnected":
                    self._json(exc.http_status, {"error": {"code": exc.code, "message": str(exc)}})
            except (UnicodeError, ValueError, RecursionError):
                self._json(400, {"error": {"code": "invalid_request", "message": "Сұрау пішімі қате."}})
            except (sqlite3.Error, OSError):
                self._json(503, {"error": {"code": "storage_error", "message": "Деректерді оқу мүмкін болмады."}})

        do_GET = do_POST = do_HEAD = _serve

    return Handler


class LocalServer(ThreadingHTTPServer):
    # Chromium opens multiple loopback connections for the app, fonts and first API request.
    # Keep that normal startup burst pending until the HTTP threads can accept it.
    request_queue_size = 64
    # server_close waits for active users before their shared index is closed.
    daemon_threads = False
    block_on_close = True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", default=os.environ.get("DALEL_INDEX", "data/search.sqlite3"))
    parser.add_argument("--port", type=int, default=8070)
    parser.add_argument("--host", default="127.0.0.1", choices=["127.0.0.1", "localhost"])
    parser.add_argument("--model")
    parser.add_argument("--dist", type=Path, default=PROJECT / "web" / "dist")
    args = parser.parse_args()
    try:
        index = open_index(args.index)
    except ServiceError:
        index = None
    try:
        app = WebApp(AnswerService(index, Ollama(model=args.model)), args.dist,
                     voice=LocalVoice(Path(args.index).resolve().parent / "voice"))
        with LocalServer((args.host, args.port), handler_for(app)) as server:
            print(f"DalelAI: http://{args.host}:{server.server_port}", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
    finally:
        close_index(index)


if __name__ == "__main__":
    main()
