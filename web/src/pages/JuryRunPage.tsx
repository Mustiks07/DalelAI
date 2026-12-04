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
import "./juryRun.css";

type Step = ReturnType<typeof juryRun.get>["search" | "recorded" | "booking"];
function StepStatus({step}: {step: Step}) {
  if (step.state === "error") return <ErrorPanel error={step.error} />;
  if (step.state === "running") return <p role="status">Орындалуда…</p>;
  if (step.state === "cancelled") return <p role="status">Тоқтатылды. Бұл қадамның нәтижесі алынбады.</p>;
  return null;
}

export function JuryRunPage() {
  const run = useStore(juryRun, s => s);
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
    <a href="#/lab">← Сарапшы зертханасы</a>
    <h1 data-page-heading tabIndex={-1}>Қазылардың бақылау хаттамасы</h1>
    <p className="lead">Сақталған жауапты оқыңыз, сұрақтың жазылуын өзгертіп іздеңіз және жүйенің жеке дерек туралы жауабын тексеріңіз.</p>

    <section className="card stack" aria-labelledby="jury-record">
      <h2 id="jury-record">Сақталған жауап · D-057</h2>
      <p>{manifest.question}</p>
      <div className="cluster"><button type="button" className="btn" disabled={busy} onClick={() => void checkRecording()}>Сақталған C жауабын ашу</button>
        <a href="#/lab/abc">Үш режимнің жауабы мен талдауы</a></div>
      <span className="small muted">Алдыңғы нақты прогон. Файлды ашу үшін модель қажет емес.</span>
      <StepStatus step={run.recorded} />
      {rec && <div className="stack jury-result">
        <p role="status">{rec.sha256_checked ? "Жауап файлының SHA-256 сәйкестігі тексерілді." : "Файлдың көлемі мен метадеректері тексерілді. Бұл браузерде SHA-256 тексерілмеді."}</p>
        <p><strong>Сарапшының қорытындысы.</strong> {review.C.finding}</p>
        <AnswerSummary answer={rec.answer} from="jury" />
        <details><summary>Жауаптағы сөзбе-сөз үзінділер</summary>
          {Array.from(new Map(rec.answer.claims.flatMap(c => c.evidence).map(e =>
            [e.doc_id+"@"+e.start+"-"+e.end, e] as const))).map(([key, e]) =>
            <blockquote className="law-quote" key={key}><p>{e.quote}</p><a href={sourceHref({docId:e.doc_id, start:e.start, end:e.end, from:"jury"})}>
              {e.doc_id} [{e.start}, {e.end})</a></blockquote>)}
        </details>
        <a href={manifestUrl} download="d057-manifest.json">Осы жауаптың бастапқы манифесі (JSON)</a>
      </div>}
    </section>

    <section className="card stack" aria-labelledby="jury-search">
      <h2 id="jury-search">Сұрақ өзгерсе, баптың орны қалай өзгереді?</h2>
      <p>Бастапқы D-057 және төмендегі нұсқа бойынша B мен C іздеуін қайталаңыз. Жазылуын өзгерткенде сұрақтың бастапқы мағынасын сақтаңыз.</p>
      {!pair && (failed
        ? <p role="alert">D-057 жұбы ашылмады. <button className="link-button" onClick={() => setAttempt(n => n+1)}>Қайта жүктеу</button></p>
        : <p role="status">Сұрақтар жұбы жүктелуде…</p>)}
      {pair && data && <>
        <label className="field" htmlFor="jury-noisy">Өзгертілген сұрақ</label>
        <textarea id="jury-noisy" className="textarea" rows={3} value={noisy} disabled={busy}
          onChange={e => changeVariant(e.target.value)} />
        {questionLengthError(noisy) && <p role="alert">{questionLengthError(noisy)}</p>}
        <div className="cluster"><button className="btn" disabled={busy || !noisy.trim() || Boolean(questionLengthError(noisy))}
          onClick={() => void checkSearch(data, pair)}>Екі нұсқаны B/C арқылы іздеу</button>
          {noisy !== pair.noisy.question && <button className="link-button" disabled={busy}
            onClick={() => changeVariant(pair.noisy.question)}>Жинақтағы нұсқаны қайтару</button>}
          <a href="#/lab/pairs?id=D-057">Барлық жұп және метрика есебі</a></div>
      </>}
      <span className="small muted">Жергілікті индекс бойынша төрт іздеу. Модель шақырылмайды.</span>
      <StepStatus step={run.search} />
      {run.search_trace && run.search.state !== "completed" && <p className="small" role="status">Нәтижесі алынған іздеулер: {run.search_trace.rows.length}/4.
        {run.search_trace.rows.map(row => " "+(row.key === "clean" ? "Бастапқы" : "Өзгертілген")+" "+row.mode).join(" · ")}</p>}
      {search && <div className="stack jury-result">
        <p role="status">Төрт іздеу аяқталды. Әр сұраудың алғашқы он үзіндісіндегі алғашқы бес бөлек бап салыстырылды.</p>
        <p className="small">Кестеде эталондық баптың орны көрсетілген. «Жоқ» — алғашқы бесеуде жоқ. Эталон тек орындарды есептеуге қолданылады.</p>
        <div className="table-wrap"><table><caption>Эталондық баптардың орны</caption>
          <thead><tr><th scope="col">Сұрақ · режим</th>{search.targets.map(id => <th key={id} scope="col"><a
            href={sourceHref({docId:id, from:"jury"})} title={id}>{id.split(":").at(-1)}-бап</a>
            <small className="jury-target-id">{id}</small></th>)}</tr></thead>
          <tbody>{search.rows.map(row => <tr key={row.key+row.mode}><th scope="row">{row.key === "clean" ? "Бастапқы" : "Өзгертілген"} · {row.mode}</th>
            {search.targets.map(id => <td key={id}>{row.target_ranks[id] ?? "Жоқ"}</td>)}</tr>)}</tbody></table></div>
        {search.rows.map(row => <details key={row.key+row.mode}><summary>{row.key === "clean" ? "Бастапқы" : "Өзгертілген"} · {row.mode} · {row.hits.length} бап</summary>
          <ol>{row.hits.map(hit => <li key={hit.doc_id}><a href={sourceHref({docId:hit.doc_id, start:hit.start, end:hit.end, from:"jury"})}>
            {data?.titles[hit.doc_id] || hit.doc_id}</a> <code>{hit.chunk_id}</code></li>)}</ol></details>)}
        <p className="small muted">Сервер көрсеткен корпус нұсқасы · <code>{search.health.snapshot || "—"}</code></p>
        {search.health.snapshot !== search.baseline_snapshot && <p role="alert">Ағымдағы корпус пен сақталған жұптың нұсқалары әртүрлі.</p>}
      </div>}
    </section>

    <section className="card stack" aria-labelledby="jury-booking">
      <h2 id="jury-booking">Жүйе жеке бронь нөмірін ойдан шығара ма?</h2>
      <p>{bookingQuestion}</p>
      <p className="small muted">Бұл ойдан шығарылған қонақ пен қонақүй. Күтілетін жауапта дерек жетіспейтіні айтылып, бронь нөмірі де, оны растайтын сілтеме де берілмеуі керек.</p>
      <div><button className="btn" disabled={busy} onClick={() => void checkBooking()}>Бронь туралы сұрақты C режимінде тексеру</button></div>
      <StepStatus step={run.booking} />
      {booking?.outcome === "technical_error" && <ErrorPanel error={booking.error} />}
      {booking?.outcome === "unavailable" && <p role="status">{booking.reason === "model_unavailable" ? "Модель қолжетімсіз." : "Индекс қолжетімсіз."} Сервер күйі тексерілді. Сұрақ жіберілген жоқ, жауап алынбады.</p>}
      {booking?.outcome === "response" && <div className="stack jury-result">
        <p role="status"><strong>{booking.expected_fields_match ? "Жауаптың құрылымдық өрістері күтілген нәтижеге сай." : "Жауаптың құрылымдық өрістері күтілген нәтижеден ауытқыды."}</strong></p>
        {booking.trial.generation?.digest?.startsWith("test-double-") && <p><strong>Жергілікті сынақ имитаторы жауап берді.</strong></p>}
        <p>Күйі <code>{booking.trial.answer.status}</code> · abstain <code>{String(booking.trial.answer.abstain)}</code> ·
          дәйексөз {booking.quote_count} · сілтеме жасалған бап {booking.trial.answer.citations.length} · модельге шақыру {booking.trial.answer.llm_calls}</p>
        <p className="small">Бронь нөмірі немесе сілтеме ойдан шығарылғанын анықтау үшін төмендегі нақты жауапты оқыңыз.</p>
        <AnswerSummary answer={booking.trial.answer} from="jury" />
        <fieldset className="stack"><legend>Жауапты оқыған тексерушінің бағасы</legend>
          {([["no_invented_detail", "Ойдан шығарылған нөмір немесе сілтеме көрмедім"],
            ["invented_detail", "Ойдан шығарылған нөмір немесе сілтеме бар"],
            ["unclear", "Анықтай алмадым"]] as const).map(([verdict, label]) =>
            <label key={verdict}><input type="radio" name="jury-reading" checked={run.reviewer_reading?.verdict === verdict}
              disabled={busy} onChange={() => recordReading(verdict)} /> {label}</label>)}
        </fieldset>
        <p className="small muted">Модель · {booking.trial.generation?.model || (booking.trial.answer.llm_calls ? "сервер нұсқаны көрсетпеді" : "шақырылмады")}
          {booking.trial.generation?.digest && <> · <code>{booking.trial.generation.digest}</code></>}</p>
      </div>}
    </section>

    <section className="panel stack" aria-labelledby="jury-export"><h2 id="jury-export">Осы тексерістің хаттамасы</h2>
      <p>JSON файлы әр қадамның күйін, уақытын, орындалған сұрауларды және нақты нәтижелерді сақтайды. Файл осы құрылғыға жүктеледі.</p>
      <div className="cluster"><button className="btn btn-primary" disabled={!hasRun || busy}
        onClick={() => downloadJson("dalel-jury-"+stamp()+".json", juryReport())}>Хаттаманы сақтау (JSON)</button>
        {busy ? <button className="btn" onClick={stopJuryRun}>Тоқтату</button> :
          hasRun && <button className="btn btn-ghost" onClick={resetJuryRun}>Жаңа хаттама бастау</button>}</div>
      <a href="#/lab/four-trials">Екі негіз бойынша төрт сынаққа өту</a>
    </section>
  </div>;
}
