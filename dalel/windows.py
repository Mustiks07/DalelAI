"""Prepare, check or run the competition checkout locally on Windows."""

import argparse
import json
import os
import re
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import threading
import time
from contextlib import ExitStack, contextmanager, suppress
from dataclasses import fields
from pathlib import Path
from urllib.parse import urlsplit

from .answer import AnswerService
from .contracts import SNAPSHOT, Article
from .doctor import inspect_gpu
from .ollama import DEFAULT_MODEL, DEFAULT_URL, Ollama, ServiceError, local_url
from .prepare import FILES, digest, prepare
from .retrieval import IndexError as SearchIndexError
from .retrieval import LegalIndex, build_index
from .server import LocalServer, WebApp, handler_for

ROOT = Path(__file__).resolve().parents[1]
MODEL_DIGEST = "d8b0f5e9760cd1682034f292d7ef72ec46f432149be0df7574bf2d6e92e38c04"


def check_index(index, corpus):
    if index.metadata["corpus_sha256"] != FILES[0][2] or index.metadata["snapshot"] != SNAPSHOT:
        raise ValueError("Index snapshot or corpus SHA-256 differs from the pinned corpus.")
    names = [field.name for field in fields(Article)]
    count = 0
    with corpus.open(encoding="utf-8") as stream:
        for line in stream:
            if line.strip():
                row = json.loads(line)
                expected = Article(**{name: row[name] for name in names})
                if index.article(expected.doc_id) != expected:
                    raise ValueError(f"Index text or metadata differs for {expected.doc_id}.")
                count += 1
    if count != int(index.metadata["articles"]):
        raise ValueError("Index article count differs from the corpus.")


def check_weight_files(store):
    """Verify installed blobs against the immutable registry manifest, including the GGUF."""
    model, tag = DEFAULT_MODEL.split(":")
    manifests = [
        store / "blobs" / f"sha256-{MODEL_DIGEST}",
        store / "manifests-v2" / "ollama.com" / "library" / model / tag,
        store / "manifests" / "registry.ollama.ai" / "library" / model / tag,
    ]
    manifest = next((p for p in manifests if p.is_file() and digest(p) == MODEL_DIGEST), None)
    if manifest is None:
        raise ValueError(f"Pinned local manifest for {DEFAULT_MODEL} not found under {store}. "
                         "Check -ModelStore and install or copy the documented weights manually.")
    contents = json.loads(manifest.read_bytes())
    for layer in [contents["config"], *contents["layers"]]:
        expected = layer["digest"]
        if not re.fullmatch(r"sha256:[a-f0-9]{64}", expected):
            raise ValueError(f"Invalid layer digest in {manifest}.")
        blob = store / "blobs" / expected.replace(":", "-")
        if not blob.is_file() or blob.stat().st_size != layer["size"] or digest(blob) != expected[7:]:
            raise ValueError(f"Missing or damaged Ollama blob: {blob}. Restore the pinned local weights.")
    print(f"Verified local weights: {DEFAULT_MODEL} {MODEL_DIGEST}", flush=True)


class WindowsLocalServer(LocalServer):
    # On Windows SO_REUSEADDR can admit two listeners on the same port.
    allow_reuse_address = False

    def __init__(self, *args, **kwargs):
        self._closing = False
        self._clients = set()
        self._client_lock = threading.Lock()
        super().__init__(*args, **kwargs)

    def process_request(self, request, address):
        with self._client_lock:
            self._clients.add(request)
        super().process_request(request, address)

    def shutdown_request(self, request):
        with self._client_lock:
            self._clients.discard(request)
        super().shutdown_request(request)

    def server_close(self):
        # Wake pending readers and the model's existing disconnect watcher before
        # waiting for request threads and closing their shared search index.
        self._closing = True
        with self._client_lock:
            for client in self._clients:
                with suppress(OSError):
                    client.shutdown(socket.SHUT_RDWR)
                # HTTP uses a makefile; socket.close() alone waits for that reader.
                # Closing the detached OS handle wakes its pending select on Windows.
                with suppress(OSError):
                    socket.close(client.detach())
        super().server_close()

    def handle_error(self, request, address):
        if self._closing and isinstance(sys.exc_info()[1], (OSError, ValueError)):
            return
        super().handle_error(request, address)

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def listening(host, port):
    try:
        with socket.create_connection((host, port), timeout=0.5):
            return True
    except OSError:
        return False


@contextmanager
def local_model(url, store):
    endpoint = urlsplit(local_url(url))
    host, port = endpoint.hostname, endpoint.port or 80
    process = None
    try:
        if not listening(host, port):
            exe = shutil.which("ollama")
            if not exe:
                raise ValueError(f"Ollama is not listening on {url} and ollama.exe is not on PATH.")
            env = {**os.environ, "OLLAMA_HOST": endpoint.netloc, "OLLAMA_MODELS": str(store),
                   "OLLAMA_NO_CLOUD": "1", "OLLAMA_NUM_PARALLEL": "1"}
            process = subprocess.Popen([exe, "serve"], env=env, stdin=subprocess.DEVNULL,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            for _ in range(100):
                if process.poll() is not None:
                    raise ValueError(f"Local Ollama could not start at {url}. Check ollama serve and the port.")
                if listening(host, port):
                    break
                time.sleep(0.2)
            else:
                raise ValueError(f"Local Ollama did not become ready at {url}.")
        model = Ollama(model=DEFAULT_MODEL, url=url)
        deadline = time.monotonic() + 35
        while True:
            try:
                model.weight_digest()
                break
            except ServiceError as exc:
                warming = exc.code == "model_timeout" or (process is not None and exc.code == "model_unavailable")
                if not warming or time.monotonic() >= deadline or (process is not None and process.poll() is not None):
                    raise ValueError(f"Ollama at {url}: {exc.code}. Expected installed local tag "
                                     f"{DEFAULT_MODEL}, digest {MODEL_DIGEST}.") from exc
                time.sleep(1)
        print(("Using existing Ollama at " if process is None else "Started local Ollama at ") + url, flush=True)
        yield model
    finally:
        if process is not None and process.poll() is None:
            if os.name == "nt":
                # Only this invocation's own daemon and its model runners.
                subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True)
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=10)


def check_ui(dist):
    entry = dist / "index.html"
    if not entry.is_file():
        raise ValueError(f"Missing UI: {entry}. Run .\\DalelAI.ps1 -Action Prepare.")
    html = entry.read_text(encoding="utf-8")
    assets = re.findall(r'(?:src|href)=["\'](?:\./)?(assets/[^"\']+)', html)
    if not assets:
        raise ValueError(f"No built assets in {entry}. Run .\\DalelAI.ps1 -Action Prepare.")
    for asset in assets:
        if not (dist / asset).is_file():
            raise ValueError(f"Missing UI asset: {dist / asset}. Run .\\DalelAI.ps1 -Action Prepare.")


def prepare_assets(data, index_path, dist):
    prepare(data)
    try:
        with LegalIndex(index_path) as index:
            check_index(index, data / "corpus.jsonl")
    except (SearchIndexError, ValueError):
        print("Building the search index from the verified corpus...", flush=True)
        build_index(data / "corpus.jsonl", index_path)
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise ValueError("Install Node.js and npm for preparation. Offline Start does not require Node.js.")
    for command in (["ci", "--no-audit", "--no-fund"], ["run", "build"], ["run", "check:offline"]):
        subprocess.run([npm, *command], cwd=dist.parent, check=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "check", "start", "batch", "evaluate"))
    parser.add_argument("--data", type=Path, default=ROOT / "data")
    parser.add_argument("--model-store", type=Path, default=Path(os.environ.get("OLLAMA_MODELS") or Path.home() / ".ollama/models"))
    parser.add_argument("--ollama-url", default=DEFAULT_URL)
    parser.add_argument("--device", choices=("RTX3050", "CPU"), default="RTX3050")
    parser.add_argument("--port", type=int, default=8070)
    parser.add_argument("--mode", choices=("A", "B", "C"), default="C")
    parser.add_argument("--questions", type=Path)
    parser.add_argument("--gold", type=Path)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args(argv)
    if hasattr(signal, "SIGBREAK"):
        signal.signal(signal.SIGBREAK, signal.default_int_handler)
    data, dist = args.data.resolve(), ROOT / "web/dist"
    index_path = data / "search.sqlite3"
    try:
        url = local_url(args.ollama_url)
        if args.action == "start" and args.port == (urlsplit(url).port or 80):
            raise ValueError("DalelAI and Ollama need different ports. Choose -Port for DalelAI.")
        if args.action == "start" and listening("127.0.0.1", args.port):
            raise ValueError(f"Port {args.port} is already in use. The existing service was left running. Choose -Port or use its window.")
        if args.action == "batch" and (args.questions is None or args.out is None):
            raise ValueError("Batch requires -Questions <input.jsonl> and -Out <predictions.jsonl>.")
        if args.action == "evaluate" and args.questions is not None:
            raise ValueError("Evaluate uses the pinned reference set. For a diagnostic reference set use -Gold.")
        if args.action != "evaluate" and args.gold is not None:
            raise ValueError("-Gold is an Evaluate option.")
        if args.action == "prepare":
            prepare_assets(data, index_path, dist)
        else:
            try:
                prepare(data, offline=True)
            except ValueError as exc:
                raise ValueError(f"{exc}. Run DalelAI.ps1 -Action Prepare with a connection.") from exc
        check_ui(dist)
        if not index_path.is_file():
            raise ValueError(f"Missing index: {index_path}. Run .\\DalelAI.ps1 -Action Prepare.")
        with ExitStack() as stack:
            if args.action == "evaluate":
                from evaluation.windows_evaluate import evaluate, evaluation_run
                plan = stack.enter_context(evaluation_run(args, ROOT, data))
            index = stack.enter_context(LegalIndex(index_path))
            check_index(index, data / "corpus.jsonl")
            print(f"Verified {index.metadata['articles']} source articles against {index_path}.", flush=True)
            check_weight_files(args.model_store.resolve())
            os.environ.update(DALEL_MODEL_DIGEST=MODEL_DIGEST, DALEL_MODEL=DEFAULT_MODEL,
                              DALEL_OLLAMA_URL=url, DALEL_CPU_ONLY="1" if args.device == "CPU" else "0",
                              DALEL_MODEL_TIMEOUT_S="900" if args.device == "CPU" else "240")
            print(f"{args.device} profile, timeout {os.environ['DALEL_MODEL_TIMEOUT_S']} s. "
                  f"NVIDIA GPU, total/free VRAM, driver: {inspect_gpu() or 'not detected'}", flush=True)
            with local_model(url, args.model_store.resolve()) as model:
                if args.action == "start":
                    with WindowsLocalServer(("127.0.0.1", args.port), handler_for(WebApp(AnswerService(index, model), dist))) as server:
                        print(f"DalelAI: http://127.0.0.1:{args.port}  |  Stop: Ctrl+C", flush=True)
                        server.serve_forever()
                elif args.action == "batch":
                    import run
                    batch = ["--mode", args.mode, "--index", str(index_path), "--model", DEFAULT_MODEL,
                             "--questions", str(args.questions), "--out", str(args.out)]
                    return run.main(batch + (["--resume"] if args.resume else []))
                elif args.action == "evaluate":
                    evaluate(plan, ROOT, data, DEFAULT_MODEL, url)
        return 0
    except KeyboardInterrupt:
        print("DalelAI stopped.", flush=True)
        return 130 if args.action == "evaluate" else 0
    except (OSError, ValueError, RuntimeError, sqlite3.Error, SearchIndexError, subprocess.SubprocessError) as exc:
        print(f"DalelAI: {exc}", file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
