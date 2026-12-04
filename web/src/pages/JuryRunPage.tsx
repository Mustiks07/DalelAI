import { useEffect, useState } from "react";
import { AnswerSummary } from "../components/AnswerSummary";
import { ErrorPanel } from "../components/Status";
import { sourceHref } from "../components/Source";
import { downloadJson, stamp } from "../lib/download";
import { questionLengthError } from "../lib/question";
import { manifest, manifestUrl, review } from "../lib/recordedSeries";
import { href, rememberInCurrentEntry, type Route } from "../lib/router";
import { readPairs, type Dataset, type SearchRow } from "../lib/searchPairs";
import { bookingQuestion, changeAnswerSource, changeCase, changeVariant, checkAnswer, checkBooking, checkRecording,
  checkSearch, juryReport, juryRun, recordReading, resetJuryRun, stopJuryRun, variantOf, type QuestionSource } from "../state/juryRun";
import { useStore } from "../state/store";
import { locale, plural, t, useLang } from "../i18n";
import "./juryRun.css";

type Step = ReturnType<typeof juryRun.get>["search" | "recorded" | "answer" | "booking"];
const sourceName = (source: QuestionSource) => t(({clean: "jury.originalSource", dev_noisy: "jury.setVariant", jury_input: "jury.userVariant"} as const)[source]);
const rowName = (row: SearchRow) => row.key === "clean" ? t("jury.clean") : t("jury.noisy");
const time = (iso: string) => new Date(iso).toLocaleTimeString(locale(), {hour: "2-digit", minute: "2-digit", second: "2-digit"});
function StepStatus({step}: {step: Step}) {
  useLang();
  if (step.state === "error") return <ErrorPanel error={step.error} />;
  if (step.state === "running") return <p role="status">{t("jury.running")}</p>;
  if (step.state === "cancelled") return <p role="status">{t("jury.cancelled")}</p>;
  return null;
}

export function JuryRunPage({ route }: { route: Route }) {
  const run = useStore(juryRun, s => s);
  useLang();
  const wanted = route.params.get("id");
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
  // The pair in the address wins over the one kept in the session; a wrong number is reported.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const missing = data && wanted && wanted !== dismissed && !data.pairs.some(p => p.id === wanted) ? wanted : null;
  useEffect(() => {
    if (data && wanted && data.pairs.some(p => p.id === wanted)) changeCase(wanted);
  }, [data, wanted]);
  useEffect(() => {
    if (data && !missing) rememberInCurrentEntry(href("/lab/jury", {id: run.case_id}));
  }, [data, missing, run.case_id]);
  const choose = (id: string) => {
    setDismissed(wanted);
    changeCase(id);
    rememberInCurrentEntry(href("/lab/jury", {id}));
  };
  const pair = missing ? undefined : data?.pairs.find(p => p.id === run.case_id);
  const steps = [run.recorded, run.search, run.answer, run.booking];
  const busy = steps.some(s => s.state === "running");
  const busyCase = run.search.state === "running" || run.answer.state === "running";
  const hasRun = steps.some(s => s.state !== "not_run") || run.requests.length > 0;
  const noisy = pair ? variantOf(pair) : "";
  const asked = pair ? (run.answer_source === "clean" ? pair.clean.question : noisy.trim()) : "";
  const rec = run.recorded.state === "completed" ? run.recorded.result : null;
  const search = run.search.state === "completed" ? run.search.result : null;
  const answer = run.answer.state === "completed" ? run.answer.result : null;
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
      <p>{t("jury.chooseFrom", {n: data?.pairs.length ?? "…"})}</p>
      {!pair && (failed
        ? <p role="alert">{t("jury.pairFailed")} <button className="link-button" onClick={() => setAttempt(n => n+1)}>{t("jury.reload")}</button></p>
        : missing ? <p role="alert">{t("jury.missingId", {id: missing})}</p>
        : <p role="status">{t("jury.pairLoading")}</p>)}
      {data && <div className="jury-case">
        <label className="field" htmlFor="jury-case">{t("jury.pairNumber")}</label>
        <select id="jury-case" value={pair?.id ?? ""} onChange={e => choose(e.target.value)}>
          {!pair && <option value="">—</option>}
          {data.pairs.map(p => <option key={p.id} value={p.id}>{p.id} · {t(`pairs.noise.${p.noise}`)}</option>)}
        </select>
        {busyCase && <span className="small muted">{t("jury.pendingSwitch")}</span>}
      </div>}
      {pair && data && <>
        <dl className="jury-pair" data-case={pair.id}>
          <dt>{t("jury.original")}</dt><dd lang="kk" data-question="clean">{pair.clean.question}</dd>
          <dt>{t("jury.setNoise")} {t(`pairs.noise.${pair.noise}`)}</dt><dd lang="kk" data-question="noisy">{pair.noisy.question}</dd>
          <dt>{t("jury.target")}</dt><dd>{pair.targets.map(id => <span key={id} className="jury-target"><a
            href={sourceHref({docId: id, from: "jury."+pair.id})}><span lang="kk" translate="no">{data.titles[id] || id}</span></a> <code>{id}</code></span>)}</dd>
        </dl>
        <label className="field" htmlFor="jury-noisy">{t("jury.variant")}</label>
        <textarea id="jury-noisy" lang="kk" className="textarea" rows={3} value={noisy} disabled={busy}
          onChange={e => changeVariant(e.target.value)} />
        {questionLengthError(noisy) && <p role="alert">{questionLengthError(noisy)}</p>}
        <p className="small muted">{noisy.trim() === pair.noisy.question ? t("jury.variantFromSet") : t("jury.customVariant")}</p>
        <div className="cluster"><button className="btn" disabled={busy || !noisy.trim() || Boolean(questionLengthError(noisy))}
          onClick={() => void checkSearch(data)}>{t("jury.searchBoth")}</button>
          {noisy !== pair.noisy.question && <button className="link-button" disabled={busy}
            onClick={() => changeVariant(pair.noisy.question)}>{t("jury.restoreVariant")}</button>}
          <a href={href("/lab/pairs", {id: pair.id})}>{t("jury.allPairs")}</a></div>
      </>}
      <span className="small muted">{t("jury.searchNote")}</span>
      <StepStatus step={run.search} />
      {run.search_trace && run.search.state !== "completed" && <p className="small" role="status">{t("jury.traceCount")} {run.search_trace.rows.length}/4.
        {run.search_trace.rows.map(row => " "+(row.key === "clean" ? t("jury.clean") : t("jury.noisy"))+" "+row.mode).join(" · ")}</p>}
      {search && <div className="stack jury-result" data-result-case={search.case_id}>
        <p role="status">{search.case_id} {t("jury.resultsDone")}</p>
        <p className="small">{t("jury.rankNote")}</p>
        <div className="table-wrap"><table><caption>{t("jury.tableCaption")}</caption>
          <thead><tr><th scope="col">{t("jury.colQuery")}</th>{search.targets.map(id => <th key={id} scope="col"><a
            href={sourceHref({docId:id, from:"jury."+search.case_id})} title={id}>{t("jury.article", {n: id.split(":").at(-1) ?? id})}</a>
            <small className="jury-target-id">{id}</small></th>)}</tr></thead>
          <tbody>{search.rows.map(row => <tr key={row.key+row.mode}><th scope="row">{rowName(row)} · {row.mode}</th>
            {search.targets.map(id => <td key={id}>{row.target_ranks[id] ?? t("jury.absent")}{row.saved_target_ranks &&
              <small className="jury-saved"> ({row.saved_target_ranks[id] ?? t("jury.absentLower")})</small>}</td>)}</tr>)}</tbody></table></div>
        {search.rows.map(row => <details key={row.key+row.mode}><summary>{rowName(row)} · {row.mode} · {plural(row.hits.length, {one: "count.articles.one", few: "count.articles.few", many: "count.articles.many"})}</summary>
          <p className="small" lang="kk">«{row.question}»</p>
          <ol>{row.hits.map(hit => <li key={hit.doc_id}><a href={sourceHref({docId:hit.doc_id, start:hit.start, end:hit.end, from:"jury."+search.case_id})}>
            <span lang="kk" translate="no">{data?.titles[hit.doc_id] || hit.doc_id}</span></a> <code>{hit.chunk_id}</code></li>)}</ol></details>)}
        <p className="small muted">{t("jury.serverCorpus")} <code>{search.health.snapshot || "—"}</code> {t("jury.savedCorpus")} <code>{search.baseline_snapshot}</code>
          {run.search.state === "completed" && <> · {time(run.search.started_at)}–{time(run.search.finished_at)}</>}</p>
        {search.health.snapshot !== search.baseline_snapshot && <p role="alert">{t("jury.corpusMismatch")}</p>}
      </div>}
    </section>

    {pair && data && <section className="card stack" aria-labelledby="jury-answer">
      <h2 id="jury-answer">{t("jury.selectedAnswer")} {pair.id}</h2>
      <p>{t("jury.askHint")}</p>
      <fieldset className="stack" disabled={busy}><legend>{t("jury.answerSource")}</legend>
        <label><input type="radio" name="jury-answer-source" checked={run.answer_source === "clean"}
          onChange={() => changeAnswerSource("clean")} /> {t("jury.useOriginal")}</label>
        <label><input type="radio" name="jury-answer-source" checked={run.answer_source === "variant"}
          onChange={() => changeAnswerSource("variant")} /> {t("jury.useVariant")}</label>
      </fieldset>
      <p className="small" lang="kk">«{asked}»</p>
      <div className="cluster"><button className="btn" disabled={busy || !asked.trim() || Boolean(questionLengthError(asked))}
        onClick={() => void checkAnswer(data)}>{t("jury.generate")}</button></div>
      <p className="small muted">{pair.id === manifest.case_id
        ? t("jury.archivedAvailable")
        : t("jury.noArchive")}</p>
      <StepStatus step={run.answer} />
      {answer && <div className="stack jury-result" data-result-case={answer.case_id}>
        <p className="small"><strong>{answer.case_id}</strong> · {sourceName(answer.question_source)} {t("jury.modeC")}{run.answer.state === "completed" && <> · {time(run.answer.started_at)}–{time(run.answer.finished_at)}</>}</p>
        <p className="small">{t("jury.sentQuestion")}<span lang="kk">{answer.question}</span>»</p>
        {answer.outcome === "unavailable" && <p role="status">{answer.reason === "model_unavailable" ? t("jury.modelUnavailable") : t("jury.indexUnavailable")} {t("jury.notSent")}</p>}
        {answer.outcome === "technical_error" && <ErrorPanel error={answer.error} />}
        {answer.outcome === "response" && <>
          {answer.generation?.digest?.startsWith("test-double-") && <p><strong>{t("jury.doubleWarning")}</strong></p>}
          {!answer.question_echo_matches && <p role="alert">{t("jury.wrongQuestion")}</p>}
          <AnswerSummary answer={answer.trial.answer} from={"jury."+answer.case_id} />
          <p className="small">{t("jury.targetQuotes")} {answer.quoted_targets.length}/{answer.targets.length}{t("jury.quoteLink")}</p>
          <p className="small muted">{t("jury.model")} {answer.generation?.model || answer.model_reported_by_health || (answer.trial.answer.llm_calls ? t("jury.noModelInfo") : t("jury.noCall"))}
            {answer.generation?.digest && <> · <code>{answer.generation.digest}</code></>} {t("jury.calls")} {answer.trial.answer.llm_calls}
            {" "}{t("jury.corpus")} <code>{answer.trial.answer.snapshot || "—"}</code> {t("jury.trial")} <code>{answer.trial.trial_id}</code></p>
        </>}
      </div>}
    </section>}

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
