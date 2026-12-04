import { useEffect, useState } from "react";
import type { Answer, Mode } from "../api/types";
import { ErrorPanel } from "../components/Status";
import { Icon } from "../components/Icon";
import { sourceHref } from "../components/Source";
import { answerStatus, formatDateTime, seconds } from "../lib/labels";
import { href, rememberInCurrentEntry, type Route } from "../lib/router";
import { manifest, manifestUrl, modes, readRecording, responseFiles, review, reviewUrl, type Recording } from "../lib/recordedSeries";
import { useElapsed } from "../lib/useElapsed";
import { cancelRepeat, repeatMode, useSeriesRepeat } from "../state/seriesRepeat";
import "./modelComparison.css";

function timing(answer: Answer): string {
  return answer.latency_s.toLocaleString("kk-KZ", { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + " с";
}

function ArticleLink({ doc, start, end, children }: { doc: string; start?: number; end?: number; children: React.ReactNode }) {
  return <a href={sourceHref({ docId: doc, start, end, from: "lab" })}>{children}</a>;
}

function SourceDetails({ answer }: { answer: Answer }) {
  return <div className="series-sources">
    <div>
      <h4>Модельге берілген үзінділер · {answer.retrieved.length}</h4>
      {answer.retrieved.length ? <ul className="series-ids">
        {answer.retrieved.map(chunk => <li key={chunk}><ArticleLink doc={chunk.split("#")[0]!}><code>{chunk}</code></ArticleLink></li>)}
      </ul> : <p>{answer.mode === "A" ? "Іздеу қолданылмады." : "Модельге үзінді берілмеді."}</p>}
    </div>
    <div>
      <h4>Жауап сілтеген баптар · {answer.citations.length}</h4>
      {answer.citations.length ? <ul className="series-ids">
        {answer.citations.map(doc => <li key={doc}><ArticleLink doc={doc}><code>{doc}</code></ArticleLink></li>)}
      </ul> : <p>Жауапта сілтеме жоқ.</p>}
    </div>
  </div>;
}

function AnswerText({ answer }: { answer: Answer }) {
  return <>
    <h4 className="series-original-title">Модельдің жауап мәтіні</h4>
    <p className="series-answer">{answer.answer}</p>
    <p className="small muted">API мәртебесі · {answerStatus(answer.status).label} (<code>{answer.status}</code>)
      {" · "}{answer.abstain ? "Толық жауаптан бас тартты" : "Бас тартқан жоқ"}
    </p>
    {answer.claims.some(claim => claim.evidence.length > 0) && <details className="series-disclosure">
      <summary>Тұжырымдар мен дәйексөздерді тексеру</summary>
      {answer.claims.map((claim, i) => <div className="series-claim" key={i}>
        <h4>{claim.part}</h4><p>{claim.text}</p>
        {claim.evidence.map(ev => <div className="series-evidence" key={ev.chunk_id + ":" + ev.start}>
          <blockquote>{ev.quote}</blockquote>
          <ArticleLink doc={ev.doc_id} start={ev.start} end={ev.end}>{ev.doc_id.split(":").pop()}-баптағы дәйексөзді ашу</ArticleLink>
          <code>[{ev.start}, {ev.end})</code>
        </div>)}
      </div>)}
    </details>}
    <SourceDetails answer={answer} />
  </>;
}

function RunSettings({ recording }: { recording: Recording }) {
  const model = manifest.model;
  return <details className="series-disclosure series-method">
    <summary>Іске қосу шарттары және бастапқы файлдар</summary>
    <p>Үш жауап бір компьютерде бірінен кейін бірі жазылған. Модель, бастапқы сұрақ, индекс пен генерация параметрлері ортақ.</p>
    <dl className="meta">
      <dt>Жергілікті модель</dt><dd><code>{model.name}</code> · {model.parameters} · {model.quantization} · Ollama {model.ollama}</dd>
      <dt>Параметрлер</dt><dd><code>seed={model.seed}, temperature={model.temperature}, num_ctx={model.num_ctx}, num_predict={model.num_predict}, think={String(model.think)}</code></dd>
      <dt>Компьютер</dt><dd>{manifest.computer.cpu} · {manifest.computer.ram_gib} GiB · {manifest.computer.gpu} · {manifest.computer.os}</dd>
      <dt>Модель digest</dt><dd><code>{model.digest}</code></dd>
      <dt>Корпус нұсқасы</dt><dd><code>{manifest.partner_snapshot}</code></dd>
      <dt>Генератор / іздеу</dt><dd><code>{manifest.generator_sha}</code> / <code>{manifest.retrieval_sha}</code></dd>
    </dl>
    <h3>Түпнұсқалар</h3>
    <p className="small">{recording.hashesVerified ? "Үш жауап файлының SHA-256 хеші хаттамаға сәйкес." :
       "Файлдардың көлемі мен метадеректері тексерілді. Бұл браузерде SHA-256 тексерісі қолжетімсіз."}</p>
    <ul className="series-files">
      {modes.map(mode => <li key={mode}><a download={mode + ".json"} href={responseFiles[mode]}>{mode}.json</a>
        <span>{manifest.results[mode].bytes} байт</span><code>{manifest.results[mode].sha256}</code></li>)}
    </ul>
    <div className="cluster"><a href={manifestUrl} download="manifest.json">Серия хаттамасы (JSON)</a>
      <a href={reviewUrl} download="runtime.md">Эталонмен салыстыру есебі (Markdown, RU)</a></div>
  </details>;
}

function LiveResult({ mode, saved }: { mode: Mode; saved: Answer }) {
  const { pending, errors, results } = useSeriesRepeat();
  const elapsed = useElapsed(pending?.at, Boolean(pending));
  const current = results[mode], error = errors[mode];
  return <section className="series-live" aria-labelledby="series-live-heading">
    <h2 id="series-live-heading">Осы сұрақты қазір тексеру</h2>
    <p>Қазіргі жергілікті нұсқаға бастапқы сұрақты {mode} режимінде жіберіңіз. Бір есептеу бірнеше минутқа созылуы мүмкін.</p>
    <div className="cluster"><button className="btn btn-primary" disabled={Boolean(pending)} onClick={() => void repeatMode(mode)}>
      <Icon name="refresh"/>{mode} режимін қазір іске қосу
    </button>
    {pending && <button className="btn" onClick={cancelRepeat}>Күтуді тоқтату</button>}</div>
    {pending && <p role="status">{pending.mode} режимінде жаңа жауап есептелуде · {seconds(elapsed)}</p>}
    {error && <ErrorPanel error={error} />}
    {current && <article className="series-live-answer" aria-label="Жаңа есептеу нәтижесі">
      <h3>Жаңа жауап · {mode} режимі</h3>
      <p className="small muted">{formatDateTime(current.at)} · {timing(current.answer)} · модельге {current.answer.llm_calls} сұрау</p>
      <p className="small">{saved.answer === current.answer.answer ? "Жауап мәтіні жазбамен бірдей." : "Жауап мәтіні сақталған жазбадан өзгеше."}
        {" "}{saved.snapshot === current.answer.snapshot ? "Корпус нұсқасы бірдей." : "Корпус нұсқасы өзгерген."}</p>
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
  useEffect(() => setMode(initialMode), [initialMode]);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    readRecording(controller.signal).then(result => { if (!controller.signal.aborted) setRecording(result); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Файл ашылмады."); });
    return () => controller.abort();
  }, [attempt]);
  const answer = recording?.answers[mode];
  return <div className="page series-page">
    <a className="series-back" href={href("/lab")}><Icon name="back" size={15}/> Сарапшы зертханасы</a>
    <p className="eyebrow">Сақталған A/B/C тәжірибесі · {manifest.case_id} · {manifest.date_local}</p>
    <h1 tabIndex={-1} data-page-heading>Бір сұрақ, үш жауап</h1>
    <div className="series-question"><h2>Тұрғынның сұрағы</h2><p>{manifest.question}</p></div>
    {!recording && !error && <p role="status">Тәжірибе жазбалары тексерілуде…</p>}
    {error && <div role="alert"><p>Сақталған серияны ашу мүмкін болмады. {error}</p>
      <button className="btn" onClick={() => setAttempt(a => a + 1)}>Қайта ашу</button></div>}
    {recording && answer && <>
      <section aria-label="Үш режимді салыстыру">
        <div className="series-choices">
          {modes.map(m => <button key={m} type="button" aria-pressed={mode === m} aria-controls="series-detail"
            className="series-choice" onClick={() => { setMode(m); rememberInCurrentEntry(href("/lab/abc", { mode: m })); }}>
            <span className="series-mode">{m}</span><span className="series-choice-name">{review[m].name}</span>
            <span className="series-finding">{review[m].finding}</span>
            <span className="series-metric">{timing(recording.answers[m])} · {recording.answers[m].citations.length} бапқа сілтеме</span>
          </button>)}
        </div>
        <article id="series-detail" className="series-detail" aria-label={mode + " жазбасының деректері"}>
          <div className="series-detail-head"><h2>{mode} режимінің сақталған жауабы</h2>
            <span className="small muted">{timing(answer)} · модельге {answer.llm_calls} сұрау</span></div>
          <aside className="series-review"><h3>Эталонмен салыстыру</h3><p>{review[mode].detail}</p></aside>
          <AnswerText key={mode} answer={answer} />
        </article>
      </section>
      <RunSettings recording={recording}/>
      <LiveResult mode={mode} saved={answer} />
    </>}
  </div>;
}
