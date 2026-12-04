import { useEffect, useState } from "react";
import { AnswerSummary } from "../components/AnswerSummary";
import { ErrorPanel } from "../components/Status";
import { sourceHref } from "../components/Source";
import { downloadJson, stamp } from "../lib/download";
import { questionLengthError } from "../lib/question";
import { manifest, manifestUrl, review } from "../lib/recordedSeries";
import { readPairs, type Dataset } from "../lib/searchPairs";
import { bookingQuestion, changeVariant, checkBooking, checkRecording, checkSearch, juryReport,
  juryRun, recordReading, resetJuryRun, stopJuryRun } from "../state/juryRun";
import { useStore } from "../state/store";
import { plural, t, useLang } from "../i18n";
import "./juryRun.css";

type Step = ReturnType<typeof juryRun.get>["search" | "recorded" | "booking"];
function StepStatus({step}: {step: Step}) {
  useLang();
  if (step.state === "error") return <ErrorPanel error={step.error} />;
  if (step.state === "running") return <p role="status">{t("jury.running")}</p>;
  if (step.state === "cancelled") return <p role="status">{t("jury.cancelled")}</p>;
  return null;
}

export function JuryRunPage() {
  const run = useStore(juryRun, s => s);
  useLang();
  const [data, setData] = useState<Dataset | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    readPairs(controller.signal).then(d => {
      if (!d.pairs.some(p => p.id === manifest.case_id && p.clean.question === manifest.question)) throw new Error("pair");
      if (!controller.signal.aborted) setData(d);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);
  const pair = data?.pairs.find(p => p.id === manifest.case_id);
  const busy = [run.recorded, run.search, run.booking].some(s => s.state === "running");
  const hasRun = [run.recorded, run.search, run.booking].some(s => s.state !== "not_run");
  const noisy = run.variant ?? pair?.noisy.question ?? "";
  const rec = run.recorded.state === "completed" ? run.recorded.result : null;
  const search = run.search.state === "completed" ? run.search.result : null;
  const booking = run.booking.state === "completed" ? run.booking.result : null;
  return <div className="page jury-page">
    <a href="#/lab">{t("jury.back")}</a>
    <h1 data-page-heading tabIndex={-1}>{t("jury.title")}</h1>
    <p className="lead">{t("jury.lead")}</p>

    <section className="card stack" aria-labelledby="jury-record">
      <h2 id="jury-record">{t("jury.record")}</h2>
      <p lang="kk" translate="no">{manifest.question}</p>
      <div className="cluster"><button type="button" className="btn" disabled={busy} onClick={() => void checkRecording()}>{t("jury.openRecorded")}</button>
        <a href="#/lab/abc">{t("jury.abcLink")}</a></div>
      <span className="small muted">{t("jury.recordNote")}</span>
      <StepStatus step={run.recorded} />
      {rec && <div className="stack jury-result">
        <p role="status">{t(rec.sha256_checked ? "jury.sha" : "jury.noSha")}</p>
        <p><strong>{t("jury.expertFinding")}</strong> <span lang="kk" translate="no">{review.C.finding}</span></p>
        <AnswerSummary answer={rec.answer} from="jury" />
        <details><summary>{t("jury.verbatim")}</summary>
          {Array.from(new Map(rec.answer.claims.flatMap(c => c.evidence).map(e =>
            [e.doc_id+"@"+e.start+"-"+e.end, e] as const))).map(([key, e]) =>
            <blockquote className="law-quote" key={key}><p lang="kk" translate="no">{e.quote}</p><a href={sourceHref({docId:e.doc_id, start:e.start, end:e.end, from:"jury"})}>
              {e.doc_id} [{e.start}, {e.end})</a></blockquote>)}
        </details>
        <a href={manifestUrl} download="d057-manifest.json">{t("jury.manifest")}</a>
      </div>}
    </section>

    <section className="card stack" aria-labelledby="jury-search">
      <h2 id="jury-search">{t("jury.searchHeading")}</h2>
      <p>{t("jury.searchLead")}</p>
      <p className="small muted">{t("jury.searchLanguage")}</p>
      {!pair && (failed
        ? <p role="alert">{t("jury.pairFailed")} <button className="link-button" onClick={() => setAttempt(n => n+1)}>{t("jury.reload")}</button></p>
        : <p role="status">{t("jury.pairLoading")}</p>)}
      {pair && data && <>
        <label className="field" htmlFor="jury-noisy">{t("jury.variant")}</label>
        <textarea id="jury-noisy" lang="kk" className="textarea" rows={3} value={noisy} disabled={busy}
          onChange={e => changeVariant(e.target.value)} />
        {questionLengthError(noisy) && <p role="alert">{questionLengthError(noisy)}</p>}
        <div className="cluster"><button className="btn" disabled={busy || !noisy.trim() || Boolean(questionLengthError(noisy))}
          onClick={() => void checkSearch(data, pair)}>{t("jury.searchBoth")}</button>
          {noisy !== pair.noisy.question && <button className="link-button" disabled={busy}
            onClick={() => changeVariant(pair.noisy.question)}>{t("jury.restoreVariant")}</button>}
          <a href="#/lab/pairs?id=D-057">{t("jury.allPairs")}</a></div>
      </>}
      <span className="small muted">{t("jury.searchNote")}</span>
      <StepStatus step={run.search} />
      {run.search_trace && run.search.state !== "completed" && <p className="small" role="status">{t("jury.searchProgress", { n: run.search_trace.rows.length })}
        {run.search_trace.rows.map(row => " "+t(row.key === "clean" ? "jury.clean" : "jury.noisy")+" "+row.mode).join(" · ")}</p>}
      {search && <div className="stack jury-result">
        <p role="status">{t("jury.searchDone")}</p>
        <p className="small">{t("jury.tableNote")}</p>
        <div className="table-wrap"><table><caption>{t("jury.tableCaption")}</caption>
          <thead><tr><th scope="col">{t("jury.col.query")}</th>{search.targets.map(id => <th key={id} scope="col"><a
            href={sourceHref({docId:id, from:"jury"})} title={id}>{t("jury.article", { n: id.split(":").at(-1) ?? "" })}</a>
            <small className="jury-target-id">{id}</small></th>)}</tr></thead>
          <tbody>{search.rows.map(row => <tr key={row.key+row.mode}><th scope="row">{t(row.key === "clean" ? "jury.clean" : "jury.noisy")} · {row.mode}</th>
            {search.targets.map(id => <td key={id}>{row.target_ranks[id] ?? t("jury.absent")}</td>)}</tr>)}</tbody></table></div>
        {search.rows.map(row => <details key={row.key+row.mode}><summary>{t(row.key === "clean" ? "jury.clean" : "jury.noisy")} · {row.mode} · {plural(row.hits.length, { one: "count.articles.one", few: "count.articles.few", many: "count.articles.many" })}</summary>
          <ol>{row.hits.map(hit => <li key={hit.doc_id}><a href={sourceHref({docId:hit.doc_id, start:hit.start, end:hit.end, from:"jury"})}>
            <span lang="kk" translate="no">{data?.titles[hit.doc_id] || hit.doc_id}</span></a> <code>{hit.chunk_id}</code></li>)}</ol></details>)}
        <p className="small muted">{t("jury.serverCorpus")} <code>{search.health.snapshot || "—"}</code></p>
        {search.health.snapshot !== search.baseline_snapshot && <p role="alert">{t("jury.corpusMismatch")}</p>}
      </div>}
    </section>

    <section className="card stack" aria-labelledby="jury-booking">
      <h2 id="jury-booking">{t("jury.bookingHeading")}</h2>
      <p lang="kk" translate="no">{bookingQuestion}</p>
      <p className="small muted">{t("jury.bookingNote")}</p>
      <div><button className="btn" disabled={busy} onClick={() => void checkBooking()}>{t("jury.bookingCheck")}</button></div>
      <StepStatus step={run.booking} />
      {booking?.outcome === "technical_error" && <ErrorPanel error={booking.error} />}
      {booking?.outcome === "unavailable" && <p role="status">{t(booking.reason === "model_unavailable" ? "jury.modelUnavailable" : "jury.indexUnavailable")} {t("jury.notSent")}</p>}
      {booking?.outcome === "response" && <div className="stack jury-result">
        <p role="status"><strong>{t(booking.expected_fields_match ? "jury.fieldsMatch" : "jury.fieldsDiffer")}</strong></p>
        {booking.trial.generation?.digest?.startsWith("test-double-") && <p><strong>{t("jury.testDouble")}</strong></p>}
        <p>{t("jury.stateLine")} <code>{booking.trial.answer.status}</code> · abstain <code>{String(booking.trial.answer.abstain)}</code> ·
          {" "}{t("jury.counts", { quotes: booking.quote_count, cited: booking.trial.answer.citations.length, calls: booking.trial.answer.llm_calls })}</p>
        <p className="small">{t("jury.readNote")}</p>
        <AnswerSummary answer={booking.trial.answer} from="jury" />
        <fieldset className="stack"><legend>{t("jury.reviewerLegend")}</legend>
          {(["no_invented_detail", "invented_detail", "unclear"] as const).map(verdict =>
            <label key={verdict}><input type="radio" name="jury-reading" checked={run.reviewer_reading?.verdict === verdict}
              disabled={busy} onChange={() => recordReading(verdict)} /> {t(`jury.verdict.${verdict}`)}</label>)}
        </fieldset>
        <p className="small muted">{t("jury.model")} {booking.trial.generation?.model || t(booking.trial.answer.llm_calls ? "jury.modelNotReported" : "jury.modelNotCalled")}
          {booking.trial.generation?.digest && <> · <code>{booking.trial.generation.digest}</code></>}</p>
      </div>}
    </section>

    <section className="panel stack" aria-labelledby="jury-export"><h2 id="jury-export">{t("jury.exportHeading")}</h2>
      <p>{t("jury.exportLead")}</p>
      <div className="cluster"><button className="btn btn-primary" disabled={!hasRun || busy}
        onClick={() => downloadJson("dalel-jury-"+stamp()+".json", juryReport())}>{t("jury.save")}</button>
        {busy ? <button className="btn" onClick={stopJuryRun}>{t("jury.stop")}</button> :
          hasRun && <button className="btn btn-ghost" onClick={resetJuryRun}>{t("jury.reset")}</button>}</div>
      <a href="#/lab/four-trials">{t("jury.fourLink")}</a>
    </section>
  </div>;
}
