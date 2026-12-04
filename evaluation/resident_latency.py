"""Measure the resident fast answer through real loopback HTTP with the real local index.

    python -m evaluation.resident_latency --data data --out runs/evidence/resident-latency.json

No model is needed: a pure personal-record request must be answered without generation.
The model client points at an unused loopback port, so any accidental generation shows up
as a technical error rather than as a fast answer. A mixed question is included to show
that it still goes to generation (here it ends in model_unavailable, which is expected).
Timings are wall-clock seconds of this computer; they are not the speed of a real model run.
"""

from __future__ import annotations

import argparse
import platform
import statistics
import time
from pathlib import Path
from threading import Thread

from dalel.answer import AnswerService
from dalel.ollama import Ollama
from dalel.retrieval import LegalIndex
from dalel.server import API, LocalServer, WebApp, handler_for

from .api import Api
from .common import atomic_write_json

PURE = ["Менің атым Меруерт Қанатқызы. Қонақүйдегі брондау нөмірім қандай?",
        "Менің атым Айбек Серікұлы. Әуе билетімнің нөмірі қандай?",
        "Сақтандыру полисімнің нөмірі қандай?",
        "Менің өтінішімнің тіркеу нөмірі қандай?"]
MIXED = "Брондау нөмірім қандай? Броньды тегін жоюға бола ма?"


def measure(data: Path, repeats: int = 5) -> dict:
    with LegalIndex(data / "search.sqlite3") as index:
        app = WebApp(AnswerService(index, Ollama("qwen3.5:4b-q4_K_M", "http://127.0.0.1:9", 5)))
        with LocalServer(("127.0.0.1", 0), handler_for(app)) as server:
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            api = Api(f"http://127.0.0.1:{server.server_port}{API}", timeout=60)
            rows = []
            for question in PURE:
                walls = []
                for _ in range(repeats):
                    started = time.perf_counter()
                    reply = api.call("POST", "/resident/answers", {"question": question, "mode": "C"})
                    walls.append(time.perf_counter() - started)
                body = reply.body
                rows.append({"question": question, "http_status": reply.status, "status": body.get("status"),
                             "llm_calls": body.get("llm_calls"), "citations": body.get("citations"),
                             "retrieved": body.get("retrieved"), "abstain": body.get("abstain"),
                             "server_latency_s": body.get("latency_s"),
                             "wall_s": {"min": min(walls), "median": statistics.median(walls), "max": max(walls)}})
            mixed = api.call("POST", "/resident/answers", {"question": MIXED, "mode": "C"})
            server.shutdown()
            worker.join()
    return {"kind": "real_http_local_index_no_model", "machine": platform.platform(), "processor": platform.processor(),
            "repeats": repeats, "pure": rows,
            "mixed": {"question": MIXED, "http_status": mixed.status, "body": mixed.body,
                      "meaning": "goes to generation; without a model this is a technical error, not a fast answer"}}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    result = measure(args.data, args.repeats)
    if args.out:
        atomic_write_json(args.out, result)
    for row in result["pure"]:
        print(f"{row['http_status']} {row['status']} llm_calls={row['llm_calls']} "
              f"wall median {row['wall_s']['median'] * 1000:.1f} ms max {row['wall_s']['max'] * 1000:.1f} ms")
    print("mixed:", result["mixed"]["http_status"], result["mixed"]["body"])


if __name__ == "__main__":
    main()
