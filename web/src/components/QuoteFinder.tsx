import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { Article } from "../api/types";
import { t } from "../i18n";
import { checkQuote, LIMITS, type QuoteCheck } from "../lib/quoteCheck";
import { sourceHref, SourceTags } from "./Source";
import { ErrorPanel } from "./Status";
import { QuoteResult } from "./IncomingQuote";

type Match = {article: Article; result: Exclude<QuoteCheck, {kind: "empty" | "none"}>};
interface Page {
  matches: Match[];
  total: number;
  next: number;
  snapshot: string;
}

export function QuoteFinder() {
  const [draft, setDraft] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [selected, setSelected] = useState(0);
  const [place, setPlace] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const active = useRef<AbortController | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => active.current?.abort(), []);
  const enough = (draft.match(/[\p{L}\p{N}]+/gu) ?? []).length >= 3;
  const match = page?.matches[selected];

  function change(text: string) {
    active.current?.abort();
    setDraft(text); setPage(null); setError(null); setPending(false);
    setSelected(0); setPlace(0);
  }

  async function find(offset = 0) {
    if (!enough) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPending(true); setError(null);
    if (!offset) { setPage(null); setSelected(0); setPlace(0); }
    try {
      const reply = await api.quoteSources(draft.trim(), offset, controller.signal);
      const articles = await Promise.all(reply.doc_ids.map(id => api.article(id, controller.signal)));
      if (controller.signal.aborted) return;
      const matches: Match[] = [];
      for (const article of articles) {
        const result = checkQuote(article.text, draft);
        if (result.kind !== "none" && result.kind !== "empty") matches.push({article, result});
      }
      const order = {exact: 0, spacing: 1, close: 2, ambiguous: 3};
      matches.sort((a,b) => order[a.result.kind] - order[b.result.kind]);
      setPage(previous => ({
        matches: offset && previous ? [...previous.matches, ...matches] : matches,
        total: reply.total_exact, next: offset + articles.length, snapshot: reply.snapshot,
      }));
    } catch (err) {
      if (!controller.signal.aborted) setError(toErrorInfo(err));
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  function submit(e: FormEvent) { e.preventDefault(); void find(); }

  return <section className="quote-finder stack">
    <form className="stack" onSubmit={submit}>
      <label htmlFor="quote-lookup"><strong>{t("finder.label")}</strong></label>
      <textarea className="textarea" id="quote-lookup" ref={field} rows={4} maxLength={LIMITS.quote}
        lang="kk" spellCheck={false} autoComplete="off" value={draft} aria-describedby="quote-hint"
        onChange={e=>change(e.target.value)} onKeyDown={e=>{
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void find(); }
        }}/>
      <span className="small muted" id="quote-hint">{t("finder.hint")}</span>
      <div className="cluster"><button className="btn btn-primary" disabled={!enough || pending}>{t("finder.find")}</button>
        {draft && <button className="btn" type="button" onClick={()=>{change("");field.current?.focus();}}>{t("incoming.clear")}</button>}
      </div>
    </form>
    {pending && <p role="status">{t("catalog.searching")}</p>}
    {error && <ErrorPanel error={error} onRetry={()=>void find(page?.next ?? 0)}/>}
    {page && <div className="stack">
      <p role="status" className="finder-count">{page.total ? t("finder.exact", {n: page.total}) :
        page.matches.length ? t("finder.near") : t("finder.none")}</p>
      {page.matches.length > 0 && <div role="group" aria-label={t("finder.choose")} className="finder-list">
        {page.matches.map(({article}, i)=><button type="button" key={article.doc_id}
          className="finder-option" aria-pressed={i===selected} onClick={()=>{setSelected(i);setPlace(0);}}>
          <strong lang="kk" translate="no">{article.title || article.doc_id}</strong>
          <span lang="ru" translate="no">{article.act_title_ru}</span><code>{article.doc_id}</code>
          <SourceTags meta={article}/>
        </button>)}
      </div>}
      {page.next < page.total && <button type="button" className="btn" disabled={pending} onClick={()=>void find(page.next)}>{t("finder.more")}</button>}
      {match && <QuoteResult result={match.result} article={match.article} snapshot={page.snapshot} chosen={place}
        onChoose={setPlace} separateTab rangeHref={(start,end)=>sourceHref({docId:match.article.doc_id,start,end,from:"catalog"})}/>}
    </div>}
  </section>;
}
