"""Bounded, loopback-only client for Ollama. No question or response logging."""

import http.client
import json
import os
import re
import select
import socket
import threading
import time
from contextlib import contextmanager
from ipaddress import ip_address
from urllib.parse import urlsplit

DEFAULT_MODEL = "qwen3.5:4b-q4_K_M"
DEFAULT_URL = "http://127.0.0.1:11434"
NUM_CTX = 4096
NUM_PREDICT = 384
GENERATION_OPTIONS = {"seed": 42, "temperature": 0, "num_ctx": NUM_CTX, "num_predict": NUM_PREDICT}


class ServiceError(Exception):
    def __init__(self, code: str, message: str, http_status: int):
        super().__init__(message)
        self.code = code
        self.http_status = http_status


def is_loopback(host: str | None) -> bool:
    if host == "localhost":
        return True
    try:
        return ip_address(host or "").is_loopback
    except ValueError:
        return False


def local_url(url: str) -> str:
    parsed = urlsplit(url)
    if (parsed.scheme != "http" or not is_loopback(parsed.hostname)
            or parsed.username is not None or parsed.password is not None
            or parsed.path not in {"", "/"} or parsed.query or parsed.fragment):
        raise ValueError("Ollama URL must be an HTTP loopback origin")
    _ = parsed.port
    return url.rstrip("/")


class Ollama:
    """Admit at most one active and one waiting inference request."""

    def __init__(self, model=None, url=None, timeout=None):
        self.model = model or os.environ.get("DALEL_MODEL", DEFAULT_MODEL)
        if not self.model or self.model.lower().endswith((":cloud", "-cloud")):
            raise ValueError("A local installed model is required")
        self.url = local_url(url or os.environ.get("DALEL_OLLAMA_URL", DEFAULT_URL))
        self.timeout = float(os.environ.get("DALEL_MODEL_TIMEOUT_S", "240")) if timeout is None else timeout
        if not 1 <= self.timeout <= 1800:
            raise ValueError("Model timeout must be between 1 and 1800 seconds")
        self.cpu_only = os.environ.get("DALEL_CPU_ONLY") == "1"
        self._client = threading.local()
        self._admitted = threading.BoundedSemaphore(2)
        self._inference = threading.BoundedSemaphore(1)
        self._digest = None
        self._expected_digest = os.environ.get("DALEL_MODEL_DIGEST")

    @contextmanager
    def client_connection(self, disconnected):
        self._client.disconnected = disconnected
        try:
            yield
        finally:
            del self._client.disconnected

    def _request(self, path, data=None, *, timeout):
        payload = None if data is None else json.dumps(data, ensure_ascii=False).encode("utf-8")
        target = urlsplit(self.url)
        # Direct connection: no system proxy and no redirect can receive private questions.
        connection = http.client.HTTPConnection(target.hostname, target.port or 80, timeout=timeout)
        disconnected = getattr(self._client, "disconnected", None)
        finished, aborted = threading.Event(), threading.Event()
        watcher = None

        def watch(upstream):
            while not finished.wait(0.25):
                if disconnected():
                    aborted.set()
                    try:
                        upstream.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass
                    return

        try:
            if disconnected and disconnected():
                raise ServiceError("client_disconnected", "Сұрау тоқтатылды.", 499)
            connection.connect()
            connection.request("POST" if payload is not None else "GET", path, body=payload,
                               headers={"Content-Type": "application/json"})
            if disconnected and path == "/api/chat":
                deadline = time.monotonic() + timeout
                while not select.select([connection.sock], [], [], 0.2)[0]:
                    if disconnected():
                        raise ServiceError("client_disconnected", "Сұрау тоқтатылды.", 499)
                    if time.monotonic() >= deadline:
                        raise TimeoutError()
                watcher = threading.Thread(target=watch, args=(connection.sock,), daemon=True)
                watcher.start()
            response = connection.getresponse()
            if response.status != 200:
                code = "model_unavailable" if response.status == 404 else "inference_error"
                raise ServiceError(code, "Жергілікті модель сұрауды орындай алмады.", 503)
            body = response.read(2_000_001)
        except (OSError, http.client.HTTPException) as exc:
            if aborted.is_set():
                raise ServiceError("client_disconnected", "Сұрау тоқтатылды.", 499) from exc
            if isinstance(exc, TimeoutError):
                raise ServiceError("model_timeout", "Модель жауабының уақыты аяқталды.", 504) from exc
            raise ServiceError("model_unavailable", "Жергілікті модель қолжетімсіз.", 503) from exc
        finally:
            finished.set()
            if watcher:
                watcher.join()
            connection.close()
        try:
            if len(body) > 2_000_000:
                raise ValueError("oversize")
            result = json.loads(body)
            if not isinstance(result, dict) or "error" in result:
                raise ValueError("invalid envelope")
            return result
        except (ValueError, UnicodeError) as exc:
            raise ServiceError("invalid_model_response", "Модель жауабының пішімі жарамсыз.", 502) from exc

    def ready(self):
        try:
            self._check_local_weights()
            return True
        except ServiceError:
            return False

    @contextmanager
    def slot(self):
        if not self._admitted.acquire(blocking=False):
            raise ServiceError("model_busy", "Модель бос емес. Қайта көріңіз.", 429)
        try:
            deadline = time.monotonic() + 10
            while not self._inference.acquire(timeout=0.25):
                cancelled = getattr(self._client, "disconnected", None)
                if cancelled and cancelled():
                    raise ServiceError("client_disconnected", "Сұрау тоқтатылды.", 499)
                if time.monotonic() >= deadline:
                    raise ServiceError("model_busy", "Модель бос емес. Қайта көріңіз.", 429)
            try:
                yield
            finally:
                self._inference.release()
        finally:
            self._admitted.release()

    def _check_local_weights(self):
        models = self._request("/api/tags", timeout=3).get("models", [])
        item = next((m for m in models if isinstance(m, dict) and m.get("name") in
                     {self.model, self.model + ":latest"}), None) if isinstance(models, list) else None
        digest = item.get("digest") if item else None
        if not isinstance(digest, str) or not digest:
            raise ServiceError("model_unavailable", "Модель жергілікті қоймадан табылмады.", 503)
        if ((self._expected_digest and digest != self._expected_digest)
                or (self._digest and self._digest != digest)):
            raise ServiceError("model_changed", "Модельдің бақылау сомасы өзгерді.", 503)
        if self._digest is None:
            info = self._request("/api/show", {"model": self.model}, timeout=10)
            if info.get("remote_model") or info.get("remote_host"):
                raise ServiceError("cloud_model_denied", "Тек жергілікті модельге рұқсат берілген.", 503)
            details = info.get("details") or {}
            size = str(details.get("parameter_size", "")) if isinstance(details, dict) else ""
            count = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*([bmk])\s*", size, flags=re.I)
            unit = {"b": 1_000_000_000, "m": 1_000_000, "k": 1000}
            if not count or not 0 < float(count[1]) * unit[count[2].lower()] <= 9_000_000_000:
                raise ServiceError("model_size_unverified", "Модель параметрлерінің шегі расталмады.", 503)
            self._digest = digest

    def weight_digest(self):
        self._check_local_weights()
        return self._digest

    def generation_record(self):
        return {"model": self.model, "digest": self._digest, "options": dict(GENERATION_OPTIONS)}

    def generate(self, messages, *, schema=None):
        self._check_local_weights()
        data = {
            "model": self.model, "messages": messages, "stream": False, "think": False,
            "options": dict(GENERATION_OPTIONS),
        }
        if self.cpu_only:
            data["options"]["num_gpu"] = 0
        if schema:
            data["format"] = schema
        value = self._request("/api/chat", data, timeout=self.timeout)
        if value.get("done_reason") == "length" or value.get("done") is not True:
            raise ServiceError("incomplete_generation", "Модель жауабын аяқтамады.", 502)
        if value.get("prompt_eval_count", 0) >= NUM_CTX - 1:
            raise ServiceError("context_overflow", "Сұрау модель контекстіне сыймады.", 502)
        message = value.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, str) or not content.strip():
            raise ServiceError("invalid_model_response", "Модель бос жауап берді.", 502)
        return content.strip()
