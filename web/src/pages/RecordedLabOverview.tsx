import { useEffect, useState } from "react";
import { caseIds, latestSeries as series, originalUrl, readTrialPair, type CaseId, type Pair } from "../lib/fourTrials";
import { answerStatus } from "../lib/labels";
import { href } from "../lib/router";
import { sourceHref } from "../components/Source";

export function RecordedLabOverview() {
  const [id,setId]=useState<CaseId>("holiday");
  const parts=caseIds.flatMap(k=>series.checks[k].full.parts);
  const measures=[
    [parts.filter(p=>p.expected_section_with_citation).length,parts.length,"Толық жауапта өз бөлігіне келтірілген эталондық дәйексөз"],
    [series.reviewedFull,parts.length,"Толық жауапта мағынасы дұрыс деп бағаланған тұжырым"],
    [series.reviewedPartial,caseIds.length,"Негіз алынғанда дұрыс берілген ішінара жауап"],
  ] as const;
  return <><header className="secondary-head"><span className="sec-caption">Сақталған міндетті сынақ · C режимі · <code>{series.sha.slice(0,7)}</code></span>
    <h1 tabIndex={-1} data-page-heading>Екі сұрақ, төрт сынақ</h1>
    <p>Әр сұраққа модель екі рет жауап берді. Екінші жолы іздеу нәтижелері сақталып, модельге берілер алдында бір негіз алынды.</p></header>
    <section aria-label="Көрсеткіштер" className="lab-stats"><div>{measures.map(([n,out,label])=><article key={label}>
      <strong>{n}<span>/{out}</span></strong><div aria-hidden="true" className="lab-meter">{Array.from({length:out},(_,i)=><i key={i} data-on={i<n}/>)}</div><p>{label}</p>
    </article>)}</div><p className="sec-caption">Дәйексөздің сәйкестігі түпнұсқамен тексерілді. Соңғы екі көрсеткіш осы екі сұрақтың қолмен сарапталған жауаптарына қатысты.</p></section>
    <section aria-label="Сақталған жауаптарды салыстыру" className="lab-case-study"><div className="sec-tabs" role="group" aria-label="Сақталған сұрақты таңдау">
      {caseIds.map(k=><button key={k} aria-pressed={k===id} onClick={()=>setId(k)}>{series.reviews[k].title}</button>)}</div>
      <RecordedPair key={id} id={id}/><div className="lab-details-link"><a href={href("/lab/four-trials",{case:id,series:series.id})} aria-label="Екі сұрақ, төрт сынақ">Толық хаттама және дәйексөздер ↗</a>
        <span>Кері сынақта бірінші негіз алынғанда · 0/2</span></div>
    </section></>;
}

function RecordedPair({id}:{id:CaseId}) {
  const [pair,setPair]=useState<Pair | null>(null);
  const [error,setError]=useState("");
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    setError("");
    readTrialPair(series,id,ctrl.signal).then(result=>{if(!ctrl.signal.aborted)setPair(result);},cause=>{if(!ctrl.signal.aborted)setError(cause instanceof Error ? cause.message : "Жазбаны ашу мүмкін болмады.");});
    return ()=>ctrl.abort();
  },[id,attempt]);
  if(error) return <div role="alert" className="sec-empty"><p>{error}</p><button className="btn" onClick={()=>setAttempt(n=>n+1)}>Қайта ашу</button></div>;
  if(!pair) return <p className="sec-empty" role="status">Екі жазба тексерілуде…</p>;
  const {full,reduced,removed}=pair;
  const referenceDocs = new Set(series.checks[id].full.parts.map(part => part.ref_doc_id));
  const relevant = full.found.filter(p => referenceDocs.has(p.doc_id) && (full.sent.some(s => s.chunk_id === p.chunk_id) || removed.has(p.chunk_id)));
  const others = full.found.filter(p => !relevant.includes(p));
  const chip = (p: Pair["full"]["found"][number]) => <a key={p.chunk_id} data-removed={removed.has(p.chunk_id)} title={removed.has(p.chunk_id) ? "Модельге берілмеді" : p.title}
    href={sourceHref({docId:p.doc_id,start:p.start,end:p.end,from:"lab"})}>{removed.has(p.chunk_id) && "× "}{p.chunk_id}</a>;
  return <><p className="lab-question">{full.answer.question}</p><div className="lab-found"><div className="sec-row-head"><h3>Іздеу нәтижесі өзгермеді · {full.found.length} үзінді</h3><span>Табылғандар және алынған негіз</span></div>
    <div className="lab-frags">{relevant.map(chip)}{others.length>0 && <details><summary>Қалған {others.length} үзінді</summary><div>{others.map(chip)}</div></details>}</div></div>
    <div className="lab-paired">{(["full","reduced"] as const).map(key=>{
      const run=key==="full"?full:reduced;
      return <article key={key}><div className="sec-row-head"><h3>{key==="full"?"Толық контекст":"Негіз алынғаннан кейін"}</h3>
        <a href={originalUrl(series,id,key)} download={id+"-"+key+".json"}>JSON</a></div>
        <div className="lab-measure"><span className={run.answer.status==="complete"?"sec-pill":"sec-pill amber-pill"}>{answerStatus(run.answer.status).label}</span>
          <span><code>{run.answer.status}</code> · {run.answer.latency_s.toLocaleString("kk-KZ",{maximumFractionDigits:1})} с · модельге {run.answer.llm_calls} сұрау</span></div>
        <div className="lab-review"><span>Сараптау қорытындысы</span><p>{series.reviews[id][key]}</p></div></article>;
    })}</div></>;
}
