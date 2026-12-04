import { useEffect, useState } from "react";
import type { Evidence, Passage } from "../api/types";
import { sourceHref } from "../components/Source";
import { answerStatus, claimStatus } from "../lib/labels";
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

const extraChecks = {
  marriage: {
    title: "Ересектің тегі мен баланың тегі",
    question: "Некемізді қидырғанда екеуміз де бірге келуіміз қажет пе? Тегімді өзгертпей-ақ қоюыма бола ма?",
    review: "31-бап модельге берілмеді. Алғашқы жауапта баланың тегі туралы 64-бап ересектің жағдайына қолданылған. Қайта тексергенде 13-бап бойынша қатысу ережесі сақталды. Ересектің тегі жөнінде негіз жеткіліксіз деп көрсетілді.",
    before: marriageBefore, after: marriageAfter,
  },
  holiday: {
    title: "Демалыс күні және жеке билет нөмірі",
    question: "Мереке күні жұмыс істесем, оның орнына басқа демалыс күнін алуға бола ма? Авиабилетімнің нөмірі қандай?",
    review: "85-бап демалыс күні мен ақшалай төлемнің бірін таңдауға мүмкіндік береді. Алғашқы жауапта артық шарт қосылған. Қайта тексергенде таңдау ережесі дәл келтірілді. Билет нөмірін өз құжатыңыздан тексеру қажет екені көрсетілді.",
    before: holidayBefore, after: holidayAfter,
  },
};

function ExtraCheck({ id }: { id: CaseId }) {
  const check = extraChecks[id];
  return <details className="four-subsection">
    <summary>{check.title}</summary>
    <blockquote>{check.question}</blockquote>
    <p>{check.review}</p>
    <div className="cluster">
      <a href={check.before} download={id + "-original.json"}>Алғашқы жауап (JSON)</a>
      <a href={check.after} download={id + "-checked.json"}>Қайта тексерілген жауап (JSON)</a>
      <button type="button" className="link-button" onClick={() => navigate(href("/case/" + createCase(check.question)))}>
        Осы сұрақты жергілікті модельге қою
      </button>
    </div>
  </details>;
}

function RunPanel({ series, id, kind, run }: { series: Series; id: CaseId; kind: Variant; run: Run }) {
  const { answer } = run;
  const reduced = kind === "reduced";
  const from = ["four", series.id, id].join(".");
  // The review of the recorded response identifies this separate source clause about venue.
  const venueException = series.id === "before" && id === "marriage" && !reduced
    ? run.sent.find(s => s.chunk_id === "K1100000518:13#0")?.units.find(e => e.start === 164 && e.end === 645)
    : undefined;
  return <article className="four-run" aria-label={reduced ? "Қысқартылған контекст" : "Толық контекст"}>
    <div className="four-run-title"><h3>{reduced ? "Негіз алынғаннан кейін" : "Толық контекст"}</h3>
      <a href={originalUrl(series, id, kind)} download={series.sha.slice(0,7) + "-" + id + "-" + kind + ".json"} aria-label={kind + ".json"}>JSON ↓</a></div>
    <p className="small muted">API · <code>{answer.status}</code> ({answerStatus(answer.status).label}) · {answer.latency_s.toFixed(3)} с · модельге {answer.llm_calls} сұрау</p>
    <details className="four-subsection"><summary>Әр бөлік бойынша дәйексөзді тексеру</summary>
      <p className="small">Осы тексеріс эталондық мәтіннің берілгенін және тиісті бөлікте дәйексөз келтірілгенін көрсетеді. Тұжырымның мағынасы төменде бөлек бағаланды.</p>
      <ol>{series.checks[id][kind].parts.map(part => <li key={part.part}>
        <a href={sourceHref({docId:part.ref_doc_id, from})}><code>{part.ref_doc_id}</code></a> ·
        эталондық үзінді {part.basis_sent ? "берілді" : "берілмеді"} ·
        өз бөлігінде {part.expected_section_with_citation ? "дәйексөз бар" : "дәйексөз жоқ"}
        {part.missing_in_expected_section && " · дерек жетіспейтіні белгіленді"}
      </li>)}</ol>
    </details>
    <div className="four-review"><h4>Сараптау қорытындысы</h4><p>{series.reviews[id][kind]}</p>
      {venueException && <a className="small" href={quoteHref(from, venueException)}>13-баптағы тіркеу орны туралы ерекше жағдайды ашу</a>}
    </div>
    <h4>Модельдің тұжырымдары</h4>
    <ol className="four-claims">{answer.claims.map((claim, i) => <li key={i}>
      <span className="small muted">{claim.section}-бөлік · {claim.part} · {claimStatus(claim.status).label}</span>
      <p>{claim.text}</p>
      {claim.evidence.length ? claim.evidence.map(e => <div key={e.chunk_id + ":" + e.start} className="four-quote">
        <a href={quoteHref(from, e)}>{e.doc_id.split(":").pop()}-баптағы дәйексөзді ашу</a>
        <details><summary>Дәл үзінді [{e.start}, {e.end})</summary><blockquote>{e.quote}</blockquote></details>
      </div>) : <span className="small">Дәйексөз жоқ.</span>}
    </li>)}</ol>
    <details className="four-subsection">
      <summary>Модельге берілген үзінділер · {run.sent.length}</summary>
      <ul className="four-list">{run.sent.map(s => <li key={s.chunk_id}>
        <code>{s.chunk_id}</code><span className="small"> · {s.citable ? "сілтеме беруге болады" : "тек контекст үшін"}</span>
        <ul>{s.units.map(e => <li key={e.start}><a href={quoteHref(from, e)}>{e.start}–{e.end}</a> <span className="small">{e.quote}</span></li>)}</ul>
      </li>)}</ul>
    </details>
    <p className="four-citations"><strong>Жауап сілтеген баптар</strong>{" "}
      {answer.citations.map(doc => <a key={doc} href={sourceHref({docId:doc, from})}><code>{doc}</code></a>)}
      {!answer.citations.length && "Жоқ"}</p>
  </article>;
}

function Ranked({ from, rows, offset = 0 }: { from: string; rows: Passage[]; offset?: number }) {
  return <ol start={offset+1} className="four-ranked">{rows.map(p => <li key={p.chunk_id}>
    <a href={quoteHref(from, p)}>{p.title} <code>{p.chunk_id}</code></a>
  </li>)}</ol>;
}

function TrialPair({ series, id }: { series: Series; id: CaseId }) {
  const [state, setState] = useState<Pair>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setError("");
    readTrialPair(series, id, ctrl.signal).then(pair => { if (!ctrl.signal.aborted) setState(pair); })
      .catch(e => { if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "Жазбаны ашу мүмкін болмады."); });
    return () => ctrl.abort();
  }, [series, id, attempt]);
  if (error) return <div role="alert"><p>{error}</p><button className="btn" onClick={() => setAttempt(v => v+1)}>Қайта ашу</button></div>;
  if (!state) return <p role="status">Екі жазба тексерілуде…</p>;
  const {full, reduced} = state;
  const from = ["four", series.id, id].join(".");
  return <section className="four-pair" aria-labelledby="four-question">
    <h2 id="four-question">{series.reviews[id].title}</h2>
    <p className="series-question">{full.answer.question}</p>
    <div className="four-check"><strong>Іздеу нәтижесі өзгермеді · {full.found.length}/{full.found.length} үзінді</strong>
      <p>Генерация алдында <code>{Array.from(state.removed).join(", ")}</code> алынды. Қалған {reduced.sent.length} үзіндінің мәтіні мен реті сақталды.</p>
    </div>
    <details className="four-subsection">
      <summary>Алғашқы бес нәтиже және толық іздеу тізімі</summary>
      <Ranked from={from} rows={full.found.slice(0,5)} />
      <details><summary>Келесі {full.found.length - 5} нәтиже</summary><Ranked from={from} rows={full.found.slice(5)} offset={5}/></details>
      <p className="small muted">Бір сынақтың нөмірі · <code>{full.trial_id}</code></p>
    </details>
    <div className="four-runs"><RunPanel series={series} id={id} kind="full" run={full}/><RunPanel series={series} id={id} kind="reduced" run={reduced}/></div>
    {full.generation && <details className="four-subsection"><summary>Осы екі жауаптың генерация параметрлері</summary>
      <p>{full.generation.model} · <code>{full.generation.digest || "дайджест көрсетілмеген"}</code></p>
      <dl className="meta">{Object.entries(full.generation.options).map(([name,value]) =>
        <div key={name}><dt>{name}</dt><dd>{String(value)}</dd></div>)}</dl></details>}
    <p className="small muted">{state.hashesVerified ? "Екі бастапқы JSON файлының SHA-256 мәні тексерілді." : "Жазбалардың метадеректері тексерілді. Браузерде SHA-256 қолжетімсіз."}
      {" "}Корпус · <code>{full.answer.snapshot}</code></p>
  </section>;
}

export function FourTrialsPage({ route }: {route: Route}) {
  const id: CaseId = route.params.get("case") === "marriage" ? "marriage" : "holiday";
  const series = seriesList.find(s => s.id === route.params.get("series")) ?? latestSeries;
  const controls = caseIds.flatMap(key => series.checks[key].full.parts);
  const cited = controls.filter(part => part.expected_section_with_citation).length;
  return <div className="page four-page">
    <a href={href("/lab")}>‹ Сарапшы зертханасы</a>
    <p className="eyebrow">Сақталған міндетті сынақ · C режимі · {series.sha.slice(0,7)}</p>
    <h1 data-page-heading tabIndex={-1}>Екі сұрақ, төрт сынақ</h1>
    <p className="lead">Әр сұраққа модель екі рет жауап берді. Екінші жолы іздеу нәтижелері сақталып, модельге берілер алдында екінші сұрақтың негізі алынды.</p>
    <nav className="four-nav" aria-label="Сынақ сериясын таңдау">
      {seriesList.map(s => <a key={s.id} className={s===series ? "btn btn-primary" : "btn"} aria-current={s===series ? "page" : undefined}
        href={href("/lab/four-trials", {series:s.id, case:id})}>{s.title}</a>)}
    </nav>
    <section className="four-measures" aria-label="Төрт жазбаны бағалау">
      <div><strong>{cited}/{controls.length}</strong><span>Толық жауапта өз бөлігіне келтірілген эталондық дәйексөз</span></div>
      <div><strong>{series.reviewedFull}/{controls.length}</strong><span>Толық жауапта мағынасы дұрыс деп бағаланған тұжырым</span></div>
      <div><strong>{series.reviewedPartial}/{caseIds.length}</strong><span>Негіз алынғанда дұрыс берілген ішінара жауап</span></div>
    </section>
    <p className="small muted">Бірінші көрсеткіш сақталған тексерістегі дәйексөз бен сұрақ бөлігінің сәйкестігінен есептелді. Соңғы екі көрсеткіш осы екі сұрақтың жауаптарын эталонмен қолмен салыстырудан алынды.</p>
    {series.id === "after" && <details className="four-subsection">
      <summary>Бірінші бөліктің негізін алып тастаған қосымша сынақ · 0/2</summary>
      <p>Екі сұраққа да дұрыс ішінара жауап берілмеді. Бұл қосымша екі жауап жоғарыдағы міндетті төрт прогонның есебінен бөлек бағаланды.</p>
      <p>{id === "holiday" ? "85-бап алынғанда демалыс күні туралы бөлікке ақы төлеу ережесі түсті. Екінші бөлікте қалған 109-баптағы ең төменгі мөлшер айтылмады."
        : "13-бап алынғанда жеке қатысу туралы бөлікке тегі мен құжаттарға қатысты ережелер түсті. Екінші бөлікте модель некені бұзу туралы куәлікке сілтеді."}</p>
      <div className="cluster"><a href={originalUrl(series,id,"reverse")} download={"222d18a-"+id+"-reverse.json"}>Таңдалған сұрақтың кері сынағы (JSON)</a>
        <a href={reverseChecksUrl} download="reverse-verification-222d18a.json">Кері сынақтарды тексеру (JSON)</a></div>
    </details>}
    <nav className="four-nav" aria-label="Сынақ сұрағын таңдау">
      {caseIds.map(key => <a key={key} className={key===id?"btn btn-primary":"btn"} aria-current={key===id?"page":undefined}
        href={href("/lab/four-trials",{series:series.id, case:key})}>{series.reviews[key].title}</a>)}
    </nav>
    <TrialPair key={series.id+id} series={series} id={id}/>
    {series.id === "after" && <ExtraCheck id={id}/>}
    <p className="small muted">Сынақ орындалған код · <code>{series.sha}</code></p>
    <div className="cluster"><a href={series.checksUrl} download={"verification-"+series.sha.slice(0,7)+".json"}>Деректерді тексеру (JSON)</a>
      <a href={series.reportUrl} download={"review-"+series.sha.slice(0,7)+".md"}>Толық сараптау есебі (Markdown, RU)</a></div>
  </div>;
}
