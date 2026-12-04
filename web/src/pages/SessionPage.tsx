import { useId, useRef, useState } from "react";
import { clearSession, deleteCase, importReport, ReportFileError, useCases } from "../state/session";
import { resetLab, useLab } from "../state/lab";
import { answerStatus, formatDateTime, versionLabel } from "../lib/labels";
import { href, navigate, useRoute } from "../lib/router";
import { Dialog } from "../components/Dialog";
import { Banner } from "../components/Status";
import { LetterEditor } from "./LetterPage";
import "./secondaryPages.css";

export function SessionPage() {
  const id = useId();
  const cases = useCases();
  const labUsed = useLab((s) => s.ranQuestion !== "" || s.trial.state !== "idle");
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ tone: "supported" | "error"; text: string } | null>(null);
  const selectedId = useRoute().path[1];
  const current = selectedId ? cases.find(item => item.id === selectedId) : cases[0];
  const version = current?.versions.at(-1);
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { id: caseId, version } = importReport(file.name, await file.text());
      navigate(href(`/case/${caseId}`, { v: version }));
    } catch (e) {
      setMessage({
        tone: "error",
        text:
          e instanceof ReportFileError && e.message === "json"
            ? "Файлды оқу мүмкін болмады: бұл JSON файлы емес."
            : "Бұл файл Дәлел анықтамасы емес немесе бүлінген.",
      });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="secondary-page session-work">
      <header className="secondary-head"><h1 tabIndex={-1} data-page-heading>Сессия</h1>
        <p>Сақталған анықтамалар мен өтініш жобалары. Барлығы осы браузер қойындысында сақталады.</p></header>
      {message && (
        <div style={{ marginBottom: "var(--space-4)" }}>
          <Banner tone={message.tone} title={message.tone === "error" ? "Файл ашылмады" : "Дайын"} role="alert">
            <p className="small">{message.text}</p>
          </Banner>
        </div>
      )}

      <div className="session-split"><section className="session-index" aria-labelledby={`${id}-list`}>
        <h2 id={`${id}-list`} className={cases.length ? "visually-hidden" : "sec-subhead"}>Сұрақтар ({cases.length})</h2>
        {cases.length === 0 ? <div className="sec-empty"><p>Бұл сессияда әлі сұрақ жоқ.</p><a className="btn" href={href("/")}>Сұрақ қою</a></div> :
          <ul>{cases.map(c=>{
            const last=c.versions.at(-1)!;
            return <li key={c.id}><button type="button" className="session-item" aria-pressed={current?.id===c.id} onClick={()=>navigate(href(`/session/${c.id}`))}>
              <strong>{c.versions[0]!.question}</strong><small>{formatDateTime(c.createdAt)}</small>
              <span>{last.answer.data ? answerStatus(last.answer.data.status).label : last.answer.state==="pending" ? "Дайындалуда" : "Сақталған сұрақ"} · {versionLabel(last.index,last.basedOn)}</span>
              {c.imported && <span>{c.imported.fileName}</span>}
            </button></li>;
          })}</ul>}
      </section>
      {selectedId && !current && <div className="sec-empty" role="status">Бұл іс осы қойындыда сақталмаған. <a href={href("/session")}>Сессияға оралу</a></div>}
      {current && version && <section className="session-document" aria-label="Таңдалған анықтама">

        {version.answer.state==="done" && version.answer.data ?
          <LetterEditor embedded caseId={current.id} versionIndex={version.index} onDelete={()=>{deleteCase(current.id);navigate(href("/session"),{replace:true});}} key={current.id+"."+version.index} answer={version.answer.data} original={version.question} caseUrl={href(`/case/${current.id}`,{v:version.index})}/> :
          <div className="sec-empty"><p>Өтініш әзірлеу үшін дайын жауап қажет.</p><button type="button" className="btn" onClick={()=>{deleteCase(current.id);navigate(href("/session"),{replace:true});}}>Өшіру</button><a className="btn" href={href(`/case/${current.id}`)}>Анықтаманы ашу</a></div>}
      </section>}</div>
      <div className="session-settings">
      <section className="card stack" style={{ marginTop: "var(--space-5)" }} aria-labelledby={`${id}-open`}>
        <h2 id={`${id}-open`}>Сақталған анықтаманы ашу</h2>
        <p className="small">
          Бұрын «Файлға сақтау» арқылы жүктелген анықтаманы таңдаңыз. Ол серверге жіберілмейді: тұжырымдар мен дәйексөздер
          файлдағы күйінде көрсетіледі.
        </p>
        <div>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
            Анықтама файлын таңдау
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            tabIndex={-1}
            aria-hidden="true"
            data-testid="report-file"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </div>
      </section>

      <section className="card stack" style={{ marginTop: "var(--space-5)" }} aria-labelledby={`${id}-where`}>
        <h2 id={`${id}-where`}>Деректер қайда</h2>
        <ul className="small">
          <li>Сұрақ мәтіні тек осы компьютердегі жергілікті Дәлел серверіне жіберіледі.</li>
          <li>Сұрақтар, жауаптар және зертхана нәтижелері браузердің sessionStorage қоймасында осы қойынды үшін ғана тұрады.</li>
          <li>Анықтама файлы мен қате туралы хабарлама тек сіз батырманы басқанда жүктеледі.</li>
          <li>Тақырып (жарық, қараңғы) таңдауы ғана localStorage-та сақталады, онда жеке дерек жоқ.</li>
        </ul>
        <div>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => setConfirm(true)}
            disabled={cases.length === 0 && !labUsed}
          >
            Сессияны тазалау
          </button>
        </div>
      </section>

      </div>
      <Dialog open={confirm} onClose={() => setConfirm(false)} labelledBy={`${id}-confirm`}>
        <h2 id={`${id}-confirm`}>Сессия тазалансын ба?</h2>
        <p>
          Осы қойындыдағы барлық сұрақ, жауап, нұсқа және зертхана нәтижесі өшіріледі. Жүктеп алынған файлдарға бұл әсер
          етпейді. Әрекетті қайтару мүмкін емес.
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => setConfirm(false)} autoFocus>
            Жоқ, қалдыру
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              clearSession();
              if (selectedId) navigate(href("/session"),{replace:true});
              resetLab();
              setConfirm(false);
              setMessage({ tone: "supported", text: "Сессия тазаланды: бұл қойындыда сақталған сұрақтар мен жауаптар өшірілді." });
            }}
          >
            Иә, тазалау
          </button>
        </div>
      </Dialog>
    </div>
  );
}
