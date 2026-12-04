import { useEffect, useId, useRef, useState } from "react";
import { formatNumber, t, type Key } from "../i18n";
import { tx } from "../i18n/tx";
import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { ArticleSummary, Passage } from "../api/types";
import { href, navigate, type Route } from "../lib/router";
import { actStatus, formatDate } from "../lib/labels";
import { sourceHref } from "../components/Source";
import { ErrorPanel } from "../components/Status";
import { Icon } from "../components/Icon";
import { QuoteFinder } from "../components/QuoteFinder";
import "./secondaryPages.css";

const PAGE = 20;
type Status = "all" | "active" | "repealed";
type Tab = "acts" | "text" | "quote";
const filters: [Status, Key][] = [["all", "catalog.filter.all"], ["active", "catalog.filter.active"], ["repealed", "catalog.filter.repealed"]];

export function CatalogPage({ route }: { route: Route }) {
  const requested = route.params.get("tab");
  const tab: Tab = requested === "text" || requested === "quote" ? requested : "acts";
  const q = route.params.get("q") ?? "";
  const status = filters.find(([key]) => key === route.params.get("status"))?.[0] ?? "all";
  const id = useId();
  const [input, setInput] = useState(q);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { setInput(q); return () => clearTimeout(timer.current); }, [q, tab]);
  const go = (nextTab: Tab, text: string, nextStatus = status) => {
    clearTimeout(timer.current);
    navigate(href("/catalog", {tab: nextTab === "acts" ? null : nextTab, q: nextTab === "quote" ? null : text.trim() || null,
      status: nextTab === "acts" && nextStatus !== "all" ? nextStatus : null}), {replace: true});
  };
  return <div className="secondary-page catalog-work">
    <header className="secondary-head"><h1 tabIndex={-1} data-page-heading>{t("catalog.heading")}</h1>
      <p>{t("catalog.lead")}</p></header>
    <section className="cat-controls">
      <div className="sec-tabs" role="tablist" aria-label={t("catalog.searchType")}>
        {(["acts","text","quote"] as const).map((key) => <button key={key} type="button" role="tab" aria-selected={tab === key}
          aria-controls={id+"-panel"} onClick={() => go(key,input)}>{t(`catalog.tab.${key}`)}</button>)}
      </div>
      {tab !== "quote" && <form className="cat-search" role="search" onSubmit={e => { e.preventDefault(); go(tab,input); }}>
        <button type="submit" aria-label={t("catalog.search")}><Icon name="search" /></button>
        <input type="search" value={input} aria-label={tab === "acts" ? t("catalog.acts.input") : t("catalog.text.input")}
          placeholder={tab === "acts" ? t("catalog.acts.input") : t("catalog.text.placeholder")} autoComplete="off"
          onChange={e => { const text=e.target.value; setInput(text); clearTimeout(timer.current); timer.current=setTimeout(() => go(tab,text), 350); }} />
      </form>}
      {tab === "acts" && <div className="cat-filters" role="group" aria-label={t("catalog.statusGroup")}>{filters.map(([key,label]) =>
        <button type="button" key={key} aria-pressed={status===key} onClick={() => go(tab,input,key)}>{t(label)}</button>)}</div>}
    </section>
    <div role="tabpanel" id={id+"-panel"}>{tab === "quote" ? <QuoteFinder/> : tab === "acts" ? <ActList key={q+":"+status} q={q} status={status}/> : <TextSearch key={q} q={q}/>}</div>
  </div>;
}

interface List {items:ArticleSummary[]; total?:number; acts?:number; end:boolean}
const cache = new Map<string,List>();

function ActList({q,status}:{q:string;status:Status}) {
  const key = JSON.stringify([q,status]);
  const [list,setList] = useState<List | undefined>(() => cache.get(key));
  const [offset,setOffset] = useState<number | null>(() => cache.has(key) ? null : 0);
  const [error,setError] = useState<ApiErrorInfo | null>(null);
  useEffect(() => {
    if(offset === null) return;
    const controller = new AbortController();
    setError(null);
    api.catalog(q,offset,PAGE,controller.signal,status).then(page => {
      if(controller.signal.aborted) return;
      const items=[...(cache.get(key)?.items.slice(0,offset) ?? []), ...page.items];
      const next={items,total:page.total,acts:page.acts,end:page.total===undefined ? page.items.length<PAGE : items.length>=page.total};
      if(cache.size>=24 && !cache.has(key)) cache.delete(cache.keys().next().value!);
      cache.set(key,next); setList(next); setOffset(null);
    }, e => {if(!controller.signal.aborted){setError(toErrorInfo(e));setOffset(null);}});
    return () => controller.abort();
  },[key,q,status,offset]);
  return <section aria-label={t("catalog.results")} aria-busy={offset!==null}>
    {error && <ErrorPanel error={error} onRetry={() => setOffset(list?.items.length ?? 0)}/>}
    {offset===0 && <p role="status" className="sec-empty">{t("catalog.loading")}</p>}
    {list && <><div className="sec-row-head"><h2>{t("catalog.tab.acts")}</h2><span role="status">{list.acts!==undefined && list.total!==undefined
      ? t("catalog.counts", { acts: formatNumber(list.acts), articles: formatNumber(list.total) }) : t("catalog.shown", { n: list.items.length })}</span></div>
      {list.items.length===0 ? <p className="sec-empty" role="status">{q ? tx("catalog.noneFor", { q: <span translate="no">«{q}»</span> }) : t("catalog.noneStatus")}</p> :
      <div className="cat-table-wrap"><table className="cat-table"><thead><tr><th>{t("catalog.col.article")}</th><th>{t("catalog.col.from")}</th><th>{t("catalog.col.id")}</th><th>{t("catalog.col.status")}</th></tr></thead><tbody>
      {list.items.map(a=><tr key={a.doc_id} className="result"><td><a href={sourceHref({docId:a.doc_id,from:"catalog"})} lang="kk" translate="no">{a.title || t("source.articleN", { n: a.article })}</a><small lang="ru" translate="no">{a.act_title_ru}</small></td>
        <td>{formatDate(a.valid_from)}</td><td><code>{a.doc_id}</code></td>
        <td><span className={a.repealed_article || a.act_status!=="in_force" ? "sec-pill muted-pill":"sec-pill"}>{a.repealed_article ? t("source.excluded") : actStatus(a.act_status)}</span></td></tr>)}</tbody></table></div>}
      {list.items.length>0 && <div className="cat-foot"><span>{t("catalog.shown", { n: list.items.length })}{list.end && <> · <span>{t("catalog.end")}</span></>}</span>
        {!list.end && <button className="btn" disabled={offset!==null} onClick={()=>setOffset(list.items.length)}>{t("catalog.more", { n: PAGE })}</button>}</div>}
    </>}
  </section>;
}

function Snippet({text,q}:{text:string;q:string}) {
  const at=text.toLocaleLowerCase("kk").indexOf(q.toLocaleLowerCase("kk"));
  if(at<0) return <>{text.slice(0,225)}{text.length>225 && "…"}</>;
  const lo=Math.max(0,at-65), hi=Math.min(text.length,at+q.length+125);
  return <>{lo>0 && "…"}{text.slice(lo,at)}<mark>{text.slice(at,at+q.length)}</mark>{text.slice(at+q.length,hi)}{hi<text.length && "…"}</>;
}
function TextSearch({q}:{q:string}) {
  const [items,setItems]=useState<Passage[] | null>(null);
  const [error,setError]=useState<ApiErrorInfo | null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!q) return;
    const ctrl=new AbortController();
    setError(null);
    api.search(q,"C",PAGE,ctrl.signal).then(r=>{if(!ctrl.signal.aborted)setItems(r.items);},e=>{if(!ctrl.signal.aborted)setError(toErrorInfo(e));});
    return ()=>ctrl.abort();
  },[q,attempt]);
  if(error) return <ErrorPanel error={error} onRetry={()=>setAttempt(n=>n+1)}/>;
  if(!q || !items || !items.length) return <p className="sec-empty" role="status">{!q ? t("catalog.enterWords") : !items ? t("catalog.searching") : t("catalog.noHits")}</p>;
  return <section aria-label={t("catalog.hits")} ><ol className="cat-hits result-list">{items.map(p=>
    <li key={p.chunk_id}><a className="cat-hit result" href={sourceHref({docId:p.doc_id,start:p.start,end:p.end,from:"search"})}>
      <span className="cat-hit-head"><strong lang="kk" translate="no">{p.title}</strong><code>{p.chunk_id}</code></span><span className="cat-excerpt" lang="kk" translate="no"><Snippet text={p.text} q={q}/></span>
    </a></li>)}</ol></section>;
}
