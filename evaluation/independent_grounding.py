"""Replay frozen claims through a selected checkout's real answer pipeline, without a model or network."""
from __future__ import annotations

import argparse
from contextlib import nullcontext
from dataclasses import asdict, fields
import hashlib
import json
from pathlib import Path
import subprocess
import sys


CASES = Path(__file__).parent / "cases" / "independent_grounding_21.json"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class FixedResponse:
    def __init__(self, claims):
        self.payload = json.dumps({"claims": claims}, ensure_ascii=False)
        self.stub_calls = 0

    def slot(self):
        return nullcontext()

    def generate(self, messages, *, schema):
        self.stub_calls += 1
        return self.payload


def inspect(root, corpus, cases_path, level="service"):
    sys.path.insert(0, str(root))
    from dalel.answer import AnswerService, Context, Source, _parse_claims, blocks
    from dalel.contracts import Article, Passage, SNAPSHOT, evidence_for
    from dalel.prepare import FILES
    from dalel.search_storage import spans

    frozen = json.loads(cases_path.read_bytes())
    if SNAPSHOT != frozen["corpus_snapshot"] or digest(corpus) != FILES[0][2]:
        raise ValueError("The corpus or product snapshot differs from the frozen source.")
    docs = {u["doc_id"] for u in frozen["units"].values()}
    articles = {}
    with corpus.open(encoding="utf-8") as stream:
        for line in stream:
            raw = json.loads(line)
            if raw["doc_id"] in docs:
                articles[raw["doc_id"]] = Article(**{f.name: raw[f.name] for f in fields(Article)})
    units = {}
    for name, spec in frozen["units"].items():
        a = articles[spec["doc_id"]]
        for n, (lo, hi, _) in enumerate(spans(a.text)):
            if lo <= spec["start"] < spec["end"] <= hi:
                p = Passage(a.doc_id, f"{a.doc_id}#{n}", lo, hi, a.text[lo:hi], a.title, a.act_status,
                            a.repealed_article, a.valid_from, a.valid_until, 0)
                ev = evidence_for(a, p, spec["start"], spec["end"])
                if ev.quote != spec["quote"] or a.repealed_article or a.act_status != "in_force":
                    raise ValueError(f"Frozen evidence changed at {name}")
                units[name] = (p, ev)
                break
        else:
            raise ValueError(f"No complete search window for {name}")

    rows = []
    stub_responses = 0
    for case in frozen["cases"]:
        sources = {}
        refs = {}
        for name in case["units"]:
            p, ev = units[name]
            if p.chunk_id not in sources:
                sources[p.chunk_id] = (p, [])
            _, collected = sources[p.chunk_id]
            rank = list(sources).index(p.chunk_id) + 1
            key = f"s{rank}.{len(collected) + 1}"
            collected.append((key, ev))
            refs[name] = key
        sent = tuple(Source(p, tuple(pairs)) for p, pairs in sources.values())
        ctx = Context(tuple(s.passage for s in sent), sent, frozenset(sources))
        raw_claims = [{"section": c["section"], "part": c["part"], "text": c["text"],
                       "status": "supported", "refs": [refs[c["unit"]]]} for c in case["claims"]]
        if level == "service":
            model = FixedResponse(raw_claims)
            answer = AnswerService(None, model).answer(case["question"], "C", context=ctx)
            outputs, status, abstain = answer.claims, answer.status, answer.abstain
            stub_responses += model.stub_calls
            if model.stub_calls > 1:
                raise ValueError(f"Unexpected retry for {case['id']}")
        else:
            outputs = _parse_claims({"claims": raw_claims}, blocks(case["question"]), sent)
            states = {claim.status for claim in outputs}
            abstain = states == {"missing"}
            status = "insufficient" if abstain else ("complete" if states == {"supported"} else "partial")
        if len(outputs) != len(case["claims"]):
            raise ValueError(f"Unexpected response cardinality for {case['id']}")
        claims = []
        for expected in case["claims"]:
            idx = expected["section"]
            matching = [c for c in outputs if c.section == idx]
            if len(matching) != 1:
                raise ValueError(f"Unexpected section reassignment in {case['id']}:{idx}")
            observed = matching[0]
            for ev in observed.evidence:
                if not any(ev == sent_ev for src in sent for _, sent_ev in src.units):
                    raise ValueError("Returned evidence outside the frozen context")
            if observed.status == "missing" and not observed.evidence:
                verdict = "withheld"
            elif observed.status == "supported" and observed.evidence and observed.text == expected["text"]:
                verdict = "accepted_unchanged"
            else:
                verdict = "review_changed"
            claims.append({"section":idx,"expected_support":expected["expected_support"],
                           "answerable_from_context":expected["answerable_from_context"],
                           "input_text":expected["text"],"verdict":verdict,"output":asdict(observed)})
        rows.append({"id":case["id"],"kind":case["kind"],"question":case["question"],"status":status,
                     "abstain":abstain,"sent":[s.wire() for s in sent],"claims":claims})
    runtime_files = {str(p.relative_to(root).as_posix()):digest(p) for p in sorted((root/"dalel").glob("*.py"))}
    source_head = subprocess.check_output(["git","-C",str(root),"rev-parse","HEAD"],text=True).strip()
    dirty = subprocess.check_output(["git","-C",str(root),"status","--porcelain","--","dalel"],text=True)
    if dirty:
        raise ValueError("Product runtime contains uncommitted changes; use the fixed commit.")
    return {"runtime_head":source_head,"runtime_files":runtime_files,"frozen_file_sha256":digest(cases_path),
            "corpus_sha256":digest(corpus),"evaluation_level":level,"fresh_model_calls":0,"stub_responses":stub_responses,"rows":rows}


def differences(before, after):
    if (before["frozen_file_sha256"],before["corpus_sha256"]) != (after["frozen_file_sha256"],after["corpus_sha256"]):
        raise ValueError("Different corpus or probes; cannot compare.")
    if before.get("evaluation_level", "service") != after.get("evaluation_level", "service"):
        raise ValueError("Different execution levels; cannot measure a runtime change.")
    old = {r["id"]:r for r in before["rows"]}
    if set(old) != {r["id"] for r in after["rows"]}:
        raise ValueError("Incomplete row sets")
    changed = []
    for row in after["rows"]:
        original = old[row["id"]]
        if original["sent"] != row["sent"]:
            raise ValueError("Different input context between runtime versions")
        for prev, cur in zip(original["claims"],row["claims"],strict=True):
            if prev != cur:
                changed.append({"id":row["id"],"section":cur["section"],"before":prev,"after":cur})
    return changed


def compact_comparison(before, after):
    differences(before, after)
    def result(item):
        output = item["output"]
        return {"verdict": item["verdict"], "status": output["status"], "text": output["text"],
                "citations": [[e["doc_id"], e["start"], e["end"]] for e in output["evidence"]]}
    rows = []
    by_id = {row["id"]: row for row in before["rows"]}
    for row in after["rows"]:
        prev = by_id[row["id"]]
        claims = []
        for old, new in zip(prev["claims"], row["claims"], strict=True):
            first, last = result(old), result(new)
            claims.append({"section": old["section"], "expected_support": old["expected_support"],
                           "answerable_from_context": old["answerable_from_context"],
                           "before": first, "after": last if first != last else "same_as_before"})
        rows.append({"id": row["id"], "statuses": [prev["status"], row["status"]], "claims": claims})
    return {"before_sha": before["runtime_head"], "after_sha": after["runtime_head"],
            "evaluation_level": after.get("evaluation_level", "service"),
            "corpus_sha256": after["corpus_sha256"], "fresh_model_calls": 0,
            "frozen_file_bytes_sha256": after["frozen_file_sha256"], "rows": rows}


def write_new(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8") as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2)
        stream.write("\n")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime",type=Path,default=Path.cwd())
    parser.add_argument("--corpus",type=Path,required=True)
    parser.add_argument("--cases",type=Path,default=CASES)
    parser.add_argument("--level",choices=["service","parser"],default="service",
                        help="Use the real AnswerService with a stub (default), or isolate the lower-level claim parser.")
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--before",type=Path)
    parser.add_argument("--comparison",type=Path,help="Also write a compact per-claim report, with --before.")
    args=parser.parse_args()
    if args.comparison and not args.before:
        parser.error("--comparison requires --before")
    out=inspect(args.runtime.resolve(),args.corpus,args.cases,args.level)
    if args.before:
        previous = json.loads(args.before.read_bytes())
        out["changes"] = differences(previous, out)
        if args.comparison:
            write_new(args.comparison, compact_comparison(previous, out))
    write_new(args.out, out)
    print(f"{len(out['rows'])} cases, {sum(len(r['claims']) for r in out['rows'])} claims, 0 real model calls.")


if __name__=="__main__":
    main()
