"""One offline experiment over already displayed claims. Reads no model output beyond the supplied archives."""
import argparse
import json
from pathlib import Path
import sys

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--runtime', type=Path, required=True)
p.add_argument('--archives', type=Path, required=True)
p.add_argument('--corpus', type=Path, required=True)
args = p.parse_args()
sys.path.insert(0, str(args.runtime.resolve()))
from dalel.answer import blocks
from dalel.answer_grounding import focus
from dalel.claim_scope import concepts


def flagged(question, claims):
    parts = [concepts(focus(block)) for block in blocks(question)]
    flags = []
    if len(parts) != 2:
        return flags
    for i, c in enumerate(claims):
        pos = c.get('section')
        if pos not in (1, 2) or c['status'] != 'supported' or len(c['evidence']) != 1:
            continue
        own = parts[pos - 1] - parts[2 - pos]
        other = parts[2 - pos] - parts[pos - 1]
        text = concepts(c['text'])
        # Suppress only when the other section actually cites the very same source range.
        if own & text or len(other & text) < 2:
            continue
        if not any(x['section'] == pos and x['status'] == 'missing'
                   and len(own & concepts(x['part'])) >= 2 for x in claims):
            continue
        if any(x['section'] == 3 - pos and x['status'] in {'supported', 'conditional'}
               and x['evidence'] == c['evidence'] and len(other & concepts(x['text'])) >= 2 for x in claims):
            flags.append(i)
    return flags


def claim(part, text, section, evidence, status='supported'):
    return dict(part=part, text=text, status=status, section=section, evidence=[evidence] if evidence else [])


frozen = Path(__file__).resolve().parent / 'cases' / 'independent_grounding_21.json'
units = json.loads(frozen.read_bytes())['units']
with args.corpus.open(encoding='utf8') as stream:
    docs = {r['doc_id']:r['text'] for r in map(json.loads,stream) if r['doc_id'] in {units[k]['doc_id'] for k in ('meal','ages')}}
for k in ('meal','ages'):
    u = units[k]
    assert docs[u['doc_id']][u['start']:u['end']] == u['quote']


def control(question, rows):
    # Gold for these authored controls: every supported conclusion is correct in its cited context.
    return flagged(question, [claim(part, text, section, units[key] if key else None, status)
                              for section, key, status, part, text in rows])


results = {}
for release in sorted(args.archives.glob('two-source-*')):
    for path in sorted(release.glob('*/*.json')):
        row = json.loads(path.read_bytes())
        if 'answer' not in row or not isinstance(row['answer'], dict):
            continue
        answer = row['answer']
        results[str(path.relative_to(args.archives).as_posix())] = flagged(answer['question'], answer['claims'])
clean = {
    'two_age_groups': control('Он бес жасқа апталық еңбек шегі қанша? Он жеті жастағы бала неше сағат жұмыс істей алады?', [
        (1, 'ages', 'supported','он бес жаста','Он бес жастағы жұмыскер аптасына 24 сағаттан артық істемеуі керек.'),
        (2, 'ages', 'supported','он жеті жаста','Он жеті жастағы жұмыскер аптасына 36 сағаттан артық істемеуі керек.')]),
    'break_and_duration': control('Түскі тамақты өткізіп жіберуге мәжбүрлей ала ма? Үзіліс жарты сағаттан қысқа болуы мүмкін бе?', [
        (1, 'meal','supported','тынығу','Жұмыскерге тынығуға және тамақтануға үзіліс берілуге тиіс.'),
        (2, 'meal','supported','ұзақтығы','Үзіліс жарты сағаттан кем болмайды.')]),
    'entitlement_and_unknown_schedule': control('Түскі тамақты мүлдем өткізіп жіберуге міндеттей ала ма, жеке кестем қандай? Үзіліс жарты сағаттан қысқа болуы мүмкін бе?', [
        (1,'meal','supported','тынығу құқығы','Күн сайын жарты сағаттан кем болмайтын үзіліс берілуге тиіс.'),
        (1,None,'missing','Түскі тамақтың жеке кестесі','Жеке кесте белгісіз.'),
        (2,'meal','supported','ұзақтығы','Үзіліс жарты сағаттан кем болмайды.')]),
}
print(json.dumps({'files_checked':len(results), 'archive_flags':{k:v for k,v in results.items() if v},
                  'control_flags':clean}, ensure_ascii=False,indent=2))
