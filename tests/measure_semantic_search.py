"""Optional offline pilot on five published multipart questions and two resident cases."""

import argparse
import json
import os
import sys
from pathlib import Path
from time import perf_counter

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from dalel.retrieval import LegalIndex, _parts
from research.check_passage_search import SCENARIO_REFERENCES, SCENARIOS


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--index", type=Path, required=True)
    p.add_argument("--questions", type=Path, required=True)
    p.add_argument("--model-dir", type=Path, required=True)
    args = p.parse_args()
    if not args.model_dir.is_dir():
        p.error("Pass an existing local model directory")
    os.environ["HF_HUB_OFFLINE"] = "1"
    import torch
    from sentence_transformers import SentenceTransformer

    torch.set_num_threads(2)
    model = SentenceTransformer(str(args.model_dir), device="cpu", local_files_only=True)
    data = [json.loads(line) for line in args.questions.read_text(encoding="utf-8-sig").splitlines()]
    items = [(r["id"], r["question"]) for r in data if r["level"] == "complex"] + SCENARIOS
    runs = {}
    with LegalIndex(args.index) as ix:
        for label, question in items:
            started = perf_counter()
            passages = ix.search(question, limit=60)
            parts = _parts(question) or [question]
            vectors = model.encode(
                parts + [p.title + " " + p.text for p in passages],
                batch_size=12,
                normalize_embeddings=True,
                show_progress_bar=False,
            )
            similarity = vectors[: len(parts)] @ vectors[len(parts) :].T
            scores = [
                0.7 * max(similarity[:, i]) + 0.3 * p.score / passages[0].score
                for i, p in enumerate(passages)
            ]
            order = sorted(range(len(passages)), key=lambda i: -scores[i])
            runs[label] = (
                [p.doc_id for p in passages[:5]],
                [passages[i].doc_id for i in order[:5]],
                perf_counter() - started,
            )
    # References are used only to evaluate completed rankings.
    references = {row["id"]: row["gold_articles"] for row in data}
    references.update(SCENARIO_REFERENCES)
    for label, (lex, semantic, elapsed) in runs.items():
        required = set(references[label])
        print(
            label,
            f"{elapsed:.2f}s",
            f"all sparse={required.issubset(lex)}",
            f"all hybrid={required.issubset(semantic)}",
            semantic,
        )


if __name__ == "__main__":
    main()
