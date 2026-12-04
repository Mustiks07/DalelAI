"""Apply the current partial-answer scorer to immutable, previously verified local trial responses."""
import argparse
import hashlib
import json
from pathlib import Path

from .api import Reply
from .references import load_cases, load_corpus, quote_span
from .trials import ablation, removal_set, sent_ids


class ArchivedResponse:
    def __init__(self, body, trial_id, removed):
        self.body = body
        self.trial_id = trial_id
        self.removed = removed

    def ablate(self, trial_id, exclude):
        if trial_id != self.trial_id or list(exclude) != self.removed:
            raise ValueError("Archive does not correspond to the requested ablation.")
        return Reply(200, self.body, 0)


def rescore(directory, corpus, scorer=ablation):
    verify = json.loads((directory / "verification.json").read_bytes())
    rows = []
    for case in load_cases():
        spans = {part["key"]: quote_span(corpus, part["doc_id"], part["quote"]) for part in case["parts"]}
        papers = {}
        for kind, metadata in verify[case["id"]].items():
            raw = (directory / metadata["file"]).read_bytes()
            if hashlib.sha256(raw).hexdigest() != metadata["sha256"]:
                raise ValueError(f"Archived HTTP bytes changed: {metadata['file']}")
            papers[kind] = json.loads(raw)
        full = papers.pop("full")
        for kind, body in papers.items():
            if kind not in ("reduced", "reverse"):
                raise ValueError(f"Unknown archived run {kind!r}")
            left, right = case["parts"]
            removed, kept = (right, left) if kind == "reduced" else (left, right)
            sent = sent_ids(full)
            expected = verify[case["id"]][kind]["removed"]
            if removal_set(full["found"], sent, removed) != expected:
                raise ValueError("Requested removal differs from archived operator action.")
            replay = ArchivedResponse(body, full["trial_id"], expected)
            scored = scorer(replay, full["trial_id"], full["found"], sent, case, removed, kept, spans, corpus)
            rows.append({"case": case["id"], "variant": kind, "correct_partial": scored["correct_partial"],
                         "status": scored.get("status"), "kept_supported": scored.get("kept_supported"),
                         "gap_marked": scored.get("gap_marked"), "checks": scored.get("checks"),
                         "claim_bindings": scored.get("claim_bindings")})
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directories", nargs="+", type=Path)
    parser.add_argument("--corpus", type=Path, default=Path("data/corpus.jsonl"))
    args = parser.parse_args()
    corpus = load_corpus(args.corpus)
    print(json.dumps({d.name: rescore(d, corpus) for d in args.directories}, ensure_ascii=False, indent=2))
