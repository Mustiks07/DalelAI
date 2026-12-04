"""Stand-in for the shared competition CLI, for evaluator tests only.

Accepts the documented flags and writes partner-format rows. Behaviour is
steered by the FAKE_RUN environment variable (JSON):
  fail_once_ids: ids skipped on the first call that sees a missing marker file
  marker: path of that marker file
  exit_code: exit status to return after writing
  extra_field: add an unknown field to every row
  malformed_ids / malformed_modes: write those ids with a wrong field type (citations as a string)
  echo_question: repeat the question inside the answer text
"""

import argparse
import json
import os
import sys
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--questions", required=True)
parser.add_argument("--out", required=True)
parser.add_argument("--mode", default="C")
parser.add_argument("--model")
parser.add_argument("--index")
parser.add_argument("--resume", action="store_true")
args = parser.parse_args()
behaviour = json.loads(os.environ.get("FAKE_RUN", "{}"))
skip = set()
marker = behaviour.get("marker")
if marker and not Path(marker).exists():
    skip = set(behaviour.get("fail_once_ids", []))
    Path(marker).write_text("seen", encoding="utf-8")
rows = [json.loads(line) for line in Path(args.questions).read_text(encoding="utf-8").splitlines() if line.strip()]
with open(args.out, "w", encoding="utf-8", newline="\n") as stream:
    for number, row in enumerate(rows):
        if row["id"] in skip:
            continue
        sources = [] if args.mode == "A" else [f"X:{number + 1}#0", "Y:1#2"]
        answer = f"{args.model} жауабы" + (f": {row['question']}" if behaviour.get("echo_question") else "")
        out = {"id": row["id"], "answer": answer, "citations": [s.split("#")[0] for s in sources[:1]],
               "retrieved": sources, "abstain": False, "llm_calls": 1, "latency_s": 1.0 + number}
        if row["id"] in behaviour.get("malformed_ids", []) and args.mode in behaviour.get("malformed_modes", "ABC"):
            out["citations"] = ",".join(out["citations"])
        if behaviour.get("extra_field"):
            out["debug"] = True
        stream.write(json.dumps(out, ensure_ascii=False) + "\n")
print(f"fake run {args.mode} {args.model} {len(rows)}", file=sys.stderr)
sys.exit(int(behaviour.get("exit_code", 0)))
