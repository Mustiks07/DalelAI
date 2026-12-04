"""Test stub with the output shape of the partner evaluator; never used for real numbers."""
import argparse
import json
import re

REFUSAL = re.compile(r"корпуст[аы]\s+(жауап|ақпарат|норма)\w*\s+жоқ|жауап\s+бере\s+алмаймын|ақпарат\s+жеткіліксіз|нормасы\s+жоқ|нет\s+(ответа|информации)", re.I)


def art(x):
    return str(x).split("#")[0].strip()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--gold")
    parser.add_argument("--pred", nargs="+")
    parser.add_argument("--out")
    a, _ = parser.parse_known_args()
    gold = [json.loads(line) for line in open(a.gold, encoding="utf-8") if line.strip()]
    result = {}
    for spec in a.pred:
        name = spec.split("=", 1)[0]
        groups = {}
        for g in gold:
            grp = g["level"]
            groups.setdefault(grp, {"n": 0, "recall@5": 0.5, "token_f1": 0.25})["n"] += 1
        groups["MACRO"] = {"recall@5": 0.5, "token_f1": 0.25}
        result[name] = groups
    json.dump(result, open(a.out, "w", encoding="utf-8"))
    print("stub evaluator")
