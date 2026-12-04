import { useEffect, useRef, useState } from "react";
import type { Answer } from "../api/types";
import { Icon } from "../components/Icon";
import { downloadBlob, stamp } from "../lib/download";
import { blankLetter, checkLetterSources, letterParagraphs, type LetterFields } from "../lib/residentLetter";
import { href, type Route } from "../lib/router";
import { loadArticle } from "../state/articles";
import { useCase } from "../state/session";
import { NotFound } from "./NotFound";
import "../styles/letter.css";

export function LetterPage({ route }: { route: Route }) {
  const c = useCase(route.path[1]);
  const param = route.params.get("v");
  const v = param === null ? c?.versions.at(-1) : c?.versions.find((item) => item.index === Number(param));
  if (!c || !v || v.answer.state !== "done" || !v.answer.data)
    return <NotFound what="Өтініш жобасын әзірлеу үшін алдымен жауапты ашыңыз." />;
  return <LetterEditor key={c.id + "." + v.index} answer={v.answer.data} original={v.question}
    caseUrl={href(`/case/${c.id}`, { v: v.index })} />;
}

type Checks = Awaited<ReturnType<typeof checkLetterSources>>;

// Navigating back to the answer keeps edits in this tab's memory only.
// Clearing the session (or reloading the tab) releases the associated draft.
const drafts = new WeakMap<Answer, { fields: LetterFields; selected: Set<string> }>();

function LetterEditor({ answer, original, caseUrl }: { answer: Answer; original: string; caseUrl: string }) {
  const [fields, setFields] = useState<LetterFields>(() => drafts.get(answer)?.fields ?? blankLetter);
  const [checks, setChecks] = useState<Checks | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => drafts.get(answer)?.selected ?? new Set());
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const question = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { drafts.set(answer, { fields, selected }); }, [answer, fields, selected]);
  useEffect(() => {
    let alive = true;
    checkLetterSources(answer, loadArticle).then((result) => { if (alive) setChecks(result); });
    return () => { alive = false; };
  }, [answer, attempt]);

  const update = (field: keyof LetterFields, value: string) => {
    setFields((old) => ({ ...old, [field]: value }));
    setError(""); setNotice("");
  };
  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
    setNotice("");
  };

  const sources = (checks ?? []).flatMap((row) => "source" in row && selected.has(row.key) ? [row.source] : []);
  const paragraphs = letterParagraphs(fields, sources);
  const unresolvedParts = [...new Set(answer.claims.filter((c) => c.status !== "supported" || !c.evidence.length)
    .map((c) => c.part.trim()).filter((part) => part && original.includes(part)))];
  const save = async () => {
    setNotice("");
    if (!fields.question.trim()) {
      setError("Негізгі сұрағыңызды жазыңыз немесе бастапқы сұрағыңызды қолданыңыз.");
      question.current?.focus();
      return;
    }
    setError(""); setSaving(true);
    try {
      const { makeLetterDocx } = await import("../lib/letterDocx");
      const blob = await makeLetterDocx(paragraphs);
      downloadBlob(`dalel-otinish-${stamp()}.docx`, blob);
      setNotice("Word файлы дайын. Құжатты ашып, мәтінін өңдей аласыз.");
    } catch (cause) {
      setError(cause instanceof Error && cause.message === "invalid_document_character"
        ? "Мәтінде Word қолдамайтын басқару таңбасы бар. Көшірілген мәтінді түзетіп, қайта сақтаңыз."
        : "Word файлын жасау мүмкін болмады. Мәтініңіз осы бетте сақталды. Қайта көріңіз.");
    } finally { setSaving(false); }
  };

  return <div className="page letter-page" lang="kk">
    <a href={caseUrl} className="letter-back"><Icon name="back" size={16} /> Жауапқа оралу</a>
    <h1 tabIndex={-1} data-page-heading>Өтініш жобасы</h1>
    <p className="lead">Түсіндірме сұрауға арналған хатты өз сөзіңізбен жазыңыз. Оны Word құжаты ретінде осы құрылғыға сақтай аласыз.</p>
    <div className="letter-grid">
      <div className="stack">
        <section className="card stack" aria-labelledby="letter-fields">
          <h2 id="letter-fields">Хат мәтіні</h2>
          <div className="field"><label htmlFor="letter-to">Кімге</label>
            <input className="input" id="letter-to" value={fields.recipient}
              placeholder="Мекеме немесе жауапты адам" onChange={(e) => update("recipient", e.target.value)} /></div>
          <div className="field"><label htmlFor="letter-from">Кімнен <span className="small muted">(міндетті емес)</span></label>
            <input className="input" id="letter-from" value={fields.sender} onChange={(e) => update("sender", e.target.value)} /></div>
          <div className="field"><label htmlFor="letter-facts">Жағдайым</label>
            <textarea className="textarea" id="letter-facts" rows={3} value={fields.circumstances}
              placeholder="Хатқа енгізгіңіз келетін мән-жайды ғана жазыңыз." onChange={(e) => update("circumstances", e.target.value)} /></div>
          <div className="field"><label htmlFor="letter-question">Негізгі сұрағым</label>
            <textarea ref={question} className="textarea" id="letter-question" required rows={3} value={fields.question}
              onChange={(e) => update("question", e.target.value)} />
            {!fields.question.trim() && <button className="btn btn-small" type="button" onClick={() => {
              update("question", original); question.current?.focus();
            }}>Бастапқы сұрағымды қолдану</button>}</div>
          <div className="field"><label htmlFor="letter-open">Ашық қалған сұрағым <span className="small muted">(міндетті емес)</span></label>
            <textarea className="textarea" id="letter-open" rows={2} value={fields.unresolved}
              placeholder="Қай тұсты қосымша нақтылағыңыз келеді?" onChange={(e) => update("unresolved", e.target.value)} />
            {!fields.unresolved.trim() && unresolvedParts.map((part) => (
              <button key={part} className="btn btn-small" type="button" onClick={() => update("unresolved", part)}>
                Қосу: {part}
              </button>
            ))}</div>
        </section>
        <section className="card stack" aria-labelledby="letter-sources">
          <h2 id="letter-sources">Хатқа қосылатын дәйексөздер</h2>
          {checks === null && <p role="status">Баптардың толық мәтінімен салыстырылып жатыр…</p>}
          {checks?.length === 0 && <p>Жауапта дәйексөз жоқ. Өтінішті дәйексөзсіз сақтай аласыз.</p>}
          {checks && checks.length > 0 && <p className="small muted">Хатқа қажетті үзіндіні белгілеңіз. Таңдауды алып тастасаңыз, үзінді де хаттан алынады.</p>}
          {checks?.map((row) => "source" in row ? <label key={row.key} className="letter-citation">
            <input type="checkbox" checked={selected.has(row.key)} onChange={() => toggle(row.key)} />
            <span><strong>{row.source.reference}</strong><span className="quote">{row.source.quote}</span></span>
          </label> : <p key={row.key} className="small" role="note"><strong>{row.docId}</strong> — {row.reason} Үзінді хатқа қосылмайды.</p>)}
          {checks?.some((row) => "reason" in row) && <button className="btn btn-small" type="button" onClick={() => {
            setChecks(null); setNotice(""); setAttempt((n) => n + 1);
          }}>Дереккөздерді қайта тексеру</button>}
        </section>
      </div>
      <div className="stack letter-output">
        <h2 id="letter-preview">Хатты алдын ала қарау</h2>
        <article className="letter-paper" aria-labelledby="letter-preview">
          {paragraphs.map((p, i) => <p key={i} className={`letter-${p.role}`}>{p.text}</p>)}
        </article>
        <div className="stack">
          <button type="button" className="btn btn-primary" disabled={saving || (selected.size > 0 && checks === null)} onClick={() => void save()}>
            <Icon name="download" />{saving ? "Файл дайындалып жатыр…" : "Word файлын сақтау (.docx)"}
          </button>
          <p className="small muted">Хат автоматты түрде жіберілмейді. Бетті жаңартпас немесе жаппас бұрын қажет жобаны сақтап алыңыз.</p>
          {notice && <p role="status" className="small">{notice}</p>}
          {error && <p role="alert" className="small">{error}</p>}
        </div>
      </div>
    </div>
  </div>;
}
