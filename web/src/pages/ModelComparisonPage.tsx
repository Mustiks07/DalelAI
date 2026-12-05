import { useEffect, useState } from "react";
import type { Answer, Mode } from "../api/types";
import { ErrorPanel } from "../components/Status";
import { Icon } from "../components/Icon";
import { sourceHref } from "../components/Source";
import { answerStatus, formatDateTime, seconds, secondsPrecise } from "../lib/labels";
import { plural, t, tKnown, useLang } from "../i18n";
import { href, rememberInCurrentEntry, type Route } from "../lib/router";
import { manifest, manifestUrl, modes, readRecording, responseFiles, review, reviewUrl, type Recording } from "../lib/recordedSeries";
import { useElapsed } from "../lib/useElapsed";
import { cancelRepeat, repeatMode, useSeriesRepeat } from "../state/seriesRepeat";
import benchmarkArchive from "../../../docs/evaluation/DalelAI-ABC-qwen35-4b-a0c2f0d.zip?url";
import "./modelComparison.css";

function timing(answer: Answer): string {
  return secondsPrecise(answer.latency_s);
}

function ArticleLink({ doc, start, end, children }: { doc: string; start?: number; end?: number; children: React.ReactNode }) {
  return <a href={sourceHref({ docId: doc, start, end, from: "lab" })}>{children}</a>;
}

function SourceDetails({ answer }: { answer: Answer }) {
  return <div className="series-sources">
    <div>
      <h4>{t("abc.sentPassages", { n: answer.retrieved.length })}</h4>
      {answer.retrieved.length ? <ul className="series-ids">
        {answer.retrieved.map(chunk => <li key={chunk}><ArticleLink doc={chunk.split("#")[0]!}><code>{chunk}</code></ArticleLink></li>)}
      </ul> : <p>{t(answer.mode === "A" ? "abc.noSearch" : "abc.nothingSent")}</p>}
    </div>
    <div>
      <h4>{t("abc.cited", { n: answer.citations.length })}</h4>
      {answer.citations.length ? <ul className="series-ids">
        {answer.citations.map(doc => <li key={doc}><ArticleLink doc={doc}><code>{doc}</code></ArticleLink></li>)}
      </ul> : <p>{t("abc.noCitations")}</p>}
    </div>
  </div>;
}

function AnswerText({ answer }: { answer: Answer }) {
  useLang();
  return <>
    <h4 className="series-original-title">{t("abc.answerText")}</h4>
    <p className="series-answer" lang="kk" translate="no">{answer.answer}</p>
    <p className="small muted">{t("abc.apiStatus")} {answerStatus(answer.status).label} (<code>{answer.status}</code>)
      {" · "}{t(answer.abstain ? "abc.abstained" : "abc.notAbstained")}
    </p>
    {answer.claims.some(claim => claim.evidence.length > 0) && <details className="series-disclosure">
      <summary>{t("abc.checkClaims")}</summary>
      {answer.claims.map((claim, i) => <div className="series-claim" key={i}>
        <h4 lang="kk" translate="no">{claim.part}</h4><p lang="kk" translate="no">{claim.text}</p>
        {claim.evidence.map(ev => <div className="series-evidence" key={ev.chunk_id + ":" + ev.start}>
          <blockquote lang="kk" translate="no">{ev.quote}</blockquote>
          <ArticleLink doc={ev.doc_id} start={ev.start} end={ev.end}>{t("four.openQuote", { n: ev.doc_id.split(":").pop() ?? "" })}</ArticleLink>
          <code>[{ev.start}, {ev.end})</code>
        </div>)}
      </div>)}
    </details>}
    <SourceDetails answer={answer} />
  </>;
}

function RunSettings({ recording }: { recording: Recording }) {
  const model = manifest.model;
  useLang();
  return <details className="series-disclosure series-method">
    <summary>{t("abc.settings")}</summary>
    <p>{t("abc.settingsLead")}</p>
    <dl className="meta">
      <dt>{t("abc.localModel")}</dt><dd><code>{model.name}</code> · {model.parameters} · {model.quantization} · Ollama {model.ollama}</dd>
      <dt>{t("abc.params")}</dt><dd><code>seed={model.seed}, temperature={model.temperature}, num_ctx={model.num_ctx}, num_predict={model.num_predict}, think={String(model.think)}</code></dd>
      <dt>{t("abc.computer")}</dt><dd>{manifest.computer.cpu} · {manifest.computer.ram_gib} GiB · {manifest.computer.gpu} · {manifest.computer.os}</dd>
      <dt>{t("abc.digest")}</dt><dd><code>{model.digest}</code></dd>
      <dt>{t("abc.corpus")}</dt><dd><code>{manifest.partner_snapshot}</code></dd>
      <dt>{t("abc.generatorSearch")}</dt><dd><code>{manifest.generator_sha}</code> / <code>{manifest.retrieval_sha}</code></dd>
    </dl>
    <h3>{t("abc.originals")}</h3>
    <p className="small">{t(recording.hashesVerified ? "abc.hashes" : "abc.noHashes")}</p>
    <ul className="series-files">
      {modes.map(mode => <li key={mode}><a download={mode + ".json"} href={responseFiles[mode]}>{mode}.json</a>
        <span>{t("abc.bytes", { n: manifest.results[mode].bytes })}</span><code>{manifest.results[mode].sha256}</code></li>)}
    </ul>
    <div className="cluster"><a href={manifestUrl} download="manifest.json">{t("abc.manifest")}</a>
      <a href={reviewUrl} download="runtime.md">{t("abc.reviewReport")}</a></div>
  </details>;
}

function LiveResult({ mode, saved }: { mode: Mode; saved: Answer }) {
  const { pending, errors, results } = useSeriesRepeat();
  const elapsed = useElapsed(pending?.at, Boolean(pending));
  const current = results[mode], error = errors[mode];
  useLang();
  return <section className="series-live" aria-labelledby="series-live-heading">
    <h2 id="series-live-heading">{t("abc.liveHeading")}</h2>
    <p>{t("abc.liveLead", { mode })}</p>
    <div className="cluster"><button className="btn btn-primary" disabled={Boolean(pending)} onClick={() => void repeatMode(mode)}>
      <Icon name="refresh"/>{t("abc.runNow", { mode })}
    </button>
    {pending && <button className="btn" onClick={cancelRepeat}>{t("abc.stopWaiting")}</button>}</div>
    {pending && <p role="status">{t("abc.computing", { mode: pending.mode, time: seconds(elapsed) })}</p>}
    {error && <ErrorPanel error={error} />}
    {current && <article className="series-live-answer" aria-label={t("abc.newResult")}>
      <h3>{t("abc.newAnswer", { mode })}</h3>
      <p className="small muted">{formatDateTime(current.at)} · {timing(current.answer)} · {t("four.apiLine", { n: current.answer.llm_calls })}</p>
      <p className="small">{t(saved.answer === current.answer.answer ? "abc.sameText" : "abc.differentText")}
        {" "}{t(saved.snapshot === current.answer.snapshot ? "abc.sameCorpus" : "abc.differentCorpus")}</p>
      <AnswerText answer={current.answer} />
    </article>}
  </section>;
}

export function ModelComparisonPage({ route }: { route: Route }) {
  const [recording, setRecording] = useState<Recording>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const chosen = route.params.get("mode");
  const initialMode: Mode = chosen === "A" || chosen === "C" ? chosen : "B";
  const [mode, setMode] = useState<Mode>(initialMode);
  useLang();
  useEffect(() => setMode(initialMode), [initialMode]);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    readRecording(controller.signal).then(result => { if (!controller.signal.aborted) setRecording(result); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "recorded.error.jsonNotOpened"); });
    return () => controller.abort();
  }, [attempt]);
  const answer = recording?.answers[mode];
  return <div className="page series-page">
    <a className="series-back" href={href("/lab")}><Icon name="back" size={15}/> {t("abc.back")}</a>
    <p className="eyebrow">{t("abc.eyebrow", { id: manifest.case_id, date: manifest.date_local })}</p>
    <h1 tabIndex={-1} data-page-heading>{t("abc.title")}</h1>
    <div className="series-question"><h2>{t("abc.question")}</h2><p lang="kk" translate="no">{manifest.question}</p></div>
    {!recording && !error && <p role="status">{t("abc.checking")}</p>}
    {error && <div role="alert"><p>{t("abc.openFailed")} {tKnown(error)}</p>
      <button className="btn" onClick={() => setAttempt(a => a + 1)}>{t("recorded.reopen")}</button></div>}
    {recording && answer && <>
      <section aria-label={t("abc.compare")}>
        <div className="series-choices">
          {modes.map(m => <button key={m} type="button" aria-pressed={mode === m} aria-controls="series-detail"
            className="series-choice" onClick={() => { setMode(m); rememberInCurrentEntry(href("/lab/abc", { mode: m })); }}>
            <span className="series-mode">{m}</span><span className="series-choice-name">{t(`recorded.mode.${m}`)}</span>
            <span className="series-finding" lang="kk" translate="no">{review[m].finding}</span>
            <span className="series-metric">{timing(recording.answers[m])} · {plural(recording.answers[m].citations.length, { one: "abc.citations.one", few: "abc.citations.few", many: "abc.citations.many" })}</span>
          </button>)}
        </div>
        <article id="series-detail" className="series-detail" aria-label={t("abc.detailAria", { mode })}>
          <div className="series-detail-head"><h2>{t("abc.savedAnswer", { mode })}</h2>
            <span className="small muted">{timing(answer)} · {t("four.apiLine", { n: answer.llm_calls })}</span></div>
          <aside className="series-review"><h3>{t("abc.vsReference")}</h3><p lang="kk" translate="no">{review[mode].detail}</p></aside>
          <AnswerText key={mode} answer={answer} />
        </article>
      </section>
      <RunSettings recording={recording}/>
      <section className="series-benchmark">
        <h2>{t("abc.benchmark")}</h2><p>{t("abc.benchmarkData")}</p>
        <a href={benchmarkArchive} download="DalelAI-ABC-qwen35-4b-a0c2f0d.zip">{t("abc.downloadBenchmark")}</a>
      </section>
      <LiveResult mode={mode} saved={answer} />
    </>}
  </div>;
}
