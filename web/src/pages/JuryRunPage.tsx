import { useEffect, useState } from "react";
import { AnswerSummary } from "../components/AnswerSummary";
import { ErrorPanel } from "../components/Status";
import { sourceHref } from "../components/Source";
import { downloadJson, stamp } from "../lib/download";
import { questionLengthError } from "../lib/question";
import { manifest, manifestUrl, review } from "../lib/recordedSeries";
import { href, rememberInCurrentEntry, type Route } from "../lib/router";
import { noiseNames, readPairs, type Dataset, type SearchRow } from "../lib/searchPairs";
import { bookingQuestion, changeAnswerSource, changeCase, changeVariant, checkAnswer, checkBooking, checkRecording,
  checkSearch, juryReport, juryRun, recordReading, resetJuryRun, stopJuryRun, variantOf, type QuestionSource } from "../state/juryRun";
import { useStore } from "../state/store";
import "./juryRun.css";

type Step = ReturnType<typeof juryRun.get>["search" | "recorded" | "answer" | "booking"];
const sourceName: Record<QuestionSource, string> = {clean: "бастапқы сұрақ", dev_noisy: "жинақтағы нұсқа", jury_input: "қазы жазған нұсқа"};
const rowName = (row: SearchRow) => row.key === "clean" ? "Бастапқы" : "Өзгертілген";
const time = (iso: string) => new Date(iso).toLocaleTimeString("kk-KZ", {hour: "2-digit", minute: "2-digit", second: "2-digit"});
function StepStatus({step}: {step: Step}) {
  if (step.state === "error") return <ErrorPanel error={step.error} />;
  if (step.state === "running") return <p role="status">Орындалуда…</p>;
  if (step.state === "cancelled") return <p role="status">Тоқтатылды. Бұл қадамның нәтижесі алынбады.</p>;
  return null;
}

export function JuryRunPage({ route }: { route: Route }) {
  const run = useStore(juryRun, s => s);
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
      <p>Жинақтағы {data ? data.pairs.length : ""} жұптың кез келгенін таңдаңыз. Бастапқы сұрақ пен төмендегі нұсқа бойынша B мен C іздеуін қайталаңыз.
        Жазылуын өзгерткенде сұрақтың бастапқы мағынасын сақтаңыз.</p>
      {!pair && (failed
        ? <p role="alert">Сұрақтар жұбы ашылмады. <button className="link-button" onClick={() => setAttempt(n => n+1)}>Қайта жүктеу</button></p>
        : missing ? <p role="alert">Жинақта {missing} нөмірлі жұп жоқ.</p>
        : <p role="status">Сұрақтар жұбы жүктелуде…</p>)}
      {data && <div className="jury-case">
        <label className="field" htmlFor="jury-case">Жұптың нөмірі</label>
        <select id="jury-case" value={pair?.id ?? ""} onChange={e => choose(e.target.value)}>
          {!pair && <option value="">—</option>}
          {data.pairs.map(p => <option key={p.id} value={p.id}>{p.id} · {noiseNames[p.noise]}</option>)}
        </select>
        {busyCase && <span className="small muted">Басқа жұпты таңдасаңыз, күтіліп тұрған сұрау тоқтатылады.</span>}
      </div>}
      {pair && data && <>
        <dl className="jury-pair" data-case={pair.id}>
          <dt>Бастапқы сұрақ</dt><dd lang="kk" data-question="clean">{pair.clean.question}</dd>
          <dt>Жинақтағы нұсқа · {noiseNames[pair.noise]}</dt><dd lang="kk" data-question="noisy">{pair.noisy.question}</dd>
          <dt>Эталондық бап</dt><dd>{pair.targets.map(id => <span key={id} className="jury-target"><a
            href={sourceHref({docId: id, from: "jury."+pair.id})}>{data.titles[id] || id}</a> <code>{id}</code></span>)}</dd>
        </dl>
        <label className="field" htmlFor="jury-noisy">Өзгертілген сұрақ</label>
        <textarea id="jury-noisy" className="textarea" rows={3} value={noisy} disabled={busy}
          onChange={e => changeVariant(e.target.value)} />
        {questionLengthError(noisy) && <p role="alert">{questionLengthError(noisy)}</p>}
        <p className="small muted">{noisy.trim() === pair.noisy.question ? "Жинақтағы нұсқа." : "Өз нұсқаңыз: сақталған нәтиже онымен салыстырылмайды."}</p>
        <div className="cluster"><button className="btn" disabled={busy || !noisy.trim() || Boolean(questionLengthError(noisy))}
          onClick={() => void checkSearch(data)}>Екі нұсқаны B/C арқылы іздеу</button>
          {noisy !== pair.noisy.question && <button className="link-button" disabled={busy}
            onClick={() => changeVariant(pair.noisy.question)}>Жинақтағы нұсқаны қайтару</button>}
          <a href={href("/lab/pairs", {id: pair.id})}>Барлық жұп және метрика есебі</a></div>
      </>}
      <span className="small muted">Жергілікті индекс бойынша төрт іздеу. Модель шақырылмайды.</span>
      <StepStatus step={run.search} />
      {run.search_trace && run.search.state !== "completed" && <p className="small" role="status">Нәтижесі алынған іздеулер: {run.search_trace.rows.length}/4.
        {run.search_trace.rows.map(row => " "+(row.key === "clean" ? "Бастапқы" : "Өзгертілген")+" "+row.mode).join(" · ")}</p>}
      {search && <div className="stack jury-result" data-result-case={search.case_id}>
        <p role="status">{search.case_id} · төрт іздеу аяқталды. Әр сұраудың алғашқы он үзіндісіндегі алғашқы бес бөлек бап салыстырылды.</p>
        <p className="small">Кестеде эталондық баптың қазіргі орны көрсетілген, жақшада — жинақта сақталған орны. «Жоқ» — алғашқы бесеуде жоқ.
          Өз нұсқаңыз үшін сақталған нәтиже жоқ. Эталон тек орындарды есептеуге қолданылады.</p>
        <div className="table-wrap"><table><caption>Эталондық баптардың орны</caption>
          <thead><tr><th scope="col">Сұрақ · режим</th>{search.targets.map(id => <th key={id} scope="col"><a
            href={sourceHref({docId:id, from:"jury."+search.case_id})} title={id}>{id.split(":").at(-1)}-бап</a>
            <small className="jury-target-id">{id}</small></th>)}</tr></thead>
          <tbody>{search.rows.map(row => <tr key={row.key+row.mode}><th scope="row">{rowName(row)} · {row.mode}</th>
            {search.targets.map(id => <td key={id}>{row.target_ranks[id] ?? "Жоқ"}{row.saved_target_ranks &&
              <small className="jury-saved"> ({row.saved_target_ranks[id] ?? "жоқ"})</small>}</td>)}</tr>)}</tbody></table></div>
        {search.rows.map(row => <details key={row.key+row.mode}><summary>{rowName(row)} · {row.mode} · {row.hits.length} бап</summary>
          <p className="small" lang="kk">«{row.question}»</p>
          <ol>{row.hits.map(hit => <li key={hit.doc_id}><a href={sourceHref({docId:hit.doc_id, start:hit.start, end:hit.end, from:"jury."+search.case_id})}>
            {data?.titles[hit.doc_id] || hit.doc_id}</a> <code>{hit.chunk_id}</code></li>)}</ol></details>)}
        <p className="small muted">Сервер көрсеткен корпус нұсқасы · <code>{search.health.snapshot || "—"}</code> · жинақтағы нұсқа · <code>{search.baseline_snapshot}</code>
          {run.search.state === "completed" && <> · {time(run.search.started_at)}–{time(run.search.finished_at)}</>}</p>
        {search.health.snapshot !== search.baseline_snapshot && <p role="alert">Ағымдағы корпус пен сақталған жұптың нұсқалары әртүрлі.</p>}
      </div>}
    </section>

    {pair && data && <section className="card stack" aria-labelledby="jury-answer">
      <h2 id="jury-answer">Таңдалған сұраққа C жауабы · {pair.id}</h2>
      <p>Модель тек төмендегі батырманы басқанда шақырылады. Бір рет басу — бір сұрау.</p>
      <fieldset className="stack" disabled={busy}><legend>Жауап қай сұраққа алынады</legend>
        <label><input type="radio" name="jury-answer-source" checked={run.answer_source === "clean"}
          onChange={() => changeAnswerSource("clean")} /> Бастапқы сұраққа</label>
        <label><input type="radio" name="jury-answer-source" checked={run.answer_source === "variant"}
          onChange={() => changeAnswerSource("variant")} /> Жоғарыдағы мәтінге (өзгертілген нұсқа)</label>
      </fieldset>
      <p className="small" lang="kk">«{asked}»</p>
      <div className="cluster"><button className="btn" disabled={busy || !asked.trim() || Boolean(questionLengthError(asked))}
        onClick={() => void checkAnswer(data)}>C жауабын модельден алу</button></div>
      <p className="small muted">{pair.id === manifest.case_id
        ? "Бұл жұптың сақталған C жауабы жоғарыдағы мұрағатта. Мұнда алынатын жауап — қазіргі сұрау, мұрағатқа жазылмайды."
        : "Бұл жұп үшін сақталған модель жауабы жоқ. Мұнда тек қазір алынған жауап көрсетіледі."}</p>
      <StepStatus step={run.answer} />
      {answer && <div className="stack jury-result" data-result-case={answer.case_id}>
        <p className="small"><strong>{answer.case_id}</strong> · {sourceName[answer.question_source]} · C режимі
          {run.answer.state === "completed" && <> · {time(run.answer.started_at)}–{time(run.answer.finished_at)}</>}</p>
        <p className="small" lang="kk">Жіберілген сұрақ: «{answer.question}»</p>
        {answer.outcome === "unavailable" && <p role="status">{answer.reason === "model_unavailable" ? "Модель қолжетімсіз." : "Индекс қолжетімсіз."} Сервер күйі тексерілді. Сұрақ жіберілген жоқ, жауап алынбады.</p>}
        {answer.outcome === "technical_error" && <ErrorPanel error={answer.error} />}
        {answer.outcome === "response" && <>
          {answer.generation?.digest?.startsWith("test-double-") && <p><strong>Жергілікті сынақ имитаторы жауап берді: бұл модельдің заң қорытындысы емес.</strong></p>}
          {!answer.question_echo_matches && <p role="alert">Сервер басқа сұраққа жауап қайтарды. Бұл жауапты бағаламаңыз.</p>}
          <AnswerSummary answer={answer.trial.answer} from={"jury."+answer.case_id} />
          <p className="small">Жұптың эталондық бабы жауаптағы дәйексөздерде: {answer.quoted_targets.length}/{answer.targets.length}.
            Сілтемені ашсаңыз, бапта дәл келтірілген аралық белгіленеді.</p>
          <p className="small muted">Модель · {answer.generation?.model || answer.model_reported_by_health || (answer.trial.answer.llm_calls ? "сервер нұсқаны көрсетпеді" : "шақырылмады")}
            {answer.generation?.digest && <> · <code>{answer.generation.digest}</code></>} · модельге шақыру {answer.trial.answer.llm_calls}
            {" "}· корпус <code>{answer.trial.answer.snapshot || "—"}</code> · сынақ <code>{answer.trial.trial_id}</code></p>
        </>}
      </div>}
    </section>}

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
