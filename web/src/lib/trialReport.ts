// Exported protocol document: written in Kazakh whatever the interface language (labels use "kk" explicitly).
import type { Evidence, TrialResult } from "../api/types";
import { sliceCodePoints } from "./codepoints";
import { actStatus, answerStatus, claimStatus } from "./labels";
import { trialIntegrity } from "./evidenceImpact";

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const codes = (ids: string[]) => ids.map((id) => `<code>${escape(id)}</code>`).join(" · ") || "—";

function runSection(title: string, run: TrialResult, prefix: string) {
  const { answer, found } = run;
  function cite(e: Evidence) {
    const i = found.findIndex((p) => p.doc_id === e.doc_id && p.chunk_id === e.chunk_id);
    const p = found[i];
    const matches = p && e.end > e.start && e.start >= p.start && e.end <= p.end
      && sliceCodePoints(p.text, e.start - p.start, e.end - p.start) === e.quote;
    const span = escape(`${e.doc_id} · [${e.start}, ${e.end})`);
    const supplied = run.sent?.some((s) => s.chunk_id === e.chunk_id && s.units.some((u) =>
      u.doc_id === e.doc_id && u.start === e.start && u.end === e.end && u.quote === e.quote));
    return `<blockquote>${escape(e.quote)}</blockquote>${p ? `<a href="#${prefix}-${i}">${span}</a>` : span}
      <small>${matches ? "Үзінді мәтінімен дәл сәйкес келеді." : "Мәтіннің сәйкестігі расталмады."}
      ${supplied === undefined ? "" : supplied ? "Бұл дәйексөз модельге берілген." : "Бұл дәйексөз берілген жолдардан табылмады."}</small>`;
  }
  const claims = answer.claims.map((c) => `<li><h4>${escape(c.part)}</h4>
    <p>${escape(c.text)}</p><small>${escape(claimStatus(c.status, "kk").label)}</small>
    ${c.evidence.map(cite).join("")}</li>`).join("");
  const sources = found.map((p, i) => {
    const units = run.sent?.find((s) => s.chunk_id === p.chunk_id);
    const quoted = answer.claims.some((c) => c.evidence.some((e) => e.chunk_id === p.chunk_id));
    return `<li id="${prefix}-${i}"><strong>${escape(p.title || p.doc_id)}</strong>
      <div>${codes([p.chunk_id])} · ${escape(actStatus(p.act_status, "kk"))}${p.repealed_article ? " · Бап алып тасталған" : ""}</div>
      <small>${answer.retrieved.includes(p.chunk_id) ? "Модельге берілді" : "Модельге берілмеді"}${quoted ? " · Жауапта сілтеме бар" : ""}</small>
      <details><summary>Іздеуде табылған мәтін</summary><blockquote>${escape(p.text)}</blockquote></details>
      ${units ? `<details><summary>Модельге берілген нақты мәтін</summary>${units.units.map((e) =>
        `<blockquote>${escape(e.quote)}</blockquote><small>[${e.start}, ${e.end})</small>`).join("")}</details>` : ""}</li>`;
  }).join("");
  return `<section><h2>${title}</h2><p>${escape(answerStatus(answer.status, "kk").label)} · ${escape(String(answer.latency_s))} с · ${escape(String(answer.llm_calls))} модель шақыруы</p>${run.generation ? `<details><summary>${escape(run.generation.model)}</summary><code>${escape(run.generation.digest ?? "")}</code>
    <p>${escape(JSON.stringify(run.generation.options))}</p></details>` : ""}
    <ol>${claims}</ol><h3>Іздеу реті және модельге берілген мәтін</h3><ol>${sources}</ol></section>`;
}

/** A script-free, self-contained copy of the two actual responses and their source excerpts. */
export function trialReport(original: TrialResult, revised: TrialResult, excluded: string[]) {
  if (original.trial_id !== revised.trial_id || original.answer.question !== revised.answer.question
    || original.answer.snapshot !== revised.answer.snapshot) throw new Error("Incompatible trial results");
  const checks = trialIntegrity(original, revised, new Set(excluded));
  return `<!doctype html><html lang="kk"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Дәлел · сынақ хаттамасы</title>
    <style>*{box-sizing:border-box}body{margin:0;color:#19282c;font:16px/1.5 system-ui,sans-serif}main{max-width:80rem;margin:auto;padding:1.25rem}article{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2rem}section{border-top:3px solid #12626a}h3{border-top:1px solid #ccc;padding-top:1rem}ol{padding-inline-start:1.6rem}li{margin-block:.8rem}blockquote{margin:.5rem 0;padding-inline-start:.7rem;border-left:3px solid #bbb;white-space:pre-wrap;font-family:Georgia,serif}a{color:#00565c}small{display:block}summary{cursor:pointer}main{overflow-wrap:anywhere}@media(max-width:48rem),print{article{display:block}}@media print{details::details-content{display:block}}</style>
    <main><h1>Дәлел · сынақ хаттамасы</h1><p>${escape(original.answer.question)}</p>
    <small>Корпус: ${escape(original.answer.snapshot)} · Сынақ: ${escape(original.trial_id)}</small>
    <p><strong>Алып тасталған үзінділер</strong> · ${codes(excluded)}</p>
    <ul><li>Бастапқы іздеу нәтижесі мен реті өзгермеген: ${checks.sameSearch ? "иә" : "жоқ"}.</li>
    <li>Алынған үзінді қысқарған контексте: ${codes(checks.leaked)}.</li>
    <li>Алынған үзіндіге жаңа жауаптағы сілтеме: ${codes(checks.citedExcluded)}.</li></ul><article>
    ${runSection("Бастапқы жауап", original, "full")}${runSection("Алынғаннан кейінгі жауап", revised, "reduced")}
    </article><footer><small>Дереккөз: Astana IT University, Big Data and Blockchain Technologies ·
    Hugging Face: bigdata-blockchain-center/itfest2026-kazakh-legal-rag · KazLegalQA · CC BY 4.0.
    Үзінділер корпус мәтінінен алынды. Модельдің тұжырымдары бөлек көрсетілген.</small></footer></main></html>`;
}
