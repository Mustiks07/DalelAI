import { useEffect, useState } from "react";
import { SourceTags, sourceHref } from "../components/Source";
import { auditEvidence, eventWindow, type Check } from "../lib/evidenceAudit";
import { claimStatus } from "../lib/labels";
import { downloadJson, stamp } from "../lib/download";
import { href, type Route } from "../lib/router";
import { loadArticle } from "../state/articles";
import { useHealth } from "../state/health";
import { useCase, type CaseRecord, type CaseVersion } from "../state/session";
import { NotFound } from "./NotFound";

const statusLabel: Record<Check, string> = { match: "Сәйкес", mismatch: "Сәйкес емес", unknown: "Дерек жоқ" };
type Audit = Awaited<ReturnType<typeof auditEvidence>>;

export function AuditPage({ route }: { route: Route }) {
  const c = useCase(route.path[1]);
  const selected = route.params.get("v");
  const v = selected === null ? c?.versions.at(-1) : c?.versions.find(x => x.index === Number(selected));
  if (!c || !v?.answer.data) return <NotFound what="Тексеру үшін сақталған жауапты ашыңыз." />;
  return <AuditView key={c.id + "." + v.index} c={c} v={v} />;
}

function AuditView({ c, v }: { c: CaseRecord; v: CaseVersion }) {
  const [audit, setAudit] = useState<Audit | null>(null);
  const [day, setDay] = useState("");
  const [retry, setRetry] = useState(0);
  const health = useHealth();
  const snapshot = health.state === "ready" || health.state === "degraded" ? health.snapshot : "";
  const answer = v.answer.data!;
  const snapshotCheck: Check = !snapshot || !answer.snapshot ? "unknown" : snapshot === answer.snapshot ? "match" : "mismatch";
  useEffect(() => {
    let live = true;
    setAudit(null);
    auditEvidence(answer, v.search.state === "done" ? v.search.items : null, c.articles ?? {}, loadArticle)
      .then(result => { if (live) setAudit(result); });
    return () => { live = false; };
  }, [answer, v.search, c.articles, retry, snapshot]);
  const rows = audit?.flatMap(x => x.rows) ?? [];
  const missing = audit?.filter(x => !x.rows.length).length ?? 0;
  function save() {
    if (!audit) return;
    downloadJson("dalel-evidence-" + stamp() + ".json", {
      format: "dalel-evidence-check/1", checked_at: new Date().toISOString(), answer_snapshot: answer.snapshot,
      corpus_snapshot: snapshot || null, snapshot_check: snapshotCheck, event_date: day || null,
      claims: audit.map(({ claim, rows: checks }, index) => ({ index: index + 1, status: claim.status,
        evidence: checks.map(({ e, text, cited, passage, metadata, article }) => ({
          ...e, original_text: text, listed_in_answer: cited, saved_passage: passage, archived_metadata: metadata,
          valid_from: article?.valid_from ?? null, valid_until: article?.valid_until ?? null,
          event_window: article && day ? eventWindow(day, article) : null,
        })),
      })),
    });
  }
  return <div className="page stack">
    <a href={href(`/case/${c.id}`, { v: v.index })}>← Жауапқа оралу</a>
    <h1 tabIndex={-1} data-page-heading>Дәйексөздерді тексеру</h1>
    <p className="lead">{v.question}</p>
    <section className="panel stack" aria-label="Тексеру қорытындысы">
      <p role="status">{audit ? `Түпнұсқамен дәл сәйкес келген дәйексөздер: ${rows.filter(x => x.text === "match").length} / ${rows.length}. Дәйексөзсіз тұжырымдар: ${missing}.` : "Дәйексөздер тексерілуде…"}</p>
      <p>Корпус нұсқасы · <strong>{statusLabel[snapshotCheck]}</strong></p>
      <label>Оқиға күні (міндетті емес) <input type="date" value={day} onChange={e => setDay(e.target.value)} /></label>
      <p className="small muted">Күн тек актінің корпустағы мерзімімен салыстырылады. Дәйексөздің сөзбе-сөз сәйкестігі заңның нақты жағдайға қолданылуын растамайды.</p>
      <div className="cluster"><button className="btn" onClick={save} disabled={!audit}>Тексеру нәтижесін сақтау (JSON)</button>
      <button className="btn" onClick={() => setRetry(x => x + 1)}>Қайта тексеру</button></div>
    </section>
    {audit?.map(({ claim, rows: checks }, index) => <section className="panel stack" key={index}>
      <h2>{index + 1}. {claim.part || claim.text}</h2>
      <p>{claimStatus(claim.status).label}{claim.text && claim.text !== claim.part ? " · " + claim.text : ""}</p>
      {!checks.length && <p>Бұл тұжырымға дәйексөз тіркелмеген.</p>}
      {checks.map(({ e, text, cited, passage, metadata, article }, i) => <div className="stack" key={i}>
        <blockquote style={{ overflowWrap: "anywhere" }}>{e.quote}</blockquote>
        <a href={sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from: `audit.${c.id}.${v.index}` })}>
          {article?.title || e.doc_id} · {e.start}–{e.end}</a>
        <ul><li>Баптың түпнұсқасы · <strong>{statusLabel[text]}</strong></li>
          <li>Жауаптың дереккөздер тізімі · {statusLabel[cited ? "match" : "mismatch"]}</li>
          <li>Іздеуден сақталған үзінді · {statusLabel[passage]}</li>
          {c.imported && <li>Файлдағы акт мәртебесі мен мерзімі · {statusLabel[metadata]}</li>}</ul>
        {article && <><SourceTags meta={article} />{day && <p>{eventWindow(day, article)}</p>}</>}
      </div>)}
    </section>)}
  </div>;
}
