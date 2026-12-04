import { useEffect, useState } from "react";
import { caseIds, latestSeries as series, originalUrl, readTrialPair, type CaseId, type Pair } from "../lib/fourTrials";
import { answerStatus, secondsPrecise } from "../lib/labels";
import { t, tKnown, useLang } from "../i18n";
import { href } from "../lib/router";
import { sourceHref } from "../components/Source";

export function RecordedLabOverview() {
  const [id,setId]=useState<CaseId>("holiday");
  useLang();
  const parts=caseIds.flatMap(k=>series.checks[k].full.parts);
  const measures=[
    [parts.filter(p=>p.expected_section_with_citation).length,parts.length,"four.measure.cited"],
    [series.reviewedFull,parts.length,"four.measure.reviewed"],
    [series.reviewedPartial,caseIds.length,"four.measure.partial"],
  ] as const;
  return <><header className="secondary-head"><span className="sec-caption">{t("overview.eyebrow")} <code>{series.sha.slice(0,7)}</code></span>
    <h1 tabIndex={-1} data-page-heading>{t("four.title")}</h1>
    <p>{t("overview.lead")}</p></header>
    <section aria-label={t("overview.measures")} className="lab-stats"><div>{measures.map(([n,out,label])=><article key={label}>
      <strong>{n}<span>/{out}</span></strong><div aria-hidden="true" className="lab-meter">{Array.from({length:out},(_,i)=><i key={i} data-on={i<n}/>)}</div><p>{t(label)}</p>
    </article>)}</div><p className="sec-caption">{t("overview.measuresNote")}</p></section>
    <section aria-label={t("overview.compare")} className="lab-case-study"><div className="sec-tabs" role="group" aria-label={t("overview.chooseCase")}>
      {caseIds.map(k=><button key={k} aria-pressed={k===id} onClick={()=>setId(k)}>{t(`four.case.${k}`)}</button>)}</div>
      <RecordedPair key={id} id={id}/><div className="lab-details-link"><a href={href("/lab/four-trials",{case:id,series:series.id})} aria-label={t("four.title")}>{t("overview.fullProtocol")}</a>
        <span>{t("overview.reverse")}</span></div>
    </section></>;
}

function RecordedPair({id}:{id:CaseId}) {
  const [pair,setPair]=useState<Pair | null>(null);
  const [error,setError]=useState("");
  const [attempt,setAttempt]=useState(0);
  useLang();
  useEffect(()=>{
    const ctrl=new AbortController();
    setError("");
    readTrialPair(series,id,ctrl.signal).then(result=>{if(!ctrl.signal.aborted)setPair(result);},cause=>{if(!ctrl.signal.aborted)setError(cause instanceof Error ? cause.message : "recorded.openFailed");});
    return ()=>ctrl.abort();
  },[id,attempt]);
  if(error) return <div role="alert" className="sec-empty"><p>{tKnown(error)}</p><button className="btn" onClick={()=>setAttempt(n=>n+1)}>{t("recorded.reopen")}</button></div>;
  if(!pair) return <p className="sec-empty" role="status">{t("recorded.checking")}</p>;
  const {full,reduced,removed}=pair;
  const referenceDocs = new Set(series.checks[id].full.parts.map(part => part.ref_doc_id));
  const relevant = full.found.filter(p => referenceDocs.has(p.doc_id) && (full.sent.some(s => s.chunk_id === p.chunk_id) || removed.has(p.chunk_id)));
  const others = full.found.filter(p => !relevant.includes(p));
  const chip = (p: Pair["full"]["found"][number]) => <a key={p.chunk_id} data-removed={removed.has(p.chunk_id)} translate="no" title={removed.has(p.chunk_id) ? t("overview.notGiven") : p.title}
    href={sourceHref({docId:p.doc_id,start:p.start,end:p.end,from:"lab"})}>{removed.has(p.chunk_id) && "× "}{p.chunk_id}</a>;
  return <><p className="lab-question" lang="kk" translate="no">{full.answer.question}</p><div className="lab-found"><div className="sec-row-head"><h3>{t("overview.searchUnchanged", { n: full.found.length })}</h3><span>{t("overview.foundAndRemoved")}</span></div>
    <div className="lab-frags">{relevant.map(chip)}{others.length>0 && <details><summary>{t("overview.rest", { n: others.length })}</summary><div>{others.map(chip)}</div></details>}</div></div>
    <div className="lab-paired">{(["full","reduced"] as const).map(key=>{
      const run=key==="full"?full:reduced;
      return <article key={key}><div className="sec-row-head"><h3>{t(key==="full"?"four.full":"four.afterRemoval")}</h3>
        <a href={originalUrl(series,id,key)} download={id+"-"+key+".json"}>JSON</a></div>
        <div className="lab-measure"><span className={run.answer.status==="complete"?"sec-pill":"sec-pill amber-pill"}>{answerStatus(run.answer.status).label}</span>
          <span><code>{run.answer.status}</code> · {secondsPrecise(run.answer.latency_s, 1)} · {t("four.apiLine", { n: run.answer.llm_calls })}</span></div>
        <div className="lab-review"><span>{t("recorded.reviewLabel")}</span><p lang="kk" translate="no">{series.reviews[id][key]}</p></div></article>;
    })}</div></>;
}
