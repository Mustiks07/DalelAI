import { useId, useRef, useState } from "react";
import { clearSession, deleteCase, importReport, ReportFileError, useCases } from "../state/session";
import { resetLab, useLab } from "../state/lab";
import { answerStatus, formatDateTime, versionLabel } from "../lib/labels";
import { href, navigate, useRoute } from "../lib/router";
import { Dialog } from "../components/Dialog";
import { Banner } from "../components/Status";
import { LetterEditor } from "./LetterPage";
import "./secondaryPages.css";
import { t, type Key } from "../i18n";

export function SessionPage() {
  const id = useId();
  const cases = useCases();
  const labUsed = useLab((s) => s.ranQuestion !== "" || s.trial.state !== "idle");
  const [confirm, setConfirm] = useState(false);
  // Stored as a key so a language switch re-labels the message.
  const [message, setMessage] = useState<{ tone: "supported" | "error"; text: Key } | null>(null);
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
            ? "session.notJson"
            : "session.notReport",
      });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="secondary-page session-work">
      <header className="secondary-head"><h1 tabIndex={-1} data-page-heading>{t("title.session")}</h1>
        <p>{t("session.lead")}</p></header>
      {message && (
        <div style={{ marginBottom: "var(--space-4)" }}>
          <Banner tone={message.tone} title={message.tone === "error" ? t("session.openFailed") : t("session.done")} role="alert">
            <p className="small">{t(message.text)}</p>
          </Banner>
        </div>
      )}

      <div className="session-split"><section className="session-index" aria-labelledby={`${id}-list`}>
        <h2 id={`${id}-list`} className={cases.length ? "visually-hidden" : "sec-subhead"}>{t("session.questions", { n: cases.length })}</h2>
        {cases.length === 0 ? <div className="sec-empty"><p>{t("session.empty")}</p><a className="btn" href={href("/")}>{t("title.ask")}</a></div> :
          <ul>{cases.map(c=>{
            const last=c.versions.at(-1)!;
            return <li key={c.id}><button type="button" className="session-item" aria-pressed={current?.id===c.id} onClick={()=>navigate(href(`/session/${c.id}`))}>
              <strong translate="no">{c.versions[0]!.question}</strong><small>{formatDateTime(c.createdAt)}</small>
              <span>{last.answer.data ? answerStatus(last.answer.data.status).label : last.answer.state==="pending" ? t("session.pending") : t("session.savedQuestion")} · {versionLabel(last.index,last.basedOn)}</span>
              {c.imported && <span translate="no">{c.imported.fileName}</span>}
            </button></li>;
          })}</ul>}
      </section>
      {selectedId && !current && <div className="sec-empty" role="status">{t("session.notInTab")} <a href={href("/session")}>{t("session.back")}</a></div>}
      {current && version && <section className="session-document" aria-label={t("session.selected")}>

        {version.answer.state==="done" && version.answer.data ?
          <LetterEditor embedded caseId={current.id} versionIndex={version.index} onDelete={()=>{deleteCase(current.id);navigate(href("/session"),{replace:true});}} key={current.id+"."+version.index} answer={version.answer.data} original={version.question} caseUrl={href(`/case/${current.id}`,{v:version.index})}/> :
          <div className="sec-empty"><p>{t("session.needAnswer")}</p><button type="button" className="btn" onClick={()=>{deleteCase(current.id);navigate(href("/session"),{replace:true});}}>{t("session.delete")}</button><a className="btn" href={href(`/case/${current.id}`)}>{t("session.openReport")}</a></div>}
      </section>}</div>
      <div className="session-settings">
      <section className="card stack" style={{ marginTop: "var(--space-5)" }} aria-labelledby={`${id}-open`}>
        <h2 id={`${id}-open`}>{t("session.openSaved")}</h2>
        <p className="small">
          {t("session.openSavedLead")}
        </p>
        <div>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
            {t("session.chooseFile")}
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
        <h2 id={`${id}-where`}>{t("session.where")}</h2>
        <ul className="small">
          <li>{t("session.where.server")}</li>
          <li>{t("session.where.tab")}</li>
          <li>{t("session.where.files")}</li>
          <li>{t("session.where.prefs")}</li>
        </ul>
        <div>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => setConfirm(true)}
            disabled={cases.length === 0 && !labUsed}
          >
            {t("session.clear")}
          </button>
        </div>
      </section>

      </div>
      <Dialog open={confirm} onClose={() => setConfirm(false)} labelledBy={`${id}-confirm`}>
        <h2 id={`${id}-confirm`}>{t("session.confirm")}</h2>
        <p>
          {t("session.confirmBody")}
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => setConfirm(false)} autoFocus>
            {t("session.keep")}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              clearSession();
              if (selectedId) navigate(href("/session"),{replace:true});
              resetLab();
              setConfirm(false);
              setMessage({ tone: "supported", text: "session.cleared" });
            }}
          >
            {t("session.confirmClear")}
          </button>
        </div>
      </Dialog>
    </div>
  );
}
