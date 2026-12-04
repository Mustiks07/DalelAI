import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { sourceHref } from "../components/Source";
import { href, navigate, rememberInCurrentEntry, type Route } from "../lib/router";
import { setLabQuestion } from "../state/lab";
import "./searchPairs.css";

type Mode = "B" | "C";
type Noise = "lat" | "nokz" | "typo";
type Hit = { doc_id: string; start: number; end: number };
type Variant = { question: string } & Record<Mode, Hit[]>;
type Pair = { id: string; noise: Noise; targets: string[]; clean: Variant; noisy: Variant };
type Dataset = {
  format: string; snapshot: string; gold_sha256: string; search_sha256: string;
  titles: Record<string, string>; pairs: Pair[];
};
const modes = ["B", "C"] as const;
const noiseNames: Record<Noise, string> = { lat: "Латынша жазу", nokz: "Қазақ әріптерін алмастыру", typo: "Теру қатесі" };
const outcomes = { gained: "Тек C тапты", lost: "Тек B тапты", both: "Екеуі де тапты", neither: "Екеуінде де жұп толық емес" };
type Outcome = keyof typeof outcomes;

function containsTargetInFive(documents: string[], targets: string[]) {
  return [...new Set(documents)].slice(0, 5).some(id => targets.includes(id));
}

function stable(pair: Pair, mode: Mode) {
  return [pair.clean, pair.noisy].every(v => containsTargetInFive(v[mode].map(hit => hit.doc_id), pair.targets));
}

function MetricExample() {
  const [rank, setRank] = useState(6);
  function hit(position: number) {
    const ids = Array.from({length: 6}, (_, i) => i + 1 === position ? "target" : "other-" + i);
    return containsTargetInFive(ids, ["target"]);
  }
  const pairs = [[2, 5], [1, rank]];
  const count = pairs.filter(ranks => ranks.every(hit)).length;
  return <details className="pair-method"><summary>Тұрақтылық қалай есептеледі? Екі оқу жұбы</summary>
    <p>Әр жұпқа бір ұпай беріледі, егер сұрақтың екі жазылуында да эталондық бап алғашқы бес орыннан табылса.</p>
    <ol>{pairs.map(([clean, noisy], i) => <li key={i}>Бастапқы орын {clean} · өзгертілген орын {noisy} ·
      {pairs[i]!.every(hit) ? " есептелді" : " есептелмеді"}</li>)}</ol>
    <label>Екінші жұптағы өзгертілген сұрақтың орны <select value={rank} onChange={e => setRank(Number(e.target.value))}>
      {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
    <p role="status">Оқу мысалының нәтижесі: <strong>{count}/2</strong></p>
  </details>;
}

function outcome(pair: Pair): Outcome {
  if (stable(pair, "C")) return stable(pair, "B") ? "both" : "gained";
  return stable(pair, "B") ? "lost" : "neither";
}

type Repeat = { key: "clean" | "noisy"; mode: Mode; hits: Hit[]; same: boolean };

function RepeatSearch({ pair }: { pair: Pair }) {
  const abort = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<"idle" | "pending" | "done" | "error">("idle");
  const [rows, setRows] = useState<Repeat[]>([]);
  useEffect(() => () => abort.current?.abort(), []);
  async function repeat() {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setStatus("pending");
    setRows([]);
    const next: Repeat[] = [];
    try {
      for (const key of ["clean", "noisy"] as const) {
        for (const mode of modes) {
          const result = await api.search(pair[key].question, mode, 10, controller.signal);
          const hits: Hit[] = [];
          for (const item of result.items) {
            if (!hits.some(hit => hit.doc_id === item.doc_id)) hits.push({doc_id: item.doc_id, start: item.start, end: item.end});
            if (hits.length === 5) break;
          }
          const saved = pair[key][mode];
          const same = hits.length === saved.length && hits.every((hit, i) => hit.doc_id === saved[i]?.doc_id
            && hit.start === saved[i]?.start && hit.end === saved[i]?.end);
          next.push({key, mode, hits, same});
        }
      }
      if (!controller.signal.aborted) { setRows(next); setStatus("done"); }
    } catch {
      if (!controller.signal.aborted) setStatus("error");
    }
  }
  return <div className="pair-repeat">
    <button type="button" className="btn" disabled={status === "pending"} onClick={() => void repeat()}>
      {status === "pending" ? "Төрт іздеу орындалуда…" : "Осы жұпты қазір қайта іздеу"}
    </button>
    {status === "pending" && <button className="link-button" onClick={() => {abort.current?.abort(); setStatus("idle");}}>Тоқтату</button>}
    {status === "error" && <p role="alert">Жергілікті іздеу орындалмады. Сервер күйін тексеріп, қайта көріңіз.</p>}
    {status === "done" && <div role="status"><strong>{rows.filter(row => row.same).length}/4 іздеу сақталған нәтижемен дәл сәйкес.</strong>
      <p className="small">Алғашқы бес баптың реті және үзінділердің шекаралары салыстырылды.</p>
      {rows.some(row => !row.same) && <ul>{rows.filter(row => !row.same).map(row =>
        <li key={row.key + row.mode}>{row.key === "clean" ? "Бастапқы сұрақ" : noiseNames[pair.noise]} · {row.mode} ·
          {row.hits.length ? row.hits.map(hit => <a key={hit.doc_id} href={sourceHref({docId: hit.doc_id, start: hit.start, end: hit.end, from: "pairs."+pair.id})}> {hit.doc_id} </a>) : " Бап табылмады"}
        </li>)}</ul>}
    </div>}
  </div>;
}

function VariantResults({ pair, variant, heading, titles }: {
  pair: Pair; variant: Variant; heading: string; titles: Record<string, string>;
}) {
  function tryQuestion() {
    setLabQuestion(variant.question);
    navigate(href("/lab"));
  }
  return <section className="pair-question" aria-label={heading}>
    <h3>{heading}</h3>
    <p className="pair-question-text" lang="kk">{variant.question}</p>
    <button type="button" className="link-button" onClick={tryQuestion}>Зертханада тексеру</button>
    {modes.map(mode => {
      const hits = variant[mode];
      const count = hits.filter(hit => pair.targets.includes(hit.doc_id)).length;
      return <details key={mode} className="pair-ranks">
        <summary><strong>{mode} · {mode === "B" ? "Кәдімгі іздеу" : "Жақсартылған іздеу"}</strong>
          <span className={count ? "pair-count is-hit" : "pair-count"}>{count}/{pair.targets.length} эталондық бап</span>
        </summary>
        <ol>{hits.map(hit => <li key={hit.doc_id} className={pair.targets.includes(hit.doc_id) ? "pair-match" : ""}>
          <a href={sourceHref({docId: hit.doc_id, start: hit.start, end: hit.end, from: "pairs." + pair.id})}>
            {titles[hit.doc_id] || hit.doc_id}
          </a> <code>{hit.doc_id}</code>
          {pair.targets.includes(hit.doc_id) && <span className="pair-count is-hit">Эталон</span>}
        </li>)}</ol>
      </details>;
    })}
  </section>;
}

export function SearchPairsPage({ route }: { route: Route }) {
  const [data, setData] = useState<Dataset | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState(route.params.get("q") ?? "");
  const [noise, setNoise] = useState(route.params.get("noise") ?? "");
  const [result, setResult] = useState(route.params.get("result") ?? "");
  const [selected, setSelected] = useState(route.params.get("id") ?? "");
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    fetch("./examples/search-pairs.json", { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(String(response.status));
        const json: Dataset = await response.json();
        if (json.format !== "dalel-search-pairs/1" || !Array.isArray(json.pairs)) throw new Error("format");
        if (!controller.signal.aborted) setData(json);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);
  const normalized = search.trim().toLocaleLowerCase("kk");
  const filtered = (data?.pairs ?? []).filter(pair => (!noise || pair.noise === noise)
    && (!result || outcome(pair) === result) && (!normalized || [pair.id, pair.clean.question,
      pair.noisy.question, ...pair.targets].some(value => value.toLocaleLowerCase("kk").includes(normalized))));
  const active = filtered.find(pair => pair.id === selected) ?? filtered[0];
  useEffect(() => {
    if (data) rememberInCurrentEntry(href("/lab/pairs", {id: active?.id, noise, result, q: search}));
  }, [active?.id, data, noise, result, search]);
  const reset = () => { setSearch(""); setNoise(""); setResult(""); };
  return <div className="page pair-page">
    <a href={href("/lab")}>← Сарапшы зертханасы</a>
    <h1 tabIndex={-1} data-page-heading>Іздеу тұрақтылығы</h1>
    <p className="lead">Бір сұрақ екі түрлі жазылса, іздеу тиісті бапты екі рет те таба ма?</p>
    {!data && (failed ? <div role="alert">Сынақ деректері ашылмады. <button className="btn" onClick={() => setAttempt(n => n + 1)}>Қайта жүктеу</button></div> : <p role="status">Сынақ нәтижелері жүктелуде…</p>)}
    {data && <>
      <p>Серіктестің {data.pairs.length} жұбында бастапқы мәтін мен өзгертілген нұсқа бөлек ізделді. Жұп есепке кіруі үшін екі нұсқаның да алғашқы бес бабында кемінде бір эталондық бап болуы керек. Бұл өлшем іздеуді бағалайды. Жауаптың мазмұны сарапшы зертханасында бөлек тексеріледі.</p>
      <div className="pair-scores" aria-label="Таңдалған жұптар бойынша нәтиже">
        {modes.map(mode => <section key={mode} className="pair-score">
          <span>{mode} · {mode === "B" ? "Кәдімгі іздеу" : "Жақсартылған іздеу"}</span>
          <strong>{filtered.filter(pair => stable(pair, mode)).length}<small> / {filtered.length}</small></strong>
          <span>жұпта бап екі рет те табылды</span>
          <small>Барлық қажетті бап табылған нұсқалар: {filtered.reduce((total, pair) =>
            total + [pair.clean, pair.noisy].filter(v => pair.targets.every(doc => v[mode].some(hit => hit.doc_id === doc))).length, 0)}/{2 * filtered.length}</small>
        </section>)}
      </div>
      <div className="pair-filters">
        <label>Сұрақ немесе бап<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
        <label>Жазылу түрі<select value={noise} onChange={e => setNoise(e.target.value)}>
          <option value="">Барлығы</option>{Object.entries(noiseNames).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
        </select></label>
        <label>Жұптың нәтижесі<select value={result} onChange={e => setResult(e.target.value)}>
          <option value="">Барлығы</option>{Object.entries(outcomes).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
        </select></label>
      </div>
      {active ? <article className="card stack pair-detail">
        <label className="pair-select">Салыстыратын жұп · {filtered.length}
          <select value={active.id} onChange={e => setSelected(e.target.value)}>
            {filtered.map(p => <option key={p.id} value={p.id}>{p.id} · {p.clean.question}</option>)}
          </select>
        </label>
        <h2>{active.id} · {noiseNames[active.noise]}</h2>
        <div className="pair-targets"><strong>Эталондық баптар</strong>{active.targets.map(docId =>
          <a key={docId} href={sourceHref({docId, from: "pairs." + active.id})} title={data.titles[docId]}>{docId}</a>)}</div>
        <div className="pair-columns" key={active.id}>
          <VariantResults pair={active} variant={active.clean} heading="Бастапқы сұрақ" titles={data.titles} />
          <VariantResults pair={active} variant={active.noisy} heading={noiseNames[active.noise]} titles={data.titles} />
        </div>
        <RepeatSearch key={active.id} pair={active} />
      </article> : <section className="card"><p role="status">Сүзгіге сәйкес жұп табылмады.</p><button className="btn" onClick={reset}>Сүзгілерді тазарту</button></section>}
      <MetricExample />
      <details className="pair-method"><summary>Деректер және қайталау әдісі</summary>
        <p>Әр сұрақ үшін B және C режимдерінде 10 үзінді алынып, алғашқы бес бірегей бап сақталды. Эталондар іздеу аяқталған соң салыстырылды. Жоғарыдағы сандар таңдалған сүзгіге тәуелді.</p>
        <p>Корпус <code>{data.snapshot}</code><br/>Сұрақтар SHA-256 <code>{data.gold_sha256}</code><br/>Іздеу коды SHA-256 <code>{data.search_sha256}</code></p>
        <p><a href="./examples/search-pairs.json" download>Толық тәжірибені жүктеу (JSON)</a></p>
      </details>
    </>}
  </div>;
}
