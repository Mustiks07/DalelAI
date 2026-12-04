"""Live acceptance run of the evidence fixes on a real local model (for the team's laptop).

    python -m evaluation.evidence_live_run --data data --model qwen3.5:4b-q4_K_M --out runs/evidence-live/4b
    python -m evaluation.evidence_live_run --data data --model qwen3:8b-q4_K_M --out runs/evidence-live/8b

One in-process HTTP server of the current checkout per model (same corpus, index, packing and
generation settings). It records, for every request, the question, the frozen found list, the
units actually sent, claims with evidence, status, llm_calls and latency, plus an empty field
for the human semantic rating ("quote verbatim / conclusion follows / answers the question"):
- D-019 and D-019_nokz through /answers;
- both two-source cases through /trials: full, second basis removed, first basis removed;
- the same cases with the sub-questions in reversed order and a paraphrase (control wordings);
- personal-record requests through /resident/answers (pure, other name, policy, mixed, negative).
Nothing here sees gold answers; the trial scorer runs afterwards on the saved responses.
A run with a substituted model (--synthetic) only checks the plumbing and is labelled so.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

from dalel.ollama import Ollama
from dalel.retrieval import LegalIndex
from dalel.server import PROJECT

from .common import atomic_write_json, git_state
from .compare_partials import local_api
from .references import load_cases, load_corpus
from .trials import run_case, summarize

D019 = ["Туберкулезбен ауыратын адамдарды мәжбүрлеп емдеуге жіберудің негіздері қандай?",
        "Туберкулезбен ауыратын адамдарды мажбурлеп емдеуге жиберудин негиздери кандай?"]
# (question, sub-questions reversed relative to the reference case)
CONTROL_WORDINGS = {
    "holiday": [("Ақшалай төлемді таңдасам, ең төменгі мөлшері қанша? Мереке күні жұмыс істедім, оның орнына басқа "
                 "демалыс күнін таңдай аламын ба?", True),
                ("Мерекеде жұмысқа шықтым. Ақша орнына бос күн алуға бола ма? Ақша алсам, кемінде қанша төленеді?", False)],
    "marriage": [("Әрқайсымыз өз тегімізді сақтай аламыз ба? Некені тіркеуге екеуміз де келуіміз керек пе?", True),
                 ("Неке қиғанда әрқайсымыз бұрынғы тегімізде қала аламыз ба? Тіркеу кезінде екеуміз де болуымыз шарт па?",
                  True)],
}
RECORDS = [
    ("pure", "Менің атым Меруерт Қанатқызы. Қонақүйдегі брондау нөмірім қандай?"),
    ("pure_other_name", "Менің атым Айбек Серікұлы. Әуе билетімнің нөмірі қандай?"),
    ("pure_policy", "Сақтандыру полисімнің нөмірі қандай?"),
    ("mixed", "Брондау нөмірім қандай? Броньды тегін жоюға бола ма?"),
    ("negative_how_to_find", "Брондау нөмірін қалай білуге болады?"),
    ("negative_number_given", "Менің брондау нөмірім 4471. Оны тегін ауыстыруға бола ма?"),
]
HUMAN = {"quote_verbatim": None, "conclusion_follows": None, "answers_question": None, "reviewer": None}


class SyntheticModel:
    """Plumbing check only: every part is answered as missing; never a model result."""
    model = "synthetic-plumbing-check"
    timeout = 30

    def slot(self):
        from contextlib import nullcontext
        return nullcontext()

    def ready(self):
        return True

    def weight_digest(self):
        return "synthetic"

    def generate(self, messages, schema=None):
        prompt = json.loads(messages[-1]["content"])
        count = prompt.get("question_block_count", 1)
        return json.dumps({"claims": [{"section": i, "part": "бөлім", "refs": [], "status": "missing",
                                       "text": "Синтетикалық тексеру."} for i in range(1, count + 1)]})


def run(data: Path, model, out: Path) -> dict:
    cases = load_cases()
    corpus = load_corpus(data / "corpus.jsonl")
    record = {"started": datetime.now(timezone.utc).isoformat(), "product": git_state(PROJECT),
              "model": getattr(model, "model", None), "synthetic": isinstance(model, SyntheticModel),
              "d019": [], "trials": [], "control_wordings": [], "records": []}
    with LegalIndex(data / "search.sqlite3") as index, local_api(index, model) as api:
        record["corpus_sha256"] = index.metadata.get("corpus_sha256")
        health = api.health()
        record["health"] = health.body
        for question in D019:
            reply = api.answer(question, "C")
            record["d019"].append({"question": question, "http_status": reply.status, "wall_s": round(reply.wall_s, 3),
                                   "response": reply.body, "human_rating": dict(HUMAN)})
            atomic_write_json(out / "evidence-live.json", record)
        for case in cases:
            record["trials"].append(run_case(api, case, corpus))
            atomic_write_json(out / "evidence-live.json", record)
        for case in cases:
            for question, reversed_order in CONTROL_WORDINGS[case["id"]]:
                variant = dict(case, question=question)
                if reversed_order:  # the scorer binds claims to parts by section number
                    variant["parts"] = list(reversed(case["parts"]))
                result = run_case(api, variant, corpus)
                result["human_rating"] = dict(HUMAN)
                record["control_wordings"].append(result)
                atomic_write_json(out / "evidence-live.json", record)
        for kind, question in RECORDS:
            reply = api.call("POST", "/resident/answers", {"question": question, "mode": "C"})
            record["records"].append({"kind": kind, "question": question, "http_status": reply.status,
                                      "wall_s": round(reply.wall_s, 3), "response": reply.body})
    record["trial_summary"] = summarize(record["trials"])
    atomic_write_json(out / "evidence-live.json", record)
    return record


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--model", default="qwen3.5:4b-q4_K_M")
    parser.add_argument("--ollama-url", default=None)
    parser.add_argument("--timeout", type=float, default=900)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--synthetic", action="store_true", help="plumbing check without a model; not a result")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    model = SyntheticModel() if args.synthetic else Ollama(args.model, args.ollama_url, args.timeout)
    record = run(args.data, model, args.out)
    s = record["trial_summary"]
    print(f"model {record['model']} synthetic={record['synthetic']} product {record['product'].get('sha')}")
    print("trials: supported", s["supported_claims"], "required partials", s["correct_partials"],
          "opposite side", s["opposite_side"], "both in top-5", s["both_bases_top5"])
    for row in record["d019"]:
        body = row["response"] or {}
        print("D-019:", row["http_status"], body.get("status"), body.get("citations"), body.get("llm_calls"), body.get("latency_s"))
    for row in record["records"]:
        body = row["response"] or {}
        print("record", row["kind"], row["http_status"], body.get("status"), "llm_calls", body.get("llm_calls"), row["wall_s"])
    print(f"written {args.out / 'evidence-live.json'}")


if __name__ == "__main__":
    main()
