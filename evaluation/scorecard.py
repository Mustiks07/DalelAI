"""Portable HTML scorecard of an A/B/C evaluation run, for the jury.

    python -m evaluation.scorecard --latest
    python -m evaluation.scorecard --run runs/evaluation/<run-id> [--out scorecard.html]

Reads a finished directory written by `evaluation.batch` or
`DalelAI.ps1 -Action Evaluate` and writes one self-contained HTML file that opens
from disk with no server and no network. It recomputes nothing: partner metrics
come from `report/report.json` (the pinned `eval_rag.py`, run by
`evaluation.report`), pair stability with its numerator and denominator from the
same file, answers and ids from the stored `mode-*/predictions.jsonl`, and the
reasons a row was rejected from the attempt's `validation.json`. A missing mode
gets no numbers. An incomplete or diagnostic run is labelled as such.
"""

from __future__ import annotations

import argparse
import html
import json
import sys
from urllib.parse import quote
from pathlib import Path
from typing import Any

from .common import atomic_write_text, read_jsonl, sha256_file
from .gold import OFFICIAL_GOLD_SHA256
from .official import KIT_FILES, REVISION
from .report import RETRIEVAL_COLUMNS

MODES = ("A", "B", "C")
OFFICIAL_ROWS = 122
GROUPS = (("MACRO", "MACRO (simple/moderate/complex, исходные)"), ("simple", "simple"),
          ("moderate", "moderate"), ("complex", "complex"), ("noise", "зашумлённые (все)"))
COLUMNS = (("n", "n"), ("recall@5", "Recall@5"), ("mrr@10", "MRR@10"), ("cit_f1", "Citation F1"),
           ("cit_precision", "Citation precision"), ("cit_recall", "Citation recall"),
           ("judge_correctness", "Judge correctness"), ("judge_faithfulness", "Judge faithfulness"),
           ("n_fragments", "Число фрагментов"), ("token_f1", "Token-F1"), ("token_f1_stem6", "Token-F1 stem6"), ("false_abstain", "Ложные отказы"),
           ("cit_not_retrieved", "Ссылки вне контекста"), ("llm_calls", "Вызовы LLM"), ("latency_s", "Задержка, с"))

MAX_TEXT = 4000


class ScorecardError(RuntimeError):
    pass


# ---------------------------------------------------------------- loading


def _json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def latest_run(root: Path) -> Path:
    runs = [p for p in root.iterdir() if (p / "manifest.json").is_file()] if root.is_dir() else []
    if not runs:
        raise ScorecardError(f"no evaluation run with manifest.json under {root}")
    return max(runs, key=lambda p: ((p / "manifest.json").stat().st_mtime, p.name))


def _rows(path: Path) -> tuple[dict[str, dict], list[dict]]:
    """Stored rows by id, plus lines that could not be read (kept, not repaired)."""
    rows: dict[str, dict] = {}
    broken: list[dict] = []
    if not path.is_file():
        return rows, broken
    read = read_jsonl(path)
    for issue in read.issues:
        broken.append({"line": issue.line, "code": issue.code, "message": issue.message})
    for _, row in read.rows:
        if isinstance(row, dict) and isinstance(row.get("id"), str):
            rows.setdefault(row["id"], row)
    return rows, broken


def _raw_line(path: Path, line: int | None) -> str | None:
    if not line or not path.is_file():
        return None
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").split("\n")
    except OSError:
        return None
    return lines[line - 1][:MAX_TEXT] if 0 < line <= len(lines) else None


def _local(run: Path, recorded: str | None, fallback: Path) -> Path:
    """A recorded path if it still exists (same machine), else the conventional place in the run."""
    if recorded and Path(recorded).is_file():
        return Path(recorded)
    return fallback


def _rejections(run: Path, mode: str, entry: dict) -> dict[str, list[dict]]:
    """Why ids are absent from the stored predictions: errors from the latest attempt that reported them."""
    found: dict[str, list[dict]] = {}
    for attempt in reversed(entry.get("attempts", [])):
        folder = run / f"mode-{mode}" / "attempts" / str(attempt.get("attempt"))
        report = folder / "validation.json"
        if not report.is_file():
            continue
        data = _json(report)
        output = _local(run, data.get("path"), folder / "predictions.jsonl")
        if not output.is_file():
            output = run / f"mode-{mode}" / "cli" / "predictions.jsonl"
        here: dict[str, list[dict]] = {}
        for problem in data.get("problems", []):
            key = problem.get("id")
            if key and problem.get("severity") == "error":
                here.setdefault(key, []).append({"attempt": attempt.get("attempt"), "code": problem.get("code"),
                                                 "message": problem.get("message"), "line": problem.get("line"),
                                                 "raw": _raw_line(output, problem.get("line"))})
        for key, problems in here.items():
            found.setdefault(key, problems)
    return found


def _gold(run: Path, report: dict | None, setup: dict | None, override: Path | None) -> tuple[dict[str, dict], dict]:
    recorded = (setup or {}).get("gold") or (report or {}).get("gold") or {}
    candidates = [override] if override else [Path(recorded["path"])] if recorded.get("path") else []
    for path in candidates:
        if path and path.is_file():
            digest = sha256_file(path)
            if recorded.get("sha256") and digest != recorded["sha256"] and not override:
                break
            rows, _ = _rows(path)
            return rows, {"sha256": digest, "official": digest == OFFICIAL_GOLD_SHA256, "available": True,
                          "matches_run": not recorded.get("sha256") or digest == recorded["sha256"]}
    return {}, {"sha256": recorded.get("sha256"), "official": recorded.get("official"), "available": False,
                "matches_run": None}


def load(run: Path, gold_path: Path | None = None) -> dict:
    run = run.resolve()
    if not (run / "manifest.json").is_file():
        raise ScorecardError(f"{run} has no manifest.json: not an evaluation.batch / Evaluate directory")
    manifest = _json(run / "manifest.json")
    setup = _json(run / "evaluation.json") if (run / "evaluation.json").is_file() else None
    report_path = run / "report" / "report.json"
    report = _json(report_path) if report_path.is_file() else None
    inputs_path = run / "inputs" / "questions.jsonl"
    if not inputs_path.is_file():
        inputs_path = _local(run, manifest.get("arguments", {}).get("questions"), inputs_path)
    questions, _ = _rows(inputs_path)
    order = [key for key in questions]
    gold, gold_state = _gold(run, report, setup, gold_path)
    modes: dict[str, dict] = {}
    for mode in MODES:
        entry = manifest.get("modes", {}).get(mode)
        if entry is None:
            continue
        stored, broken = _rows(run / f"mode-{mode}" / "predictions.jsonl")
        scored_path = run / "report" / f"accepted-{mode}.jsonl"
        changed = set()
        if report is not None and scored_path.is_file():
            scored, _ = _rows(scored_path)
            changed = {key for key in set(stored) | set(scored) if stored.get(key) != scored.get(key)}
        modes[mode] = {"entry": entry, "stored": stored, "broken": broken,
                       "changed": changed, "rejections": _rejections(run, mode, entry)}
    files = [p for p in [run / "manifest.json", run / "evaluation.json", inputs_path, report_path,
                         run / "report" / "official-all.json",
                         *sorted((run / "report").glob("official-noise-*.json")),
                         *sorted((run / "report").glob("accepted-*.jsonl")),
                         *[run / f"mode-{m}" / "predictions.jsonl" for m in modes]] if p.is_file()]
    return {"run": run, "manifest": manifest, "setup": setup, "report": report, "questions": questions,
            "order": order, "gold": gold, "gold_state": gold_state, "modes": modes,
            "files": [{"path": _rel(run, p), "sha256": sha256_file(p), "bytes": p.stat().st_size} for p in files]}


def _rel(run: Path, path: Path) -> str:
    try:
        return path.resolve().relative_to(run).as_posix()
    except ValueError:
        return path.name


# ---------------------------------------------------------------- status


def status(data: dict, extra_label: str | None = None) -> dict:
    report, manifest = data["report"], data["manifest"]
    diagnostic, incomplete = [], []
    if extra_label:
        diagnostic.append(extra_label)
    if report is None:
        incomplete.append("report/report.json отсутствует: официальный оценщик не запускался, метрик нет")
    else:
        kit = report.get("kit", {})
        if kit.get("pinned") is not True or kit.get("revision") != REVISION or kit.get("files") != KIT_FILES:
            diagnostic.append("оценщик не закреплён по ревизии партнёра (не официальные числа)")
        if (report.get("gold") or {}).get("sha256") != OFFICIAL_GOLD_SHA256:
            diagnostic.append("в отчёте оценщика отсутствует подтверждённый SHA-256 официального эталона")
        for mode in data["modes"]:
            if data["modes"][mode].get("changed"):
                incomplete.append(f"режим {mode}: сохранённые ответы расходятся с переданными оценщику "
                                  f"для {len(data['modes'][mode]['changed'])} ID")
            evidence = report.get("generation_evidence", {}).get(mode, {})
            if evidence.get("generation") is not True:
                diagnostic.append(f"режим {mode}: генерация не подтверждена — " + "; ".join(evidence.get("reasons", [])))
            check = report.get("validation", {}).get(mode, {})
            if (check.get("ok") is not True or check.get("accepted") != len(data["order"])
                    or check.get("expected") != len(data["order"])):
                incomplete.append(f"режим {mode}: валидацию прошли {check.get('accepted', '—')}/{check.get('expected', '—')} строк, "
                                  f"ошибок {check.get('errors', '—')}")
            macro = (report.get("official", {}).get(mode) or {}).get("MACRO") or {}
            if type(macro.get("token_f1")) not in (int, float):
                incomplete.append(f"режим {mode}: отсутствует сводная метрика Token-F1 из report.json")
    gold = data["gold_state"]
    if gold.get("sha256") != OFFICIAL_GOLD_SHA256 or gold.get("matches_run") is False:
        diagnostic.append("эталон не совпадает с закреплённым dev_questions.jsonl")
    if gold.get("available") and any(data["gold"].get(k, {}).get("question") != v.get("question") for k, v in data["questions"].items()):
        diagnostic.append("входные ID или тексты вопросов расходятся с эталоном")
    if len(data["order"]) != OFFICIAL_ROWS:
        diagnostic.append(f"во входе {len(data['order'])} вопросов, а не {OFFICIAL_ROWS}")
    for mode in MODES:
        entry = data["modes"].get(mode)
        if entry is None:
            incomplete.append(f"режим {mode} не запускался: измерений нет")
        elif (entry["entry"].get("status") != "complete" or entry["broken"]
              or set(entry["stored"]) != set(data["order"])):
            incomplete.append(f"режим {mode}: статус {entry['entry'].get('status')}, сохранённых ID "
                              f"{len(entry['stored'])}/{len(data['order'])}")
    shared = _shared_config(manifest)
    if not shared.get("product_sha"):
        diagnostic.append("SHA продукта не определён")
    if shared.get("product_dirty_diff"):
        diagnostic.append("в продукте были незакоммиченные изменения")
    if not shared.get("model_digest") and any(m in data["modes"] for m in MODES):
        diagnostic.append("digest весов модели не записан")
    official = not diagnostic and not incomplete
    return {"official": official, "diagnostic": diagnostic, "incomplete": incomplete}


def _shared_config(manifest: dict) -> dict:
    if manifest.get("shared_config"):
        return manifest["shared_config"]
    configs = [e.get("config", {}) for e in manifest.get("modes", {}).values()]
    return {k: v for k, v in (configs[0] if configs else {}).items() if k != "mode"}


# ---------------------------------------------------------------- rendering helpers


def e(value: Any) -> str:
    return html.escape("—" if value is None else str(value), quote=True)


def num(value: Any) -> str:
    if value is None:
        return '<span class="na" title="нет значения в report.json">—</span>'
    if isinstance(value, bool):
        return e("да" if value else "нет")
    if isinstance(value, float):
        return e(f"{value:.3f}")
    return e(value)


def ratio(r: dict | None) -> str:
    if not r:
        return '<span class="na">—</span>'
    return f'<strong>{e(r.get("numerator"))}/{e(r.get("denominator"))}</strong>'


def short_arg(value: str) -> str:
    """Argument without machine-specific directories."""
    path = Path(value)
    return path.name if (path.is_absolute() or "\\" in value or value.count("/") > 1) else value


def json_for_script(value: Any) -> str:
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    for old, new in (("&", "\\u0026"), ("<", "\\u003c"), (">", "\\u003e"), (" ", "\\u2028"), (" ", "\\u2029")):
        text = text.replace(old, new)
    return text


def metric_table(report: dict, group: str, getter, present_modes: list[str]) -> str:
    head = "".join(f"<th scope=col>{e(label)}</th>" for _, label in COLUMNS)
    rows = []
    for mode in MODES:
        if mode not in present_modes:
            rows.append(f'<tr class="absent"><th scope=row>{mode}</th><td colspan={len(COLUMNS)}>режим не запускался — измерений нет</td></tr>')
            continue
        values = getter(mode) or {}
        if not values:
            rows.append(f'<tr class="absent"><th scope=row>{mode}</th><td colspan={len(COLUMNS)}>в report.json нет этой группы</td></tr>')
            continue
        cells = []
        for key, _ in COLUMNS:
            if key == "n" and group == "MACRO":
                cells.append('<td class="na">—</td>')
            elif mode == "A" and key in RETRIEVAL_COLUMNS:
                cells.append('<td class="na" title="режим A не передаёт фрагменты; поисковые метрики не интерпретируются">н/и</td>')
            else:
                cells.append(f"<td>{num(values.get(key))}</td>")
        rows.append(f"<tr><th scope=row>{mode}</th>{''.join(cells)}</tr>")
    return f'<table><thead><tr><th scope=col>Режим</th>{head}</tr></thead><tbody>{"".join(rows)}</tbody></table>'


# ---------------------------------------------------------------- page


CSS = """
:root{--bg:#fbfaf7;--fg:#1d1d1b;--muted:#66645e;--line:#d9d6cc;--card:#fff;--accent:#1f5f8b;--warn:#8a4b00;--warnbg:#fff3df;--bad:#9b1c1c;--badbg:#fde8e8;--ok:#1d6b3a;--okbg:#e4f4ea}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--fg:#eceae4;--muted:#a3a097;--line:#3a3934;--card:#1f1f1c;--accent:#7fb7e0;--warn:#f0b35f;--warnbg:#3a2a12;--bad:#f19a9a;--badbg:#3d1919;--ok:#8fd6a8;--okbg:#15301f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif}
header,main,footer{max-width:1180px;margin:0 auto;padding:0 20px}header{padding-top:28px}
h1{font-size:26px;margin:0 0 6px}h2{font-size:19px;margin:34px 0 10px;padding-top:8px;border-top:1px solid var(--line)}h3{font-size:15px;margin:18px 0 6px}
.muted{color:var(--muted)}code,.mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:13px;overflow-wrap:anywhere}
nav.toc{display:flex;flex-wrap:wrap;gap:6px 14px;margin:14px 0}nav.toc a{color:var(--accent)}
.banner{border-radius:8px;padding:12px 16px;margin:10px 0;border:1px solid}.banner.official{background:var(--okbg);border-color:var(--ok);color:var(--ok)}
.banner.diagnostic{background:var(--warnbg);border-color:var(--warn);color:var(--warn)}.banner.incomplete{background:var(--badbg);border-color:var(--bad);color:var(--bad)}
.banner strong{font-size:16px;letter-spacing:.04em}.banner ul{margin:6px 0 0 18px;padding:0}
table{border-collapse:collapse;width:100%;margin:6px 0 12px;background:var(--card);font-size:14px}
th,td{border:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top}td{font-variant-numeric:tabular-nums}
thead th{background:color-mix(in srgb,var(--line) 35%,var(--card))}.na{color:var(--muted)}tr.absent td{color:var(--muted);font-style:italic}
.scroll{overflow-x:auto}dl.kv{display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin:6px 0}dl.kv dt{color:var(--muted)}dl.kv dd{margin:0}
.explorer{display:grid;grid-template-columns:300px 1fr;gap:16px;align-items:start}
@media (max-width:820px){.explorer{grid-template-columns:1fr}}
.controls{display:flex;flex-direction:column;gap:6px;position:sticky;top:8px}
.controls input,.controls select{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--fg)}
#id-list{list-style:none;margin:0;padding:0;max-height:62vh;overflow:auto;border:1px solid var(--line);border-radius:6px;background:var(--card)}
#id-list li a{display:block;padding:5px 8px;color:var(--fg);text-decoration:none;border-bottom:1px solid var(--line)}
#id-list li a:hover,#id-list li a:focus{background:color-mix(in srgb,var(--accent) 14%,var(--card));outline:none}
#id-list li a[aria-current=true]{background:color-mix(in srgb,var(--accent) 24%,var(--card));font-weight:600}
.tag{display:inline-block;font-size:12px;padding:0 6px;border-radius:10px;border:1px solid var(--line);margin-left:4px;color:var(--muted)}
.tag.bad{border-color:var(--bad);color:var(--bad)}.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px 14px;margin:10px 0}
.card h4{margin:0 0 6px;font-size:15px}.answer{white-space:pre-wrap;overflow-wrap:anywhere}.ids{display:flex;flex-wrap:wrap;gap:4px}
.ids code{border:1px solid var(--line);border-radius:4px;padding:0 4px}.ids code.hit{border-color:var(--ok);color:var(--ok);font-weight:600}
.question{font-size:17px;white-space:pre-wrap;overflow-wrap:anywhere}pre.raw{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);border:1px solid var(--line);padding:6px;border-radius:4px;max-height:200px;overflow:auto}
footer{margin:40px auto 30px;color:var(--muted);font-size:13px}
@media (max-width:820px){.controls{position:static}#id-list{max-height:35vh}}
@media print{.controls,#id-list{display:none}.explorer{display:block}}
"""

SCRIPT = r"""
(function(){
  var data = JSON.parse(document.getElementById('scorecard-data').textContent);
  var list = document.getElementById('id-list'), detail = document.getElementById('id-detail');
  var filter = document.getElementById('id-filter'), group = document.getElementById('id-group');
  var counter = document.getElementById('id-count');
  function el(tag, cls, text){ var n=document.createElement(tag); if(cls) n.className=cls; if(text!==undefined&&text!==null) n.textContent=String(text); return n; }
  function problems(q){ return data.modes_present.some(function(m){ var s=q.modes[m]; return !s || s.state!=='accepted'; }); }
  function matches(q){
    var t=filter.value.trim().toLowerCase(), g=group.value;
    if(g==='clean'&&q.noise) return false; if(g==='noise'&&!q.noise) return false; if(g==='problem'&&!problems(q)) return false;
    return !t || q.id.toLowerCase().indexOf(t)>=0 || (q.question||'').toLowerCase().indexOf(t)>=0;
  }
  function current(){
    var h=location.hash; if(h.indexOf('#q=')!==0) return null;
    try { return decodeURIComponent(h.slice(3)); } catch (_) { return null; }
  }
  function renderList(){
    list.textContent=''; var shown=0, sel=selected;
    data.questions.forEach(function(q){
      if(!matches(q)) return; shown++;
      var li=el('li'), a=el('a', null, q.id); a.href='#q='+encodeURIComponent(q.id);
      if(q.id===sel) a.setAttribute('aria-current','true');
      if(q.noise) a.appendChild(el('span','tag',q.noise));
      if(problems(q)) a.appendChild(el('span','tag bad','проблема'));
      li.appendChild(a); list.appendChild(li);
    });
    counter.textContent = 'Показано '+shown+' из '+data.questions.length;
  }
  function ids(values, gold){
    var box=el('div','ids'); if(!values||!values.length){ box.appendChild(el('span','na','пусто')); return box; }
    values.forEach(function(v){ var c=el('code', gold.indexOf(String(v).split('#')[0])>=0?'hit':null, v); box.appendChild(c); }); return box;
  }
  function kv(dl, k, v){ dl.appendChild(el('dt',null,k)); var dd=el('dd'); if(v instanceof Node) dd.appendChild(v); else dd.textContent = (v===undefined||v===null)?'—':String(v); dl.appendChild(dd); }
  function renderDetail(){
    var id=selected; detail.textContent='';
    var q=data.questions.filter(function(x){return x.id===id;})[0];
    if(!q){ detail.appendChild(el('p','muted', id ? 'ID «'+id+'» отсутствует во входе этого прогона.' : 'Для этого фильтра нет вопросов.')); return; }
    detail.appendChild(el('h3',null,q.id));
    detail.appendChild(el('p','question',q.question));
    var meta=el('dl','kv');
    kv(meta,'Уровень', q.level||'нет эталона'); kv(meta,'Шум', q.noise||'исходный вопрос');
    if(q.pair){ var a=el('a',null,q.pair); a.href='#q='+encodeURIComponent(q.pair); kv(meta, q.noise?'Исходная пара':'Зашумлённая пара', a); }
    kv(meta,'Эталонные статьи (открытый набор)', ids(q.gold, q.gold)); detail.appendChild(meta);
    data.modes_all.forEach(function(m){
      var card=el('section','card'), s=q.modes[m]; card.appendChild(el('h4',null,'Режим '+m));
      if(!s){ card.appendChild(el('p','na','Режим не запускался: ответа и измерений нет.')); detail.appendChild(card); return; }
      if(s.state==='accepted'){
        var r=s.row, dl=el('dl','kv');
        kv(dl,'Ответ', el('div','answer', r.answer));
        kv(dl,'citations', ids(r.citations, q.gold)); kv(dl,'retrieved', ids(r.retrieved, q.gold));
        kv(dl,'abstain', r.abstain?'да':'нет'); kv(dl,'llm_calls', r.llm_calls); kv(dl,'latency_s', r.latency_s);
        card.appendChild(dl);
      } else {
        card.appendChild(el('p','tag bad', s.state==='changed'?'сохранённая строка расходится с переданной оценщику':s.state==='rejected'?'строка отклонена валидатором':'ответа нет в сохранённых predictions.jsonl'));
        (s.reasons||[]).forEach(function(p){
          var d=el('div'); d.appendChild(el('p',null,'Попытка '+p.attempt+', строка '+(p.line||'—')+': '+p.code+' — '+p.message));
          if(p.raw){ d.appendChild(el('pre','raw',p.raw)); } card.appendChild(d);
        });
      }
      detail.appendChild(card);
    });
  }
  var selected=current() || (data.questions[0] && data.questions[0].id);
  function update(){ renderList(); renderDetail(); }
  function navigate(){
    var id=current(); if(!id) return;
    selected=id;
    var q=data.questions.find(function(x){return x.id===id;});
    if(q && !matches(q)){ filter.value=''; group.value='all'; }
    update(); detail.scrollIntoView({block:'start'});
  }
  function applyFilter(){
    var shown=data.questions.filter(matches);
    if(!shown.some(function(q){return q.id===selected;})) selected=shown.length ? shown[0].id : null;
    if(selected) history.replaceState(null,'','#q='+encodeURIComponent(selected));
    else history.replaceState(null,'','#explorer');
    update();
  }
  filter.addEventListener('input', applyFilter); group.addEventListener('change', applyFilter);
  window.addEventListener('hashchange', navigate);
  document.addEventListener('click',function(event){
    var a=event.target.closest('a[href^="#q="]'); if(a && a.hash===location.hash){ navigate(); }
  });
  if(current()){ navigate(); } else { update(); }
})();
"""


def _questions_payload(data: dict) -> list[dict]:
    gold = data["gold"]
    pairs: dict[str, str] = {}
    for key, row in gold.items():
        if row.get("level") == "noise" and row.get("noise_type"):
            base = key[: -len(row["noise_type"]) - 1]
            pairs[key] = base
            pairs.setdefault(base, key)
    out = []
    for key in data["order"]:
        g = gold.get(key, {})
        entry = {"id": key, "question": data["questions"][key].get("question"), "level": g.get("level"),
                 "noise": g.get("noise_type"), "pair": pairs.get(key), "gold": g.get("gold_articles", []), "modes": {}}
        for mode, info in data["modes"].items():
            row = info["stored"].get(key)
            if key in info["changed"]:
                entry["modes"][mode] = {"state": "changed"}
            elif row is not None:
                entry["modes"][mode] = {"state": "accepted", "row": {k: row.get(k) for k in
                                        ("answer", "citations", "retrieved", "abstain", "llm_calls", "latency_s")}}
                if isinstance(entry["modes"][mode]["row"]["answer"], str):
                    entry["modes"][mode]["row"]["answer"] = entry["modes"][mode]["row"]["answer"][:MAX_TEXT]
            else:
                reasons = info["rejections"].get(key, [])
                entry["modes"][mode] = {"state": "rejected" if reasons else "missing", "reasons": reasons}
        out.append(entry)
    return out


def render(data: dict, state: dict) -> str:
    report, manifest = data["report"], data["manifest"]
    present = [m for m in MODES if m in data["modes"]]
    reported = [m for m in present if report and m in report.get("official", {})]
    shared = _shared_config(manifest)
    env = manifest.get("environment", {})
    kit = (report or {}).get("kit", {})
    parts: list[str] = []
    title = "Официальный прогон" if state["official"] else "Диагностика" if state["diagnostic"] else "Неполный набор"
    parts.append(f"<header><p class=muted>DalelAI · Дәлел · отчёт для жюри · каталог <code>{e(data['run'].name)}</code></p>"
                 f"<h1>Результаты A/B/C · {e(title)}</h1>")
    if state["official"]:
        parts.append('<div class="banner official"><strong>ОФИЦИАЛЬНЫЙ ПРОГОН</strong> · все три режима полны, '
                     'оценщик закреплён, эталон официальный.</div>')
    if state["diagnostic"]:
        items = "".join(f"<li>{e(x)}</li>" for x in state["diagnostic"])
        parts.append(f'<div class="banner diagnostic" role="alert"><strong>ДИАГНОСТИКА</strong> · '
                     f'эти числа нельзя выдавать за конкурсный результат.<ul>{items}</ul></div>')
    if state["incomplete"]:
        items = "".join(f"<li>{e(x)}</li>" for x in state["incomplete"])
        parts.append(f'<div class="banner incomplete" role="alert"><strong>НЕПОЛНЫЙ НАБОР</strong><ul>{items}</ul></div>')
    parts.append('<nav class=toc aria-label="Разделы"><a href="#source">Источник цифр</a><a href="#versions">Версии</a>'
                 '<a href="#modes">Режимы и валидация</a><a href="#metrics">Метрики партнёра</a><a href="#noise">Шум</a>'
                 '<a href="#pairs">Устойчивость пар</a><a href="#errors">Ошибки и пропуски</a><a href="#explorer">Ответы по ID</a></nav></header><main>')

    # Source of numbers
    files = "".join(f"<tr><td><code>{e(f['path'])}</code></td><td>{e(f['bytes'])}</td><td><code>{e(f['sha256'])}</code></td></tr>"
                    for f in data["files"])
    parts.append('<h2 id=source>Источник цифр</h2><p>Отчёт ничего не пересчитывает. Метрики партнёра — из '
                 '<code>report/report.json</code>: файл содержит результаты оценщика, запущенного через '
                 '<code>evaluation.report</code> на строках, прошедших валидацию. Устойчивость пар, пустые выдачи и отказы с '
                 'числителем и знаменателем — дополнительный расчёт того же <code>evaluation.report</code>. Ответы и '
                 'идентификаторы — из сохранённых <code>mode-*/predictions.jsonl</code>.</p>'
                 f'<div class=scroll><table><thead><tr><th>Файл в каталоге прогона</th><th>Байт</th><th>SHA-256</th></tr></thead><tbody>{files}</tbody></table></div>')

    # Versions
    model_rows = [("SHA продукта", f"<code>{e(shared.get('product_sha'))}</code>"
                   + (" · <strong>незакоммиченные изменения</strong>" if shared.get("product_dirty_diff") else "")),
                  ("Манифест Windows-пакета SHA-256", f"<code>{e(shared.get('package_manifest_sha256'))}</code>"),
                  ("Корпус SHA-256", f"<code>{e(shared.get('corpus_sha256'))}</code>"),
                  ("Индекс SHA-256", f"<code>{e(shared.get('index_sha256'))}</code>"),
                  ("Модель", f"<code>{e(shared.get('model'))}</code>"),
                  ("Веса (digest Ollama)", f"<code>{e(shared.get('model_digest'))}</code>"),
                  ("Вход SHA-256", f"<code>{e(shared.get('questions_sha256'))}</code> · {e(len(data['order']))} вопросов"),
                  ("Эталон SHA-256", f"<code>{e(data['gold_state'].get('sha256'))}</code> · официальный: "
                   f"{e({True: 'да', False: 'нет', None: 'неизвестно'}[data['gold_state'].get('official')])}"),
                  ("Оценщик партнёра", f"ревизия <code>{e(kit.get('revision'))}</code>, eval_rag.py "
                   f"<code>{e((kit.get('files') or {}).get('eval_rag.py'))}</code>, закреплён: {e('да' if kit.get('pinned') else 'нет')}"
                   if report else "отчёт не построен"),
                  ("Самотест пар (2,5) и (1,6)", ratio((report or {}).get("self_test"))),
                  ("Окружение", e(f"Python {env.get('python')}, {env.get('platform')}, GPU: {', '.join(env.get('gpu') or []) or 'не обнаружен'}, "
                                  f"Ollama {(env.get('ollama') or {}).get('version') or '—'}")),
                  ("Параметры среды", f"<code>{e(json.dumps(shared.get('env') or env.get('env') or {}, ensure_ascii=False))}</code>"),
                  ("Создан", e(manifest.get("created")))]
    parts.append("<h2 id=versions>Версии и параметры</h2><dl class=kv>" +
                 "".join(f"<dt>{e(k)}</dt><dd>{v}</dd>" for k, v in model_rows) + "</dl>")

    # Modes
    rows = []
    for mode in MODES:
        info = data["modes"].get(mode)
        if info is None:
            rows.append(f'<tr class=absent><th scope=row>{mode}</th><td colspan=8>режим не запускался — ответов и измерений нет</td></tr>')
            continue
        entry, check = info["entry"], ((report or {}).get("validation") or {}).get(mode)
        attempts = entry.get("attempts", [])
        cmd = " ".join(short_arg(a) for a in (attempts[-1]["command"] if attempts else []))
        evidence = ((report or {}).get("generation_evidence") or {}).get(mode)
        gen = "—" if evidence is None else ("подтверждена" if evidence.get("generation") else "не подтверждена")
        validated = f"{check['accepted']}/{check['expected']}" if check else f"{entry.get('accepted', 0)}/{len(data['order'])}"
        rows.append(f"<tr><th scope=row>{mode}</th><td>{e(entry.get('status'))}</td><td><strong>{e(validated)}</strong></td>"
                    f"<td>{e(check['errors'] if check else '—')}</td><td>{e(check['warnings'] if check else '—')}</td>"
                    f"<td>{e(len(attempts))}</td><td>{e(round(sum(a.get('wall_s') or 0 for a in attempts), 1))}</td>"
                    f"<td>{e(gen)}</td><td><code>{e(cmd)}</code></td></tr>")
    parts.append("<h2 id=modes>Режимы и валидация</h2><p>Валидированные строки — строки, прошедшие <code>evaluation.validate</code> "
                 "(формат партнёра, без лишних полей, без повторов). Только они переданы оценщику; отклонённые он считает пустыми.</p>"
                 "<div class=scroll><table><thead><tr><th>Режим</th><th>Статус батча</th><th>Валидировано</th><th>Ошибок</th>"
                 "<th>Предупр.</th><th>Попыток</th><th>Время батча, с</th><th>Генерация</th><th>Команда CLI</th></tr></thead>"
                 f"<tbody>{''.join(rows)}</tbody></table></div>")

    # Metrics
    if report is None:
        parts.append("<h2 id=metrics>Метрики партнёра</h2><p class=na>Метрик нет: <code>report/report.json</code> не создан. "
                     "Evaluate строит отчёт только после полного прогона всех режимов.</p><h2 id=noise>Шум</h2><p class=na>—</p>"
                     "<h2 id=pairs>Устойчивость пар</h2><p class=na>—</p>")
    else:
        official = report.get("official", {})
        parts.append("<h2 id=metrics>Метрики партнёра</h2><p>Значения из report.json с округлением для отображения. «—» — значения нет в "
                     "report.json (например, судья не запускался); «н/и» — поисковая метрика для режима A не интерпретируется.</p>")
        for group, label in GROUPS:
            parts.append(f"<h3>{e(label)}</h3><div class=scroll>"
                         + metric_table(report, group, lambda m, g=group: official.get(m, {}).get(g), present) + "</div>")
        parts.append("<h2 id=noise>Зашумлённые вопросы по типам</h2><p>Значения из отдельного запуска оценщика на подмножестве эталона "
                     "одного типа шума.</p>")
        for noise, results in sorted((report.get("official_noise_slices") or {}).items()):
            parts.append(f"<h3>Шум <code>{e(noise)}</code></h3><div class=scroll>"
                         + metric_table(report, "noise", lambda m, r=results: r.get(m, {}).get("noise"), present) + "</div>")
        supp = report.get("supplementary", {})
        pair_rows = []
        for mode in MODES:
            p = (supp.get(mode) or {}).get("pairs")
            if mode not in present:
                pair_rows.append(f"<tr class=absent><th scope=row>{mode}</th><td colspan=6>режим не запускался</td></tr>")
            elif not p:
                pair_rows.append(f"<tr class=absent><th scope=row>{mode}</th><td colspan=6>"
                                 f"{'не считается для режима A (нет выдачи)' if mode == 'A' else 'нет в report.json'}</td></tr>")
            else:
                pair_rows.append(f"<tr><th scope=row>{mode}</th>" + "".join(f"<td>{ratio(p.get(k, {}).get('stable'))}</td>"
                                 for k in ("all", "lat", "nokz", "typo"))
                                 + f"<td>{e(p['all'].get('lost_by_noise'))}</td><td>{e(p['all'].get('gained_by_noise'))}</td></tr>")
        parts.append("<h2 id=pairs>Устойчивость пар</h2><p>Пара успешна, если хотя бы одна эталонная статья в топ‑5 и у исходного, "
                     "и у зашумлённого вопроса. Числитель/знаменатель из <code>report.json</code>.</p><div class=scroll><table><thead><tr>"
                     "<th>Режим</th><th>Все</th><th>lat</th><th>nokz</th><th>typo</th><th>Потеряно шумом</th><th>Приобретено шумом</th>"
                     f"</tr></thead><tbody>{''.join(pair_rows)}</tbody></table></div>")
        extra_rows = []
        for mode in reported:
            slices = (supp.get(mode) or {}).get("slices", {})
            for name, label in (("clean", "исходные"), ("noise", "зашумлённые")):
                s = slices.get(name)
                if not s:
                    continue
                na = mode == "A"
                extra_rows.append(f"<tr><th scope=row>{mode}</th><td>{e(label)}</td><td>{ratio(s.get('predicted'))}</td>"
                                  f"<td>{'н/и' if na else ratio(s.get('empty_retrieval'))}</td><td>{ratio(s.get('abstain'))}</td>"
                                  f"<td>{'н/и' if na else ratio(s.get('all_references_top5_multi'))}</td>"
                                  f"<td>{num((s.get('latency_s') or {}).get('p50'))}/{num((s.get('latency_s') or {}).get('p95'))}</td>"
                                  f"<td>{e(s.get('latency_missing'))}</td></tr>")
        parts.append("<h3>Исходные и зашумлённые: отказы, пустые выдачи, задержки</h3><div class=scroll><table><thead><tr>"
                     "<th>Режим</th><th>Вопросы</th><th>Есть ответ</th><th>Пустая выдача</th><th>Отказы</th>"
                     "<th>Все эталоны в топ‑5 (составные)</th><th>Задержка p50/p95, с</th><th>Строк без задержки</th></tr></thead>"
                     f"<tbody>{''.join(extra_rows)}</tbody></table></div>")

    # Errors and gaps
    err = []
    for mode in MODES:
        info = data["modes"].get(mode)
        if info is None:
            err.append(f"<li><strong>{mode}</strong>: режим не запускался.</li>")
            continue
        for a in info["entry"].get("attempts", []):
            if a.get("technical_error") or a.get("exit_code") not in (0,):
                tail = a.get("stderr_tail") or ""
                err.append(f"<li><strong>{mode}</strong>, попытка {e(a.get('attempt'))}: код выхода {e(a.get('exit_code'))}; "
                           f"{e(a.get('technical_error'))}" + (f"<pre class=raw>{e(tail[-1500:])}</pre>" if tail else "") + "</li>")
        check = ((report or {}).get("validation") or {}).get(mode)
        missing = [key for key in data["order"] if key not in info["stored"]]
        if missing:
            links = ", ".join(f'<a href="#q={quote(k, safe="")}">{e(k)}</a>' for k in missing[:60])
            more = f" и ещё {len(missing) - 60}" if len(missing) > 60 else ""
            err.append(f"<li><strong>{mode}</strong>: нет ответа в сохранённых строках для {len(missing)} ID: {links}{more}.</li>")
        rejected = {k: v for k, v in info["rejections"].items() if k not in info["stored"]}
        if rejected:
            err.append(f"<li><strong>{mode}</strong>: строки, отклонённые валидатором в попытках: "
                       + ", ".join(f'<a href="#q={quote(k, safe="")}">{e(k)}</a> (' + ", ".join(sorted({e(p["code"]) for p in v})) + ")"
                                   for k, v in rejected.items()) + ".</li>")
        if info["broken"]:
            err.append(f"<li><strong>{mode}</strong>: нечитаемые строки в predictions.jsonl: "
                       + "; ".join(f"строка {e(b['line'])} — {e(b['code'])}" for b in info["broken"]) + "</li>")
        if check and check.get("by_code"):
            err.append(f"<li><strong>{mode}</strong>: коды валидации — "
                       + ", ".join(f"<code>{e(k)}</code>: {e(v)}" for k, v in sorted(check["by_code"].items())) + "</li>")
    parts.append("<h2 id=errors>Технические ошибки и пропуски</h2>" +
                 (f"<ul>{''.join(err)}</ul>" if err else "<p>Технических ошибок, пропусков и замечаний валидатора нет.</p>"))

    # Explorer
    payload = {"modes_all": list(MODES), "modes_present": present, "questions": _questions_payload(data)}
    parts.append('<h2 id=explorer>Ответы по ID</h2><p>Исходный вопрос и фактически сохранённые ответы и идентификаторы. '
                 'Зелёным отмечены ID, совпадающие с эталонной статьёй открытого набора.</p>'
                 '<noscript><p class=na>Для выбора ID включите JavaScript; таблицы выше доступны без него.</p></noscript>'
                 '<div class=explorer><div class=controls><label for=id-filter>Фильтр по ID или тексту</label>'
                 '<input id=id-filter type=search placeholder="D-001, мереке…" autocomplete=off>'
                 '<label for=id-group>Группа</label><select id=id-group><option value=all>Все</option>'
                 '<option value=clean>Исходные</option><option value=noise>Зашумлённые</option>'
                 '<option value=problem>С пропуском или ошибкой</option></select><span id=id-count class=muted></span>'
                 '<ul id=id-list aria-label="Список ID"></ul></div><div id=id-detail aria-live=polite></div></div>')
    parts.append(f'</main><footer>Сформировано <code>python -m evaluation.scorecard</code> из каталога <code>{e(data["run"].name)}</code>. '
                 'Файл автономен: без сервера, сети и внешних ресурсов.</footer>')
    body = "".join(parts)
    csp = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"
    return ("<!DOCTYPE html><html lang=ru><head><meta charset=utf-8>"
            f'<meta http-equiv="Content-Security-Policy" content="{csp}">'
            '<meta name=viewport content="width=device-width,initial-scale=1">'
            f"<title>DalelAI · A/B/C · {e(title)} · {e(data['run'].name)}</title><style>{CSS}</style></head><body>"
            f"{body}<script type=application/json id=scorecard-data>{json_for_script(payload)}</script>"
            f"<script>{SCRIPT}</script></body></html>\n")


def build(run: Path, out: Path | None = None, gold: Path | None = None, label: str | None = None) -> tuple[Path, dict]:
    data = load(run, gold)
    state = status(data, label)
    target = out or data["run"] / "report" / "scorecard.html"
    atomic_write_text(target, render(data, state))
    return target, state


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    where = parser.add_mutually_exclusive_group(required=True)
    where.add_argument("--run", type=Path, help="run directory with manifest.json")
    where.add_argument("--latest", action="store_true", help="newest run under --runs-root")
    parser.add_argument("--runs-root", type=Path, default=Path("runs/evaluation"))
    parser.add_argument("--out", type=Path, help="HTML path (default: <run>/report/scorecard.html)")
    parser.add_argument("--gold", type=Path, help="reference file if the recorded path moved")
    parser.add_argument("--label", help="extra diagnostic label shown on the page")
    args = parser.parse_args(argv)
    try:
        run = latest_run(args.runs_root) if args.latest else args.run
        target, state = build(run, args.out, args.gold, args.label)
    except (ScorecardError, OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    kind = "official" if state["official"] else "DIAGNOSTIC" if state["diagnostic"] else "INCOMPLETE"
    print(f"{kind}: {target}")
    for line in state["diagnostic"] + state["incomplete"]:
        print(f"  - {line}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
