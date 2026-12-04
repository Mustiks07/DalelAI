import "./CaseSource.css";
import { Icon } from "../components/Icon";
import { toUtf16Range } from "../lib/codepoints";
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
  const textMatches = rows.filter(x => x.text === "match").length;
  const checkedRanges = rows.filter(x => x.article && x.article.doc_id === x.e.doc_id);
  const validRanges = checkedRanges.filter(x => toUtf16Range(x.article!.text, x.e)).length;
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
  return <div className="evidence-audit">
    <nav><a href={href(`/case/${c.id}`, { v: v.index })}>← Жауапқа оралу</a></nav>
    <h1 tabIndex={-1} data-page-heading>Дәйексөздерді тексеру</h1>
    <p className="audit-question">{v.question}</p>
    <section className="audit-summary" aria-label="Тексеру қорытындысы">
      <div><span>Дәйексөздер</span><strong>{audit ? rows.length : "…"}</strong><small>Дәйексөзсіз тұжырымдар · {audit ? missing : "…"}</small></div>
      <div><span>Түпнұсқамен сәйкестік</span><strong>{audit ? textMatches + " / " + rows.length : "…"}</strong><small>Сөзбе-сөз дәл келді</small></div>
      <div><span>Баптағы аралық</span><strong>{audit ? validRanges + " / " + rows.length : "…"}</strong><small>Тексерілген бап · {audit ? checkedRanges.length : "…"}</small></div>
      <div><label htmlFor="audit-event">Оқиға күні (міндетті емес)</label>
        <input type="date" id="audit-event" value={day} onChange={e => setDay(e.target.value)} /><small>Актінің мерзімімен салыстыру</small></div>
    </section>
    <p role="status" className="small">{audit ? `Түпнұсқамен дәл сәйкес келген дәйексөздер: ${textMatches} / ${rows.length}. Дәйексөзсіз тұжырымдар: ${missing}.` : "Дәйексөздер тексерілуде…"}</p>
    <div className="audit-controls cluster"><button className="btn" onClick={save} disabled={!audit}><Icon name="download" size={16} /> Тексеру нәтижесін сақтау (JSON)</button>
      <button className="btn" onClick={() => setRetry(x => x + 1)}><Icon name="refresh" size={16} /> Қайта тексеру</button>
      <span className="small muted">Корпус нұсқасы · <strong>{statusLabel[snapshotCheck]}</strong></span></div>
    <p className="small muted">Күн тек актінің корпустағы мерзімімен салыстырылады. Дәйексөздің сөзбе-сөз сәйкестігі заңның нақты жағдайға қолданылуын растамайды.</p>
    {audit?.map(({ claim, rows: checks }, index) => <section className="audit-claim" key={index}>
      <p className="audit-kicker">{index + 1}-бөлік · {claimStatus(claim.status).label}</p>
      <h2>{claim.part || claim.text}</h2>
      {claim.text && claim.text !== claim.part && <p>{claim.text}</p>}
      {!checks.length && <p>Бұл тұжырымға дәйексөз тіркелмеген.</p>}
      {checks.map(({ e, text, cited, passage, metadata, article }, i) => <div className="audit-row" key={i}>
        <div><blockquote className="audit-quote">{text === "match" ? <mark>{e.quote}</mark> : e.quote}</blockquote>
        <a href={sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from: `audit.${c.id}.${v.index}` })}>
          {article?.title || e.doc_id} · {e.start}–{e.end}</a>
        {article && <div className="audit-source-tags"><SourceTags meta={article} /></div>}</div>
        <div><ul className="audit-checks"><AuditCheck name="Баптың түпнұсқасы" check={text} />
          <AuditCheck name="Жауаптың дереккөздер тізімі" check={cited ? "match" : "mismatch"} />
          <AuditCheck name="Іздеуден сақталған үзінді" check={passage} />
          {c.imported && <AuditCheck name="Файлдағы акт мәртебесі мен мерзімі" check={metadata} />}</ul>
        {article && day && <p className="small">{eventWindow(day, article)}</p>}</div>
      </div>)}
    </section>)}
  </div>;
}

function AuditCheck({ name, check }: { name: string; check: Check }) {
  return <li className={"audit-" + check}><Icon name={check === "match" ? "supported" : check === "mismatch" ? "error" : "unverified"} size={16} />
    <span>{name} · <strong>{statusLabel[check]}</strong></span></li>;
}
