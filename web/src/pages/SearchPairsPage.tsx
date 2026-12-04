import { useEffect, useRef, useState } from "react";
import { modes, type Noise, readPairs, searchPair, type Dataset, type Hit, type Mode, type Pair, type Variant } from "../lib/searchPairs";
import { sourceHref } from "../components/Source";
import { href, navigate, rememberInCurrentEntry, type Route } from "../lib/router";
import { setLabQuestion } from "../state/lab";
import { t, useLang } from "../i18n";
import "./searchPairs.css";

const noiseKinds: readonly Noise[] = ["lat", "nokz", "typo"];
const noiseName = (noise: Noise) => t(`pairs.noise.${noise}`);
const outcomes = ["gained", "lost", "both", "neither"] as const;
type Outcome = typeof outcomes[number];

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
  useLang();
  return <details className="pair-method"><summary>{t("pairs.method")}</summary>
    <p>{t("pairs.methodLead")}</p>
    <ol>{pairs.map(([clean, noisy], i) => <li key={i}>{t("pairs.exampleRow", { clean: clean ?? "", noisy: noisy ?? "" })}
      {" "}{t(pairs[i]!.every(hit) ? "pairs.counted" : "pairs.notCounted")}</li>)}</ol>
    <label>{t("pairs.secondRank")} <select value={rank} onChange={e => setRank(Number(e.target.value))}>
      {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
    <p role="status">{t("pairs.exampleResult")} <strong>{count}/2</strong></p>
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
  useLang();
  useEffect(() => () => abort.current?.abort(), []);
  async function repeat() {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setStatus("pending");
    setRows([]);
    try {
      const fresh = await searchPair(pair.clean.question, pair.noisy.question, controller.signal);
      const next = fresh.map(({key, mode, hits}) => {
        const saved = pair[key][mode];
        const same = hits.length === saved.length && hits.every((hit, i) => hit.doc_id === saved[i]?.doc_id
          && hit.start === saved[i]?.start && hit.end === saved[i]?.end);
        return {key, mode, hits, same};
      });
      if (!controller.signal.aborted) { setRows(next); setStatus("done"); }
    } catch {
      if (!controller.signal.aborted) setStatus("error");
    }
  }
  return <div className="pair-repeat">
    <button type="button" className="btn" disabled={status === "pending"} onClick={() => void repeat()}>
      {t(status === "pending" ? "pairs.repeating" : "pairs.repeat")}
    </button>
    {status === "pending" && <button className="link-button" onClick={() => {abort.current?.abort(); setStatus("idle");}}>{t("pairs.stop")}</button>}
    {status === "error" && <p role="alert">{t("pairs.repeatFailed")}</p>}
    {status === "done" && <div role="status"><strong>{t("pairs.sameCount", { n: rows.filter(row => row.same).length })}</strong>
      <p className="small">{t("pairs.compared")}</p>
      {rows.some(row => !row.same) && <ul>{rows.filter(row => !row.same).map(row =>
        <li key={row.key + row.mode}>{row.key === "clean" ? t("pairs.cleanQuestion") : noiseName(pair.noise)} · {row.mode} ·
          {row.hits.length ? row.hits.map(hit => <a key={hit.doc_id} href={sourceHref({docId: hit.doc_id, start: hit.start, end: hit.end, from: "pairs."+pair.id})}> {hit.doc_id} </a>) : " " + t("pairs.noArticle")}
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
  useLang();
  return <section className="pair-question" aria-label={heading}>
    <h3>{heading}</h3>
    <p className="pair-question-text" lang="kk" translate="no">{variant.question}</p>
    <button type="button" className="link-button" onClick={tryQuestion}>{t("pairs.tryInLab")}</button>
    {modes.map(mode => {
      const hits = variant[mode];
      const count = hits.filter(hit => pair.targets.includes(hit.doc_id)).length;
      return <details key={mode} className="pair-ranks">
        <summary><strong>{mode} · {t(mode === "B" ? "pairs.modeB" : "pairs.modeC")}</strong>
          <span className={count ? "pair-count is-hit" : "pair-count"}>{t("pairs.targetCount", { n: count, total: pair.targets.length })}</span>
        </summary>
        <ol>{hits.map(hit => <li key={hit.doc_id} className={pair.targets.includes(hit.doc_id) ? "pair-match" : ""}>
          <a href={sourceHref({docId: hit.doc_id, start: hit.start, end: hit.end, from: "pairs." + pair.id})}>
            <span lang="kk" translate="no">{titles[hit.doc_id] || hit.doc_id}</span>
          </a> <code>{hit.doc_id}</code>
          {pair.targets.includes(hit.doc_id) && <span className="pair-count is-hit">{t("pairs.reference")}</span>}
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
  useLang();
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    readPairs(controller.signal).then(json => {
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
    <a href={href("/lab")}>{t("pairs.back")}</a>
    <h1 tabIndex={-1} data-page-heading>{t("pairs.title")}</h1>
    <p className="lead">{t("pairs.lead")}</p>
    {!data && (failed ? <div role="alert">{t("pairs.loadFailed")} <button className="btn" onClick={() => setAttempt(n => n + 1)}>{t("pairs.reload")}</button></div> : <p role="status">{t("pairs.loading")}</p>)}
    {data && <>
      <p>{t("pairs.intro", { n: data.pairs.length })}</p>
      <div className="pair-scores" aria-label={t("pairs.scores")}>
        {modes.map(mode => <section key={mode} className="pair-score">
          <span>{mode} · {t(mode === "B" ? "pairs.modeB" : "pairs.modeC")}</span>
          <strong>{filtered.filter(pair => stable(pair, mode)).length}<small> / {filtered.length}</small></strong>
          <span>{t("pairs.foundTwice")}</span>
          <small>{t("pairs.allFound", { n: filtered.reduce((total, pair) =>
            total + [pair.clean, pair.noisy].filter(v => pair.targets.every(doc => v[mode].some(hit => hit.doc_id === doc))).length, 0), total: 2 * filtered.length })}</small>
        </section>)}
      </div>
      <div className="pair-filters">
        <label>{t("pairs.filter.search")}<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
        <label>{t("pairs.filter.noise")}<select value={noise} onChange={e => setNoise(e.target.value)}>
          <option value="">{t("pairs.filter.all")}</option>{noiseKinds.map(k => <option key={k} value={k}>{noiseName(k)}</option>)}
        </select></label>
        <label>{t("pairs.filter.result")}<select value={result} onChange={e => setResult(e.target.value)}>
          <option value="">{t("pairs.filter.all")}</option>{outcomes.map(k => <option key={k} value={k}>{t(`pairs.outcome.${k}`)}</option>)}
        </select></label>
      </div>
      {active ? <article className="card stack pair-detail">
        <label className="pair-select">{t("pairs.select", { n: filtered.length })}
          <select value={active.id} onChange={e => setSelected(e.target.value)}>
            {filtered.map(p => <option key={p.id} value={p.id} lang="kk" translate="no">{p.id} · {p.clean.question}</option>)}
          </select>
        </label>
        <h2>{active.id} · {noiseName(active.noise)}</h2>
        <div className="pair-targets"><strong>{t("pairs.targets")}</strong>{active.targets.map(docId =>
          <a key={docId} href={sourceHref({docId, from: "pairs." + active.id})} title={data.titles[docId]} translate="no">{docId}</a>)}</div>
        <div className="pair-columns" key={active.id}>
          <VariantResults pair={active} variant={active.clean} heading={t("pairs.cleanQuestion")} titles={data.titles} />
          <VariantResults pair={active} variant={active.noisy} heading={noiseName(active.noise)} titles={data.titles} />
        </div>
        <RepeatSearch key={active.id} pair={active} />
      </article> : <section className="card"><p role="status">{t("pairs.noMatch")}</p><button className="btn" onClick={reset}>{t("pairs.clearFilters")}</button></section>}
      <MetricExample />
      <details className="pair-method"><summary>{t("pairs.dataMethod")}</summary>
        <p>{t("pairs.dataLead")}</p>
        <p>{t("pairs.corpus")} <code>{data.snapshot}</code><br/>{t("pairs.questionsSha")} <code>{data.gold_sha256}</code><br/>{t("pairs.searchSha")} <code>{data.search_sha256}</code></p>
        <p><a href="./examples/search-pairs.json" download>{t("pairs.download")}</a></p>
      </details>
    </>}
  </div>;
}
