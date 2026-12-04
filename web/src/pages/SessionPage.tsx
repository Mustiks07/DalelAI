import { useId, useRef, useState } from "react";
import { clearSession, deleteCase, importReport, ReportFileError, useCases } from "../state/session";
import { resetLab, useLab } from "../state/lab";
import { answerStatus, formatDateTime, versionLabel } from "../lib/labels";
import { href, navigate } from "../lib/router";
import { Dialog } from "../components/Dialog";
import { Banner } from "../components/Status";

export function SessionPage() {
  const id = useId();
  const cases = useCases();
  const labUsed = useLab((s) => s.ranQuestion !== "" || s.trial.state !== "idle");
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ tone: "supported" | "error"; text: string } | null>(null);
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
    <div className="page page-narrow">
      <p className="eyebrow">Жеке деректер</p>
      <h1 tabIndex={-1} data-page-heading>
        Осы сессия
      </h1>
      <p className="lead">
        Сұрақтарыңыз бен жауаптар тек осы браузер қойындысында сақталады. Қойындыны жапқанда немесе сессияны тазалағанда
        олар өшеді.
      </p>

      {message && (
        <div style={{ marginBottom: "var(--space-4)" }}>
          <Banner tone={message.tone} title={message.tone === "error" ? "Файл ашылмады" : "Дайын"} role="alert">
            <p className="small">{message.text}</p>
          </Banner>
        </div>
      )}

      <section className="card stack" aria-labelledby={`${id}-list`}>
        <h2 id={`${id}-list`}>Сұрақтар ({cases.length})</h2>
        {cases.length === 0 ? (
          <p className="muted">Бұл сессияда әлі сұрақ жоқ.</p>
        ) : (
          <ul className="plain-list stack">
            {cases.map((c) => {
              const last = c.versions[c.versions.length - 1]!;
              const data = last.answer.data;
              return (
                <li key={c.id} className="result">
                  <p className="result-title">
                    <a href={href(`/case/${c.id}`)}>
                      {c.versions[0]!.question.slice(0, 140)}
                      {c.versions[0]!.question.length > 140 ? "…" : ""}
                    </a>
                  </p>
                  <p className="small muted" style={{ margin: "0 0 var(--space-2)" }}>
                    {formatDateTime(c.createdAt)} · нұсқа: {c.versions.length} · соңғысы: {versionLabel(last.index, last.basedOn)}
                    {data ? ` · ${answerStatus(data.status).label}` : last.answer.state === "pending" ? " · дайындалуда" : ""}
                    {c.imported ? ` · файлдан: ${c.imported.fileName}` : ""}
                  </p>
                  <button type="button" className="btn btn-small btn-danger" onClick={() => deleteCase(c.id)}>
                    Өшіру
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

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
