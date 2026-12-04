"""Verify archived HTTP bytes, transmitted corpus ranges and per-section evidence without an LLM."""
import argparse
import hashlib
import json
from pathlib import Path

from .api import check_answer
from .references import load_cases, load_corpus, quote_span
from .trials import check_found, removal_set, sent_ids


def verify(directory, corpus_path):
    cases = load_cases()
    report = {}
    corpus = load_corpus(corpus_path)
    generation = None
    for case in cases:
        if not (directory / case["id"] / "full.json").is_file():
            raise ValueError(f"{case['id']}: missing required full HTTP response")
        records = {}
        for name in ("full", "reduced", "reverse"):
            file = directory / case["id"] / (name + ".json")
            if not file.is_file():
                if name == "reduced":
                    raise ValueError(f"{file}: missing required HTTP response")
                continue
            raw = file.read_bytes()
            result = json.loads(raw)
            a = result["answer"]
            if generation is None:
                generation = result["generation"]
            if generation != result["generation"]:
                raise ValueError(f"{file}: the model weights or generation settings changed")
            if a["question"] != case["question"] or a["mode"] != "C":
                raise ValueError(f"{file}: wrong original question or mode")
            errors = check_found(result["found"], corpus) + check_answer(a, corpus)["problems"]
            if errors:
                raise ValueError(f"{file}: {errors}")
            all_units = [unit for item in result["sent"] for unit in item["units"]]
            eligible = [unit for item in result["sent"] if item["citable"] for unit in item["units"]]
            passages = {p["chunk_id"]: p for p in result["found"]}
            for e in all_units:
                passage = passages[e["chunk_id"]]
                if not (e["doc_id"] == passage["doc_id"] and passage["start"] <= e["start"] < e["end"] <= passage["end"]):
                    raise ValueError(f"{file}: unit outside its original retrieved passage")
                if corpus[e["doc_id"]]["text"][e["start"]:e["end"]] != e["quote"]:
                    raise ValueError(f"{file}: sent span outside corpus")
            if any(e not in eligible for c in a["claims"] for e in c["evidence"]):
                raise ValueError(f"{file}: claim relies on an unsent or ineligible unit")
            if sent_ids(result) != a["retrieved"]:
                raise ValueError(f"{file}: sent and retrieved disagree")
            removed = []
            if name == "full":
                full = result
            else:
                part = case["parts"][1 if name == "reduced" else 0]
                removed = removal_set(full["found"], sent_ids(full), part)
                if not removed or full["trial_id"] != result["trial_id"] or full["found"] != result["found"]:
                    raise ValueError(f"{file}: changed trial or original search")
                if result["sent"] != [s for s in full["sent"] if s["chunk_id"] not in removed]:
                    raise ValueError(f"{file}: unexpected retained context")
            bindings = []
            for i, part in enumerate(case["parts"], 1):
                span = quote_span(corpus, part["doc_id"], part["quote"])
                supported = [c for c in a["claims"] if c["status"] == "supported" and any(
                    span.overlaps(e["doc_id"], e["start"], e["end"]) for e in c["evidence"])]
                bindings.append({"part": part["key"], "ref_doc_id": span.doc_id,
                                 "basis_sent": any(e["doc_id"] == span.doc_id and e["start"] <= span.start
                                                   and e["end"] >= span.end for e in eligible),
                                 "cited_in_sections": [c["section"] for c in supported],
                                 "expected_section_with_citation": any(c["section"] == i for c in supported),
                                 "missing_in_expected_section": any(c["section"] == i and c["status"] == "missing" for c in a["claims"])})
            records[name] = {"file": f"{case['id']}/{file.name}", "sha256": hashlib.sha256(raw).hexdigest(),
                             "top5": [p["doc_id"] for p in full["found"][:5]], "sent": sent_ids(result),
                             "removed": removed, "status": a["status"], "latency_s": a["latency_s"],
                             "llm_calls": a["llm_calls"], "parts": bindings}
        report[case["id"]] = records
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--corpus", type=Path, default=Path("data/corpus.jsonl"))
    args = parser.parse_args()
    print(json.dumps(verify(args.directory, args.corpus), ensure_ascii=False, indent=2))
