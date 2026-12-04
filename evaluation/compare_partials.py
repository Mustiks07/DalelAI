"""Compare the two local generators on identical full and reduced contexts."""
import argparse
import os
import shutil
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from threading import Thread

from dalel.answer import AnswerService
from dalel.ollama import DEFAULT_MODEL, DEFAULT_URL, GENERATION_OPTIONS, Ollama, ServiceError, local_url
from dalel.retrieval import IndexError as SearchIndexError, LegalIndex
from dalel.server import API, PROJECT, LocalServer, WebApp, handler_for
from dalel.windows import check_index
from .api import Api
from .common import atomic_write_json, atomic_write_text, environment, fingerprint, git_state, ollama_state
from .compare_models import VramSampler
from .references import load_cases, load_corpus
from .trials import run_case, summarize


@contextmanager
def local_api(index, model):
    with LocalServer(("127.0.0.1", 0), handler_for(WebApp(AnswerService(index, model)))) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield Api(f"http://127.0.0.1:{server.server_port}{API}", timeout=model.timeout + 60)
        finally:
            server.shutdown()
            worker.join()


def variants(case):
    yield "full", case["full"]
    yield from zip(("reduced", "reverse"), case.get("ablations", []))


def contexts(results, model, digest):
    """Only successful responses from the specified weights count as a comparable pair."""
    keys = {}
    for case in results:
        for variant, run in variants(case):
            raw = run.get("response") or {}
            gen = raw.get("generation") or {}
            if (gen.get("model"), gen.get("digest"), gen.get("options")) != (model, digest, GENERATION_OPTIONS):
                continue
            if "found" in raw and "sent" in raw and run.get("http_status") == 200:
                keys[case["case"] + "/" + variant] = fingerprint([case["question"], raw["found"], raw["sent"]])
    return keys


def review(record):
    lines = ["# Проверка частичных ответов на двух моделях", "",
             "Оба генератора получили одни вопросы. Для сопоставления сверены исходная выдача и текст, реально переданный модели.",
             f"Совпадающие входы у обеих моделей: {record['matched_contexts']}/{record['expected_contexts']}.",
             f"GPU: {record['environment']['gpu'] or 'нет данных'}.", "",
             "Автоматические проверки различают наличие контрольной цитаты и отметки о пропуске. "
             "Смысл каждого вывода, исключения и посторонние утверждения оцениваются по тексту ниже."]
    for name, entry in record["models"].items():
        lines += ["", f"## {name}", ""]
        if "error" in entry:
            lines.append(f"Техническая ошибка: {entry['error']}.")
            continue
        lines += [f"Digest: `{entry['digest']}`. Пик общей занятой VRAM по nvidia-smi, МиБ: {entry['vram']['peak_mib']}.",
                  f"Результаты всех проверок и точная выдача: [{name}](./comparison.json)."]
        for case in entry["results"]:
            lines.extend(["", f"### {case['case']}", "", case["question"]])
            for variant, run in variants(case):
                answer = (run.get("response") or {}).get("answer")
                if not answer:
                    lines.append(f"- **{variant}**: {run.get('outcome', 'ответ недоступен')}.")
                    continue
                lines.extend(["", f"**{variant}** · {answer['status']} · {answer['latency_s']} с"])
                for claim in answer["claims"]:
                    lines.append(f"- [{claim['status']}] {claim['text']}")
                    for ev in claim["evidence"]:
                        lines.append(f"  - {ev['doc_id']} [{ev['start']}, {ev['end']}): {ev['quote']}")
    return "\n".join(lines) + "\n"


def compare(data, out, url, models, timeout):
    url = local_url(url)
    if len(models) != 2 or models[0] == models[1]:
        raise ValueError("Choose two distinct local model tags.")
    out.mkdir(parents=True, exist_ok=False)
    cases = load_cases()
    corpus = load_corpus(data / "corpus.jsonl")
    record = {"started": datetime.now(timezone.utc).isoformat(), "product": git_state(PROJECT),
              "environment": environment(url, None), "generation_options": GENERATION_OPTIONS,
              "models": {}, "expected_contexts": len(cases) * 3, "matched_contexts": 0}
    with LegalIndex(data / "search.sqlite3") as index:
        check_index(index, data / "corpus.jsonl")
        record["corpus_sha256"] = index.metadata["corpus_sha256"]
        record["snapshot"] = index.metadata["snapshot"]
        for name in models:
            print(f"{name}: {out}", flush=True)
            model = Ollama(name, url, timeout)
            entry = record["models"][name] = {"results": [], "context_hashes": {}}
            before = ollama_state(url, name)
            cmd = shutil.which("nvidia-smi")
            sampler = VramSampler([cmd] if cmd else None)
            sampler.start()
            try:
                entry["digest"] = model.weight_digest()
                if any(other.get("digest") == entry["digest"] for tag, other in record["models"].items() if tag != name):
                    entry["error"] = "two_tags_share_the_same_weights"
                    continue
                entry["loaded_before"] = before.get("loaded")
                with local_api(index, model) as api:
                    for case in cases:
                        entry["results"].append(run_case(api, case, corpus))
                        atomic_write_json(out / "comparison.json", record)
                entry["summary"] = summarize(entry["results"])
                entry["context_hashes"] = contexts(entry["results"], name, entry["digest"])
            except ServiceError as exc:
                entry["error"] = exc.code
            finally:
                entry["vram"] = sampler.stop()
                entry["loaded_after"] = ollama_state(url, name)
                atomic_write_json(out / "comparison.json", record)
    left, right = (record["models"][m]["context_hashes"] for m in models)
    record["matched_contexts"] = sum(value == right.get(key) for key, value in left.items())
    atomic_write_json(out / "comparison.json", record)
    atomic_write_text(out / "review.md", review(record))
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--out", type=Path)
    parser.add_argument("--models", nargs=2, default=[DEFAULT_MODEL, "qwen3:8b-q4_K_M"])
    parser.add_argument("--ollama-url", default=os.environ.get("DALEL_OLLAMA_URL", DEFAULT_URL))
    parser.add_argument("--timeout", type=float, default=600)
    args = parser.parse_args()
    out = args.out or Path("runs/partial-models") / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    try:
        result = compare(args.data, out, args.ollama_url, args.models, args.timeout)
    except (OSError, ValueError, SearchIndexError, ServiceError) as exc:
        parser.exit(2, str(exc) + "\n")
    print(f"{result['matched_contexts']}/{result['expected_contexts']} identical contexts. {out / 'review.md'}")
    return 0 if result["matched_contexts"] == result["expected_contexts"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
