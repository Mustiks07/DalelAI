import { useEffect, useState } from "react";
import type { Evidence, Passage } from "../api/types";
import { sourceHref } from "../components/Source";
import { answerStatus } from "../lib/labels";
import { href, type Route } from "../lib/router";
import { checks, checksUrl, files, readTrialPair, reportUrl, reviews, type CaseId, type Pair, type Run, type Variant } from "../lib/fourTrials";
import "./fourTrials.css";

const caseIds = ["holiday", "marriage"] as const;
const controls = caseIds.flatMap(id => checks[id].full.parts);
const cited = controls.filter(part => part.expected_section_with_citation).length;

function quoteHref(e: Pick<Evidence, "doc_id" | "start" | "end">) {
  return sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from: "lab" });
}

function RunPanel({ id, kind, run }: { id: CaseId; kind: Variant; run: Run }) {
  const { answer } = run;
  const reduced = kind === "reduced";
  // The review of the recorded response identifies this separate source clause about venue.
  const venueException = id === "marriage" && !reduced
    ? run.sent.find(s => s.chunk_id === "K1100000518:13#0")?.units.find(e => e.start === 164 && e.end === 645)
    : undefined;
  return <article className="four-run" aria-label={reduced ? "Қысқартылған контекст" : "Толық контекст"}>
    <div className="four-run-title"><h3>{reduced ? "Негіз алынғаннан кейін" : "Толық контекст"}</h3>
      <a href={files[id][kind]} download={id + "-" + kind + ".json"} aria-label={kind + ".json"}>JSON ↓</a></div>
    <p className="small muted">API · <code>{answer.status}</code> ({answerStatus(answer.status).label}) · {answer.latency_s.toFixed(3)} с · модельге {answer.llm_calls} сұрау</p>
    <div className="four-review"><h4>Сараптау қорытындысы</h4><p>{reviews[id][kind]}</p>
      {venueException && <a className="small" href={quoteHref(venueException)}>13-баптағы тіркеу орны туралы ерекше жағдайды ашу</a>}
    </div>
    <h4>Модельдің тұжырымдары</h4>
    <ol className="four-claims">{answer.claims.map((claim, i) => <li key={i}>
      <span className="small muted">{claim.section}-бөлік · {claim.part}</span>
      <p>{claim.text}</p>
      {claim.evidence.length ? claim.evidence.map(e => <div key={e.chunk_id + ":" + e.start} className="four-quote">
        <a href={quoteHref(e)}>{e.doc_id.split(":").pop()}-баптағы дәйексөзді ашу</a>
        <details><summary>Дәл үзінді [{e.start}, {e.end})</summary><blockquote>{e.quote}</blockquote></details>
      </div>) : <span className="small">Дәйексөз жоқ.</span>}
    </li>)}</ol>
    <details className="four-subsection">
      <summary>Модельге берілген үзінділер · {run.sent.length}</summary>
      <ul className="four-list">{run.sent.map(s => <li key={s.chunk_id}>
        <code>{s.chunk_id}</code><span className="small"> · {s.citable ? "сілтеме беруге болады" : "тек контекст үшін"}</span>
        <ul>{s.units.map(e => <li key={e.start}><a href={quoteHref(e)}>{e.start}–{e.end}</a> <span className="small">{e.quote}</span></li>)}</ul>
      </li>)}</ul>
    </details>
    <p className="four-citations"><strong>Жауап сілтеген баптар</strong>{" "}
      {answer.citations.map(doc => <a key={doc} href={sourceHref({docId:doc, from:"lab"})}><code>{doc}</code></a>)}
      {!answer.citations.length && "Жоқ"}</p>
  </article>;
}

function Ranked({ rows, offset = 0 }: { rows: Passage[]; offset?: number }) {
  return <ol start={offset+1} className="four-ranked">{rows.map(p => <li key={p.chunk_id}>
    <a href={quoteHref(p)}>{p.title} <code>{p.chunk_id}</code></a>
  </li>)}</ol>;
}

function TrialPair({ id }: { id: CaseId }) {
  const [state, setState] = useState<Pair>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setError("");
    readTrialPair(id, ctrl.signal).then(pair => { if (!ctrl.signal.aborted) setState(pair); })
      .catch(e => { if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "Жазбаны ашу мүмкін болмады."); });
    return () => ctrl.abort();
  }, [id, attempt]);
  if (error) return <div role="alert"><p>{error}</p><button className="btn" onClick={() => setAttempt(v => v+1)}>Қайта ашу</button></div>;
  if (!state) return <p role="status">Екі жазба тексерілуде…</p>;
  const {full, reduced} = state;
  return <section className="four-pair" aria-labelledby="four-question">
    <h2 id="four-question">{reviews[id].title}</h2>
    <p className="series-question">{full.answer.question}</p>
    <div className="four-check"><strong>Іздеу нәтижесі өзгермеді · {full.found.length}/{full.found.length} үзінді</strong>
      <p>Генерация алдында <code>{Array.from(state.removed).join(", ")}</code> алынды. Қалған {reduced.sent.length} үзіндінің мәтіні мен реті сақталды.</p>
    </div>
    <details className="four-subsection">
      <summary>Алғашқы бес нәтиже және толық іздеу тізімі</summary>
      <Ranked rows={full.found.slice(0,5)} />
      <details><summary>Келесі {full.found.length - 5} нәтиже</summary><Ranked rows={full.found.slice(5)} offset={5}/></details>
      <p className="small muted">Бір сынақтың нөмірі · <code>{full.trial_id}</code></p>
    </details>
    <div className="four-runs"><RunPanel id={id} kind="full" run={full}/><RunPanel id={id} kind="reduced" run={reduced}/></div>
    <p className="small muted">{state.hashesVerified ? "Екі бастапқы JSON файлының SHA-256 мәні тексерілді." : "Жазбалардың метадеректері тексерілді. Браузерде SHA-256 қолжетімсіз."}
      {" "}Корпус · <code>{full.answer.snapshot}</code></p>
  </section>;
}

export function FourTrialsPage({ route }: {route: Route}) {
  const id: CaseId = route.params.get("case") === "marriage" ? "marriage" : "holiday";
  return <div className="page four-page">
    <a href={href("/lab")}>‹ Сарапшы зертханасы</a>
    <p className="eyebrow">Сақталған міндетті сынақ · C режимі · 5c91326</p>
    <h1 data-page-heading tabIndex={-1}>Екі сұрақ, төрт сынақ</h1>
    <p className="lead">Әр сұраққа модель екі рет жауап берді. Екінші жолы іздеу нәтижелері сақталып, модельге берілер алдында бір негіз алынды.</p>
    <section className="four-measures" aria-label="Төрт жазбаны бағалау">
      <div><strong>{cited}/{controls.length}</strong><span>Толық жауапта өз бөлігіне келтірілген эталондық дәйексөз</span></div>
      <div><strong>3/4</strong><span>Толық жауапта мағынасы дұрыс деп бағаланған тұжырым</span></div>
      <div><strong>1/2</strong><span>Негіз алынғанда дұрыс берілген ішінара жауап</span></div>
    </section>
    <p className="small muted">Дәйексөз сәйкестігі түпнұсқамен тексерілді. Соңғы екі көрсеткіш жауаптарды эталонмен қолмен салыстырудан алынды.</p>
    <nav className="four-nav" aria-label="Сынақ сұрағын таңдау">
      {caseIds.map(key => <a key={key} className={key===id?"btn btn-primary":"btn"} aria-current={key===id?"page":undefined}
        href={href("/lab/four-trials",{case:key})}>{reviews[key].title}</a>)}
    </nav>
    <TrialPair key={id} id={id}/>
    <div className="cluster"><a href={checksUrl} download="verification.json">Деректерді тексеру (JSON)</a>
      <a href={reportUrl} download="TWO_SOURCE_REVIEW.md">Толық сараптау есебі (Markdown, RU)</a></div>
  </div>;
}
