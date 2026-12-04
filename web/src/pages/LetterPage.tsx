import { useEffect, useRef, useState } from "react";
import type { Answer } from "../api/types";
import { Icon } from "../components/Icon";
import { downloadBlob, stamp } from "../lib/download";
import { blankLetter, checkLetterSources, hasHolidayChoice, holidayRequests, letterParagraphs, payState, type HolidayChoice, type LetterCalculationDraft, type LetterFields } from "../lib/residentLetter";
import { calculate } from "../lib/holidayPay";
import { blankCalculation, HolidayPay } from "../components/HolidayPay";
import "../components/HolidayPay.css";
import { href, type Route } from "../lib/router";
import { loadArticle } from "../state/articles";
import { saveLetterDraft, session, useCase } from "../state/session";
import { NotFound } from "./NotFound";
import "../styles/letter.css";
import "./secondaryPages.css";

export function LetterPage({ route }: { route: Route }) {
  const c = useCase(route.path[1]);
  const param = route.params.get("v");
  const v = param === null ? c?.versions.at(-1) : c?.versions.find((item) => item.index === Number(param));
  if (!c || !v || v.answer.state !== "done" || !v.answer.data)
    return <NotFound what="Өтініш жобасын әзірлеу үшін алдымен жауапты ашыңыз." />;
  return <LetterEditor key={c.id + "." + v.index} caseId={c.id} versionIndex={v.index} answer={v.answer.data} original={v.question}
    caseUrl={href(`/case/${c.id}`, { v: v.index })} />;
}

type Checks = Awaited<ReturnType<typeof checkLetterSources>>;

export function LetterEditor({caseId, versionIndex, answer, original, caseUrl, embedded = false, onDelete}: {
  onDelete?: () => void; caseId: string; versionIndex: number; answer: Answer; original: string; caseUrl: string; embedded?: boolean;
}) {
  const draft = useCase(caseId)?.letterDrafts?.[versionIndex];
  const fields = draft?.fields ?? blankLetter;
  const selected = new Set(draft?.selected ?? []);
  const [checks, setChecks] = useState<Checks | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [proposed, setProposed] = useState<HolidayChoice | null>(null);
  const question = useRef<HTMLTextAreaElement>(null);
  // Flush the store's pending write when a reload follows the last keystroke immediately.
  useEffect(() => {
    const flush = () => { if (session.get().cases.length) session.persistNow(); };
    window.addEventListener("pagehide", flush);
    return () => { window.removeEventListener("pagehide", flush); flush(); };
  }, []);
  useEffect(() => {
    let alive = true;
    checkLetterSources(answer, loadArticle).then((result) => { if (alive) setChecks(result); });
    return () => { alive = false; };
  }, [answer, attempt]);

  const applyChoice = (choice: HolidayChoice) => {
    saveLetterDraft(caseId, versionIndex, { ...fields, holidayChoice: choice, question: holidayRequests[choice].text }, [...selected]);
    setProposed(null); setNotice(""); setError("");
  };
  const choose = (choice: HolidayChoice) => {
    const ownsText = fields.holidayChoice && fields.question === holidayRequests[fields.holidayChoice]?.text;
    if (fields.question.trim() && !ownsText) setProposed(choice);
    else applyChoice(choice);
  };
  const updateCalculation = (next: LetterCalculationDraft) => {
    saveLetterDraft(caseId, versionIndex, { ...fields, calculation: next }, [...selected]);
    setError(""); setNotice("");
  };
  const update = (field: keyof Omit<LetterFields, "holidayChoice" | "calculation">, value: string) => {
    saveLetterDraft(caseId, versionIndex, {...fields, [field]: value}, [...selected]);
    setError(""); setNotice("");
  };
  const toggle = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key); else next.add(key);
    saveLetterDraft(caseId, versionIndex, fields, [...next]);
    setNotice("");
  };

  const sources = (checks ?? []).flatMap((row) => "source" in row && selected.has(row.key) ? [row.source] : []);
  // The amount is recomputed from the current basis and inputs on every render: a rest day,
  // a source that no longer passes the check or a changed field can never export an old sum.
  const pay = payState(answer, original, checks, fields.holidayChoice);
  const calculation = fields.calculation ?? blankCalculation;
  const computed = pay.kind === "ready" && calculation.attached ? calculate(calculation, pay.basis.multiple) : null;
  const attachedPay = pay.kind === "ready" && computed && "result" in computed ? { basis: pay.basis, result: computed.result } : null;
  const paragraphs = letterParagraphs(fields, sources, attachedPay);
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

  return <div className={embedded ? "letter-draft" : "secondary-page letter-work"} lang="kk">
    {!embedded && <header className="secondary-head"><a href={caseUrl} className="letter-back"><Icon name="back" size={16}/> Жауапқа оралу</a>
      <h1 tabIndex={-1} data-page-heading>Өтініш жобасы</h1><p>Өтініш мәтінін жазып, тексерілген дәйексөздерді қосыңыз.</p></header>}
    <div className="letter-commands">
      {embedded && <div className="cluster"><a href={caseUrl} className="btn">Анықтаманы ашу</a>
        {onDelete && <button type="button" className="btn btn-small" onClick={onDelete} aria-label="Өшіру" title="Өшіру">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8.5 8v6M11.5 8v6"/></svg></button>}</div>}
      <div className="cluster"><button type="button" className="btn" onClick={() => window.print()}><Icon name="print"/> Басып шығару</button>
        <button type="button" className="btn btn-primary" aria-label="Word файлын сақтау (.docx)" disabled={saving || (checks === null && (selected.size > 0 || calculation.attached))} onClick={() => void save()}>
          <Icon name="download"/>{saving ? "Дайындалуда…" : "Word"}</button></div>
    </div>
    {error && <p role="alert" className="sec-feedback">{error}</p>}{notice && <p role="status" className="sec-feedback">{notice}</p>}
    {checks && hasHolidayChoice(original, checks) && <section className="letter-intent" aria-label="Өтінішке арналған таңдау">
      <div className="sec-tabs" role="group" aria-label="Не сұраймын">
        {(Object.keys(holidayRequests) as HolidayChoice[]).map(choice =>
          <button type="button" key={choice} aria-pressed={fields.holidayChoice === choice} onClick={() => choose(choice)}>
            {holidayRequests[choice].label}</button>)}
      </div>
      {proposed && <div className="letter-intent-review" role="group" aria-label="Мәтінді ауыстыру">
        <strong>Негізгі сұрағыңызды мына мәтінмен ауыстырайық па?</strong>
        <p>{holidayRequests[proposed].text}</p>
        <div className="cluster"><button type="button" className="btn" onClick={() => setProposed(null)}>Өз мәтінімді қалдыру</button>
          <button type="button" className="btn btn-primary" onClick={() => applyChoice(proposed)}>Ұсынылған мәтінді қолдану</button></div>
      </div>}
    </section>}
    <HolidayPay state={pay} draft={calculation} onChange={updateCalculation} caseId={caseId} versionIndex={versionIndex} />
    <div className="letter-desk">
      <section className="letter-sheet" aria-label="Хат мәтіні">
        <div className="letter-addresses">
          <label>Кімге<input value={fields.recipient} placeholder="Мекеме немесе жауапты адам" onChange={e=>update("recipient",e.target.value)}/></label>
          <label>Кімнен <span>(міндетті емес)</span><input value={fields.sender} placeholder="Аты-жөніңіз" onChange={e=>update("sender",e.target.value)}/></label>
        </div>
        <h2>ӨТІНІШ</h2>
        <label>Жағдайым<textarea value={fields.circumstances} rows={2} placeholder="Өзіңіз сипаттайтын мән-жай" onChange={e=>update("circumstances",e.target.value)}/></label>
        <label>Негізгі сұрағым<textarea ref={question} value={fields.question} required rows={3} placeholder="Нені түсіндіріп беруді сұрайсыз?" onChange={e=>update("question",e.target.value)}/></label>
        {!fields.question.trim() && <button className="letter-use" type="button" onClick={()=>{update("question",original);question.current?.focus();}}>Бастапқы сұрағымды қолдану</button>}
        <label>Ашық қалған сұрағым <span>(міндетті емес)</span><textarea value={fields.unresolved} rows={2} placeholder="Қосымша нақтылайтын мәселе" onChange={e=>update("unresolved",e.target.value)}/></label>
        {!fields.unresolved.trim() && unresolvedParts.map(part=><button key={part} className="letter-use" type="button" onClick={()=>update("unresolved",part)}>Қосу: {part}</button>)}
      </section>
    </div>
    <p className="letter-note"><Icon name="neutral" size={16}/> Сары өрістерді толтырыңыз. Жіберер алдында мәтінді және таңдалған дәйексөздерді тексеріңіз.</p>
    <div className="letter-support">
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
      <section className="letter-output">
        <h2 id="letter-preview">Хатты алдын ала қарау</h2>
        <article className="letter-paper" aria-labelledby="letter-preview">
          {paragraphs.map((p, i) => <p key={i} className={`letter-${p.role}`}>{p.text}</p>)}
        </article>
      </section>
    </div>
  </div>;
}
