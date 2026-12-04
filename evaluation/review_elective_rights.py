"""Check elective-rights guard using a displayed answer, archived claims, and independent legal controls."""
import argparse
from dataclasses import asdict
import json
from pathlib import Path
import re
import sys

parser = argparse.ArgumentParser(description=__doc__)
for name in ('runtime', 'response', 'archives', 'corpus', 'out'):
    parser.add_argument('--' + name, type=Path, required=True)
args = parser.parse_args()
sys.path.insert(0, str(args.runtime.resolve()))
from dalel import answer_grounding as grounding
from dalel.answer import AnswerService, Context, Source, blocks
from dalel.contracts import Evidence, Passage
from dalel.search_storage import spans
from independent_grounding import FixedResponse


def replay(body):
    answer = body['answer']
    found = tuple(Passage(**p) for p in body['found'])
    by_chunk = {p.chunk_id:p for p in found}
    sent = []
    keys = {}
    citable = set()
    for rank, src in enumerate(body['sent'], 1):
        p = by_chunk[src['chunk_id']]
        pairs = []
        for n, unit in enumerate(src['units'], 1):
            ev = Evidence(**unit)
            assert ev.doc_id == p.doc_id and ev.chunk_id == p.chunk_id
            assert p.start <= ev.start < ev.end <= p.end and p.text[ev.start-p.start:ev.end-p.start] == ev.quote
            key = f's{rank}.{n}'
            pairs.append((key, ev))
            keys[ev] = key
        sent.append(Source(p, tuple(pairs)))
        if src['citable']:
            citable.add(p.chunk_id)
    claims = [{**{k:c[k] for k in ('section', 'part', 'text', 'status')},
               'refs':[keys[Evidence(**ev)] for ev in c['evidence']]} for c in answer['claims']]
    model = FixedResponse(claims)
    result = AnswerService(None, model).answer(answer['question'], answer['mode'],
                                              context=Context(found, tuple(sent), frozenset(citable)))
    assert model.stub_calls == 1
    return dict(status=result.status, abstain=result.abstain, claims=[asdict(c) for c in result.claims])


def guard(section, text, quote):
    fn = getattr(grounding, 'choice_as_prerequisite', None)
    return bool(fn and fn(section, text, quote))


response = json.loads(args.response.read_bytes())
full = replay(response)
checked = total_files = 0
hits = []
for path in sorted(args.archives.glob('two-source-*/*/*.json')):
    body = json.loads(path.read_bytes())
    if not isinstance(body.get('answer'), dict):
        continue
    total_files += 1
    answer = body['answer']
    parts = blocks(answer['question'])
    for i, c in enumerate(answer['claims']):
        if c['status'] != 'supported' or len(c['evidence']) != 1:
            continue
        checked += 1
        section = c.get('section')
        # Legacy outputs have no section. Test every possible assignment to avoid overlooking a trigger.
        sections = [parts[section-1]] if type(section) is int and 1 <= section <= len(parts) else parts
        if any(guard(part, c['text'], c['evidence'][0]['quote']) for part in sections):
            hits.append([str(path.relative_to(args.archives).as_posix()), i])

# Source ids locate independently selected provisions in the evaluation corpus only.
targets = {'pension':('K2300000224:196','Бір мезгілде жасына байланысты зейнетақы'),
           'goods':('K990000409_:428','Тиiстi сапасы жоқ тауарды сатушы оның дайындаушысы')}
units = {}
source_articles = {}
with args.corpus.open(encoding='utf8') as stream:
    for line in stream:
        r = json.loads(line)
        for k, (doc, beginning) in targets.items():
            if r['doc_id'] != doc:
                continue
            assert r['act_status'] == 'in_force' and not r['repealed_article']
            quote = next(s.strip() for s in re.split(r'(?<=[.!?])\s+', r['text']) if s.strip().startswith(beginning))
            at = r['text'].index(quote)
            units[k] = dict(doc_id=doc, start=at, end=at+len(quote), quote=quote)
            source_articles[k] = r
q = 'Екі зейнетақыны да алуға құқығым болса, қайсысын таңдаймын?'
cases = [
    ('elective_rule','pension',q,'Екі түріне де құқығы бар адамға оның қалауы бойынша осы төлемдердің біреуі тағайындалады.',False),
    ('false_prerequisite','pension',q,'Жасына байланысты зейнетақы төлемдері тағайындалмаса, еңбек сіңірген жылдары үшін зейнетақы төлемдері тағайындалады.',True),
    ('true_legal_condition','goods','Сапасыз тауарды дүкен өзі өндірмесе, талабымды кімге қоя аламын?',
     'Егер сатушы тауарды өзі дайындамаса, оны алмастыру немесе кемшіліктерін тегін жою туралы талапты сатушыға не дайындаушыға қоюға болады.',False),
]
controls = []
for name, key, question, text, expected in cases:
    unit, article = units[key], source_articles[key]
    n, (lo, hi, _) = next((i, window) for i, window in enumerate(spans(article['text']))
                          if window[0] <= unit['start'] < unit['end'] <= window[1])
    cid = f"{unit['doc_id']}#{n}"
    passage = Passage(unit['doc_id'], cid, lo, hi, article['text'][lo:hi], article['title'],
                      article['act_status'], article['repealed_article'], article['valid_from'], article['valid_until'], 0)
    evidence = Evidence(**unit, chunk_id=cid)
    source = Source(passage, (('s1.1', evidence),))
    model = FixedResponse([dict(section=1, part=question, text=text, status='supported', refs=['s1.1'])])
    answer = AnswerService(None, model).answer(question, mode='C',
                                              context=Context((passage,), (source,), frozenset([cid])))
    assert model.stub_calls == 1
    controls.append(dict(name=name, question=question, statement=text, evidence=unit,
                         expected_guard=expected, actual_guard=guard(question, text, unit['quote']),
                         answer_status=answer.status, claims=[asdict(c) for c in answer.claims]))
out = dict(mixed_service=full, files=total_files, eligible_claims=checked, archive_guard_hits=hits,
           author_controls=controls, fresh_model_calls=0)
with args.out.open('x', encoding='utf8') as stream:
    json.dump(out, stream, ensure_ascii=False, indent=2)
    stream.write('\n')
print(total_files, checked, hits, [(c['name'],c['actual_guard']) for c in controls])
