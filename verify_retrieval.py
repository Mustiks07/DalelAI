"""Reproduce the retrieval check used to compare the Co-Pilot 2026 cases.

Run with Python 3: python verify_retrieval.py
The check downloads the pinned public corpus (about 52 MB), the 122 open
questions, and the partner's example predictions. It does not run a language
model or write data to disk. The gold articles are used only for scoring.

A pair counts when a gold article appears among the top five results for
both the original question and its noisy version.
"""

import urllib.request, json, re, math, collections, concurrent.futures, time
base = 'https://huggingface.co/datasets/bigdata-blockchain-center/itfest2026-kazakh-legal-rag/resolve/436fbad5fac76f5d98225e4ad676bdb8029cb935/'

def get(p):
    with urllib.request.urlopen(base + p, timeout=45) as r:
        return [json.loads(l) for l in r.read().splitlines() if l.strip()]
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
    corpus, questions, base_run = ex.map(get, ['data/corpus.jsonl', 'data/dev_questions.jsonl', 'kit/runs/example_bm25.jsonl'])
print('inputs', len(corpus), len(questions), len(base_run), flush=True)
source = 'абвгғдеёжзийкқлмнңоөпрстуұүфхһцчшщъыіьэюяә'
target = 'a b v g ğ d e io j z i i k q l m n ñ o ö p r s t u ū ü f h h ts ch ş şş _ y ı _ e iu ia ä'.split()
assert len(source) == len(target)
trans = str.maketrans({c: '' if val == '_' else val for c, val in zip(source, target)})
rx = re.compile('[^\\W_]+')

def tok(s):
    return rx.findall(s.lower().translate(trans))

def is_latin(s):
    letters = [c for c in s if c.isalpha()]
    return bool(letters) and sum((c.isascii() or ord(c) < 592 for c in letters)) / len(letters) > 0.5
words = {w for q in questions if is_latin(q['question']) for w in tok(q['question'])}
inv = collections.defaultdict(list)
lengths = []
for i, d in enumerate(corpus):
    tokens = tok(d['title'] + ' ' + d['text'])
    lengths.append(len(tokens))
    for w, n in collections.Counter((w for w in tokens if w in words)).items():
        inv[w].append((i, n))
N = len(corpus)
avg = sum(lengths) / N

def search(q):
    score = collections.defaultdict(float)
    for w in sorted(set(tok(q))):
        df = len(inv[w])
        idf = math.log1p((N - df + 0.5) / (df + 0.5))
        for i, c in inv[w]:
            score[i] += idf * c * 1.9 / (c + 0.9 * (0.6 + 0.4 * lengths[i] / avg))
    return [corpus[i]['doc_id'] for i in sorted(score, key=lambda i: (-score[i], i))[:5]]
b = {p['id']: p['retrieved'][:5] for p in base_run}
out = {q['id']: search(q['question']) if is_latin(q['question']) else b[q['id']] for q in questions}
byid = {q['id']: q for q in questions}
for name, run in [('published', b), ('latin_index', out)]:
    hits = {i: bool(set(docs) & set(byid[i]['gold_articles'])) for i, docs in run.items()}
    pairs = [q for q in questions if q.get('noise_type')]
    print(name, 'latin routing', sum((is_latin(q['question']) for q in questions)), 'all pairs', sum((hits[q['id']] and hits[q['id'].split('_')[0]] for q in pairs)), len(pairs))
    for t in ['lat', 'nokz', 'typo']:
        subset = [q for q in pairs if q['noise_type'] == t]
        print(t, 'pair', sum((hits[q['id']] and hits[q['id'].split('_')[0]] for q in subset)), 'noisy alone', sum((hits[q['id']] for q in subset)), 'n', len(subset))
    print('clean', sum((hits[q['id']] for q in questions if not q.get('noise_type'))))
