import { TrialProjection } from "../components/TrialProjection";
import { useEffect, useState } from "react";
import type { Evidence, Passage } from "../api/types";
import { sourceHref } from "../components/Source";
import { answerStatus, claimStatus, secondsPrecise } from "../lib/labels";
import { t, tKnown, useLang } from "../i18n";
import { tx } from "../i18n/tx";
import { href, navigate, type Route } from "../lib/router";
import { createCase } from "../state/session";
import marriageBefore from "../../../docs/evaluation/observations/two-source-c319f03/extra-m2/full.json?url";
import marriageAfter from "../../../docs/evaluation/observations/adult-surname-0535fb8/response.json?url";
import holidayBefore from "../../../docs/evaluation/observations/mixed-record-f25e619/response.json?url";
import holidayAfter from "../../../docs/evaluation/observations/mixed-record-179aaad/response.json?url";
import { caseIds, latestSeries, originalUrl, readTrialPair, reverseChecksUrl, seriesList, type Series, type CaseId, type Pair, type Run, type Variant } from "../lib/fourTrials";
import "./fourTrials.css";

function quoteHref(from: string, e: Pick<Evidence, "doc_id" | "start" | "end">) {
  return sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from });
}

// Recorded question and team review stay in Kazakh as written; only the title is an interface label.
const extraChecks = {
  marriage: {
    title: "four.extra.marriage" as const,
    question: "Некемізді қидырғанда екеуміз де бірге келуіміз қажет пе? Тегімді өзгертпей-ақ қоюыма бола ма?",
    review: "31-бап модельге берілмеді. Алғашқы жауапта баланың тегі туралы 64-бап ересектің жағдайына қолданылған. Қайта тексергенде 13-бап бойынша қатысу ережесі сақталды. Ересектің тегі жөнінде негіз жеткіліксіз деп көрсетілді.",
    before: marriageBefore, after: marriageAfter,
  },
  holiday: {
    title: "four.extra.holiday" as const,
    question: "Мереке күні жұмыс істесем, оның орнына басқа демалыс күнін алуға бола ма? Авиабилетімнің нөмірі қандай?",
    review: "85-бап демалыс күні мен ақшалай төлемнің бірін таңдауға мүмкіндік береді. Алғашқы жауапта артық шарт қосылған. Қайта тексергенде таңдау ережесі дәл келтірілді. Билет нөмірін өз құжатыңыздан тексеру қажет екені көрсетілді.",
    before: holidayBefore, after: holidayAfter,
  },
};

function ExtraCheck({ id }: { id: CaseId }) {
  const check = extraChecks[id];
  useLang();
  return <details className="four-subsection">
    <summary>{t(check.title)}</summary>
    <blockquote lang="kk" translate="no">{check.question}</blockquote>
    <p className="small muted">{t("recorded.reviewLabel")}</p>
    <p lang="kk" translate="no">{check.review}</p>
    <div className="cluster">
      <a href={check.before} download={id + "-original.json"}>{t("four.originalJson")}</a>
      <a href={check.after} download={id + "-checked.json"}>{t("four.checkedJson")}</a>
      <button type="button" className="link-button" onClick={() => navigate(href("/case/" + createCase(check.question)))}>
        {t("four.askLocally")}
      </button>
    </div>
  </details>;
}

function RunPanel({ series, id, kind, run }: { series: Series; id: CaseId; kind: Variant; run: Run }) {
  const { answer } = run;
  useLang();
  const reduced = kind === "reduced";
  const from = ["four", series.id, id].join(".");
  // The review of the recorded response identifies this separate source clause about venue.
  const venueException = series.id === "before" && id === "marriage" && !reduced
    ? run.sent.find(s => s.chunk_id === "K1100000518:13#0")?.units.find(e => e.start === 164 && e.end === 645)
    : undefined;
  return <article className="four-run" aria-label={t(reduced ? "four.reduced" : "four.full")}>
    <div className="four-run-title"><h3>{t(reduced ? "four.afterRemoval" : "four.full")}</h3>
      <a href={originalUrl(series, id, kind)} download={series.sha.slice(0,7) + "-" + id + "-" + kind + ".json"} aria-label={kind + ".json"}>JSON ↓</a></div>
    <p className="small muted">API · <code>{answer.status}</code> ({answerStatus(answer.status).label}) · {secondsPrecise(answer.latency_s)} · {t("four.apiLine", { n: answer.llm_calls })}</p>
    <details className="four-subsection"><summary>{t("four.perPart")}</summary>
      <p className="small">{t("four.perPartNote")}</p>
      <ol>{series.checks[id][kind].parts.map(part => <li key={part.part}>
        <a href={sourceHref({docId:part.ref_doc_id, from})}><code>{part.ref_doc_id}</code></a> ·
        {" "}{t("four.refPassage")} {t(part.basis_sent ? "four.sent" : "four.notSent")} ·
        {" "}{t("four.inOwnPart")} {t(part.expected_section_with_citation ? "four.hasQuote" : "four.noQuote")}
        {part.missing_in_expected_section && " · " + t("four.gapMarked")}
      </li>)}</ol>
    </details>
    <div className="four-review"><h4>{t("recorded.reviewLabel")}</h4><p lang="kk" translate="no">{series.reviews[id][kind]}</p>
      {venueException && <a className="small" href={quoteHref(from, venueException)}>{t("four.venueException")}</a>}
    </div>
    <h4>{t("four.modelClaims")}</h4>
    <ol className="four-claims">{answer.claims.map((claim, i) => <li key={i}>
      <span className="small muted">{t("four.section", { n: claim.section ?? "?" })} · <span lang="kk" translate="no">{claim.part}</span> · {claimStatus(claim.status).label}</span>
      <p lang="kk" translate="no">{claim.text}</p>
      {claim.evidence.length ? claim.evidence.map(e => <div key={e.chunk_id + ":" + e.start} className="four-quote">
        <a href={quoteHref(from, e)}>{t("four.openQuote", { n: e.doc_id.split(":").pop() ?? "" })}</a>
        <details><summary>{t("four.exactPassage", { start: e.start, end: e.end })}</summary><blockquote lang="kk" translate="no">{e.quote}</blockquote></details>
      </div>) : <span className="small">{t("four.noQuoteDot")}</span>}
    </li>)}</ol>
    <details className="four-subsection">
      <summary>{t("four.sentPassages", { n: run.sent.length })}</summary>
      <ul className="four-list">{run.sent.map(s => <li key={s.chunk_id}>
        <code>{s.chunk_id}</code><span className="small"> · {t(s.citable ? "four.citable" : "four.contextOnly")}</span>
        <ul>{s.units.map(e => <li key={e.start}><a href={quoteHref(from, e)}>{e.start}–{e.end}</a> <span className="small" lang="kk" translate="no">{e.quote}</span></li>)}</ul>
      </li>)}</ul>
    </details>
    <p className="four-citations"><strong>{t("four.answerCited")}</strong>{" "}
      {answer.citations.map(doc => <a key={doc} href={sourceHref({docId:doc, from})}><code>{doc}</code></a>)}
      {!answer.citations.length && t("four.none")}</p>
  </article>;
}

function Ranked({ from, rows, offset = 0 }: { from: string; rows: Passage[]; offset?: number }) {
  return <ol start={offset+1} className="four-ranked">{rows.map(p => <li key={p.chunk_id}>
    <a href={quoteHref(from, p)}><span lang="kk" translate="no">{p.title}</span> <code>{p.chunk_id}</code></a>
  </li>)}</ol>;
}

function TrialPair({ series, id }: { series: Series; id: CaseId }) {
  const [state, setState] = useState<Pair>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useLang();
  useEffect(() => {
    const ctrl = new AbortController();
    setError("");
    readTrialPair(series, id, ctrl.signal).then(pair => { if (!ctrl.signal.aborted) setState(pair); })
      .catch(e => { if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "recorded.openFailed"); });
    return () => ctrl.abort();
  }, [series, id, attempt]);
  if (error) return <div role="alert"><p>{tKnown(error)}</p><button className="btn" onClick={() => setAttempt(v => v+1)}>{t("recorded.reopen")}</button></div>;
  if (!state) return <p role="status">{t("recorded.checking")}</p>;
  const {full, reduced} = state;
  const from = ["four", series.id, id].join(".");
  return <section className="four-pair" aria-labelledby="four-question">
    <h2 id="four-question">{t(`four.case.${id}`)}</h2>
    <p className="series-question" lang="kk" translate="no">{full.answer.question}</p>
    <div className="four-check"><strong>{t("four.searchUnchanged", { kept: full.found.length, n: full.found.length })}</strong>
      <p>{tx("four.removedBefore", { ids: <code>{Array.from(state.removed).join(", ")}</code>, n: reduced.sent.length })}</p>
    </div>
    <details className="four-subsection">
      <summary>{t("four.topFive")}</summary>
      <Ranked from={from} rows={full.found.slice(0,5)} />
      <details><summary>{t("four.nextResults", { n: full.found.length - 5 })}</summary><Ranked from={from} rows={full.found.slice(5)} offset={5}/></details>
      <p className="small muted">{t("four.trialNumber")} <code>{full.trial_id}</code></p>
    </details>
    <TrialProjection original={full} revised={reduced} excluded={[...state.removed]} archivedSha={series.sha} from={from}/>
    <div className="four-runs"><RunPanel series={series} id={id} kind="full" run={full}/><RunPanel series={series} id={id} kind="reduced" run={reduced}/></div>
    {full.generation && <details className="four-subsection"><summary>{t("four.genParams")}</summary>
      <p>{full.generation.model} · <code>{full.generation.digest || t("four.noDigest")}</code></p>
      <dl className="meta">{Object.entries(full.generation.options).map(([name,value]) =>
        <div key={name}><dt>{name}</dt><dd>{String(value)}</dd></div>)}</dl></details>}
    <p className="small muted">{t(state.hashesVerified ? "four.hashes" : "four.noHashes")}
      {" "}{t("four.corpus")} <code>{full.answer.snapshot}</code></p>
  </section>;
}

export function FourTrialsPage({ route }: {route: Route}) {
  const id: CaseId = route.params.get("case") === "marriage" ? "marriage" : "holiday";
  const series = seriesList.find(s => s.id === route.params.get("series")) ?? latestSeries;
  const controls = caseIds.flatMap(key => series.checks[key].full.parts);
  const cited = controls.filter(part => part.expected_section_with_citation).length;
  useLang();
  return <div className="page four-page">
    <a href={href("/lab")}>{t("four.backLab")}</a>
    <p className="eyebrow">{t("four.eyebrow", { sha: series.sha.slice(0,7) })}</p>
    <h1 data-page-heading tabIndex={-1}>{t("four.title")}</h1>
    <p className="lead">{t("four.lead")}</p>
    <nav className="four-nav" aria-label={t("four.seriesNav")}>
      {seriesList.map(s => <a key={s.id} className={s===series ? "btn btn-primary" : "btn"} aria-current={s===series ? "page" : undefined}
        href={href("/lab/four-trials", {series:s.id, case:id})}>{t(`four.series.${s.id}`)}</a>)}
    </nav>
    <section className="four-measures" aria-label={t("four.measures")}>
      <div><strong>{cited}/{controls.length}</strong><span>{t("four.measure.cited")}</span></div>
      <div><strong>{series.reviewedFull}/{controls.length}</strong><span>{t("four.measure.reviewed")}</span></div>
      <div><strong>{series.reviewedPartial}/{caseIds.length}</strong><span>{t("four.measure.partial")}</span></div>
    </section>
    <p className="small muted">{t("four.measuresNote")}</p>
    {series.id === "after" && <details className="four-subsection">
      <summary>{t("four.reverseSummary")}</summary>
      <p>{t("four.reverseLead")}</p>
      <p>{t(id === "holiday" ? "four.reverseHoliday" : "four.reverseMarriage")}</p>
      <div className="cluster"><a href={originalUrl(series,id,"reverse")} download={"222d18a-"+id+"-reverse.json"}>{t("four.reverseJson")}</a>
        <a href={reverseChecksUrl} download="reverse-verification-222d18a.json">{t("four.reverseChecks")}</a></div>
    </details>}
    <nav className="four-nav" aria-label={t("four.caseNav")}>
      {caseIds.map(key => <a key={key} className={key===id?"btn btn-primary":"btn"} aria-current={key===id?"page":undefined}
        href={href("/lab/four-trials",{series:series.id, case:key})}>{t(`four.case.${key}`)}</a>)}
    </nav>
    <TrialPair key={series.id+id} series={series} id={id}/>
    {series.id === "after" && <ExtraCheck id={id}/>}
    <p className="small muted">{t("four.code")} <code>{series.sha}</code></p>
    <div className="cluster"><a href={series.checksUrl} download={"verification-"+series.sha.slice(0,7)+".json"}>{t("four.dataChecks")}</a>
      <a href={series.reportUrl} download={"review-"+series.sha.slice(0,7)+".md"}>{t("four.fullReview")}</a></div>
  </div>;
}
