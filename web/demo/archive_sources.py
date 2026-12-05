"""Export the read-only articles used in recorded demos from the matching local API."""
import argparse
import hashlib
import json
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[2]

def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pages", type=Path, help="Existing GitHub Pages checkout")
    parser.add_argument("--api", default="http://127.0.0.1:8070/api/v1")
    args = parser.parse_args()
    output = args.pages / "sources"
    if not (args.pages / "connection.json").is_file():
        parser.error("Expected a Pages checkout with connection.json")

    def read(route):
        with urlopen(args.api.rstrip("/") + "/" + route, timeout=25) as response:
            return json.load(response)

    pairs = json.loads((ROOT / "web/public/examples/search-pairs.json").read_bytes())
    if read("health")["snapshot"] != pairs["snapshot"]:
        raise ValueError("The running corpus and the recorded search use different snapshots")
    ids = set(pairs["titles"])
    # The answer comparison and the two-source experiments have separate source lists.
    files = [ROOT / "web/public/examples/holiday-case.json"]
    for series in ("two-source-222d18a", "two-source-c319f03", "d057-abc-01", "adult-surname-0535fb8",
                   "mixed-record-f25e619", "mixed-record-179aaad"):
        files.extend((ROOT / "docs/evaluation/observations" / series).rglob("*.json"))
    for path in files:
        ids.update(re.findall(r"\b[A-Z][A-Z0-9_]+:\d+(?:-\d+)?", path.read_text("utf-8-sig")))

    def fetch(doc):
        article = read("articles/" + doc)
        refs = read("articles/" + doc + "/references")
        if article["doc_id"] != doc or refs["doc_id"] != doc:
            raise ValueError("Unexpected article for " + doc)
        return doc, article, refs

    groups = defaultdict(dict)
    with ThreadPoolExecutor(max_workers=4) as pool:
        for doc, article, refs in pool.map(fetch, sorted(ids)):
            groups[article["act_id"]][doc] = {"article": article, "references": refs}
    manifest = {}
    output.mkdir(exist_ok=True)
    for act, items in groups.items():
        data = encode(items)
        digest = hashlib.sha256(data).hexdigest()[:12]
        filename = f"archive-{act}-{digest}.json"
        (output / filename).write_bytes(data)
        manifest.update({doc: filename for doc in items})
    (output / "recorded-index.json").write_bytes(encode({"snapshot": pairs["snapshot"], "files": manifest}))
    print(f"Archived {len(manifest)} articles and their references in {len(groups)} files.")

if __name__ == "__main__":
    main()
