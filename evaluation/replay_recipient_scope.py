"""Replay recorded, already generated claims through the current deterministic scope check."""
import argparse
from dataclasses import asdict
from hashlib import sha256
import json
from pathlib import Path

from dalel.answer import MISSING, Source, blocks
from dalel.claim_scope import constrain_scope
from dalel.contracts import Claim, Evidence, Passage

OBS = Path(__file__).resolve().parents[1] / "docs/evaluation/observations"


def replay(path):
    body = path.read_bytes()
    payload = json.loads(body)
    answer = payload["answer"]
    claims = [Claim(**{**row, "evidence": [Evidence(**ev) for ev in row["evidence"]]})
              for row in answer["claims"]]
    found = {row["chunk_id"]: Passage(**row) for row in payload["found"]}
    # Restrict evidence to the exact transmitted windows and units of the one archived response.
    sources = [Source(found[s["chunk_id"]], tuple((str(i), Evidence(**ev)) for i, ev in enumerate(s["units"])))
               for s in payload["sent"] if s["citable"]]
    result = constrain_scope(claims, blocks(answer["question"]), sources, MISSING)
    return {"input": path.relative_to(OBS).as_posix(), "input_sha256": sha256(body).hexdigest(),
            "question": answer["question"], "identical_claims": result == claims,
            "before": [asdict(c) for c in claims], "after": [asdict(c) for c in result]}


def capture():
    m2 = replay(OBS / "two-source-c319f03/extra-m2/full.json")
    forwards = []
    for case in ("holiday", "marriage"):
        for variant in ("full", "reduced"):
            record = replay(OBS / "two-source-222d18a" / case / (variant + ".json"))
            forwards.append({key: record[key] for key in ("input", "input_sha256", "identical_claims")})
    return {"kind": "offline_replay_of_archived_claims", "new_model_calls": 0,
            "unusual_rewording": m2, "required_forward_controls": forwards}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(capture(), stream, ensure_ascii=False, indent=2)
        stream.write("\n")

