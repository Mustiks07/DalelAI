"""Shared fixtures for evaluator tests: tiny gold, fake API and Ollama servers, PDFs."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable

FIXTURES = Path(__file__).resolve().parent / "fixtures"
UNREACHABLE = ""  # Ollama is not queried in these tests

GOLD = [
    {"id": "D-001", "level": "simple", "question": "Бірінші сұрақ?", "gold_articles": ["X:1"], "reference_answer": "бірінші жауап"},
    {"id": "D-001_typo", "level": "noise", "noise_type": "typo", "question": "Бірінші сұрк?", "gold_articles": ["X:1"], "reference_answer": "бірінші жауап"},
    {"id": "D-002", "level": "moderate", "question": "Екінші сұрақ?", "gold_articles": ["X:2"], "reference_answer": "екінші жауап"},
    {"id": "D-002_lat", "level": "noise", "noise_type": "lat", "question": "Ekinshi suraq?", "gold_articles": ["X:2"], "reference_answer": "екінші жауап"},
    {"id": "D-003", "level": "complex", "question": "Үшінші? Және төртінші?", "gold_articles": ["X:3", "X:4"], "reference_answer": "үшінші жауап"},
    {"id": "D-003_nokz", "level": "noise", "noise_type": "nokz", "question": "Ушинши? Жане тортинши?", "gold_articles": ["X:3", "X:4"], "reference_answer": "үшінші жауап"},
]


def write_jsonl(path: Path, rows: list) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    return path


def make_pdf(path: Path, pages: int) -> Path:
    """A small, valid PDF with the given number of blank pages."""
    objects = ["<< /Type /Catalog /Pages 2 0 R >>",
               f"<< /Type /Pages /Kids [{' '.join(f'{3 + i} 0 R' for i in range(pages))}] /Count {pages} >>"]
    objects += ["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"] * pages
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{body}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += "".join(f"{offset:010d} 00000 n \n" for offset in offsets).encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(bytes(out))
    return path


class JsonServer:
    """Threaded HTTP server; `route(method, path, body)` returns (status, json)."""

    def __init__(self, route: Callable[[str, str, object], tuple[int, object]]):
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def _serve(self, method: str) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length) if length else b""
                body = json.loads(raw.decode("utf-8")) if raw else None
                outer.requests.append((method, self.path, body))
                status, payload = route(method, self.path, body)
                data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):  # noqa: N802
                self._serve("GET")

            def do_POST(self):  # noqa: N802
                self._serve("POST")

            def log_message(self, *args):
                pass

        self.requests: list = []
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server.server_address[1]}"

    def __enter__(self) -> "JsonServer":
        self.thread.start()
        return self

    def __exit__(self, *args) -> None:
        self.server.shutdown()
        self.server.server_close()
