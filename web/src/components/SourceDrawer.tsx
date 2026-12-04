import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Article, Evidence } from "../api/types";
import { displayBlocks, pieces, toUtf16Range } from "../lib/codepoints";
import { quoteMatches } from "../lib/evidenceAudit";
import { useArticle } from "../state/articles";
import { Icon } from "./Icon";
import { SourceTags, sourceHref } from "./Source";
import { ErrorPanel } from "./Status";

export interface CaseSource {
  key: string;
  claim: number;
  evidence: Evidence;
  from: string;
}

export function CitationChip({ item, active, onOpen }: {
  item: CaseSource; active: boolean; onOpen: (item: CaseSource) => void;
}) {
  const e = item.evidence;
  const state = useArticle(e.doc_id);
  const label = state.state === "done" && state.article.doc_id === e.doc_id && state.article.article
    ? state.article.article + "-бап" : e.doc_id;
  return <button type="button" className="citation-chip" data-citation-key={item.key}
    aria-label={`${label}, ${item.claim + 1}-бөліктің дереккөзі`}
    aria-expanded={active} aria-controls={active ? "case-source-panel" : undefined} title={`${e.doc_id} · ${e.start}–${e.end}`} onClick={() => onOpen(item)}>
    {label}
  </button>;
}

function DrawerArticle({ article, ev }: { article: Article; ev: Evidence }) {
  const [split, setSplit] = useState(true);
  const area = useRef<HTMLDivElement>(null);
  const range = toUtf16Range(article.text, ev);
  const matches = article.doc_id === ev.doc_id && quoteMatches(article.text, ev);
  const blocks = split ? displayBlocks(article.text) : [{ from: 0, to: article.text.length, kind: "plain" }];
  const jump = () => {
    const container = area.current?.closest<HTMLElement>(".drawer-scroll");
    const mark = area.current?.querySelector("mark");
    if (!container || !mark) return;
    const top = mark.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    const context = Math.min(76, container.clientHeight / 5);
    container.scrollTop = Math.max(0, top - context);
  };
  useLayoutEffect(() => {
    if (!range) return;
    const pane = area.current!.closest<HTMLElement>(".drawer-scroll")!;
    let follow = true;
    const recenter = () => { if (follow) jump(); };
    const stop = () => { follow = false; };
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    const frame = requestAnimationFrame(recenter);
    // Local typefaces can finish loading after a deep range has been positioned.
    document.fonts.ready.then(recenter);
    for (const event of events) pane.addEventListener(event, stop, {passive: true});
    return () => {
      stop();
      cancelAnimationFrame(frame);
      for (const event of events) pane.removeEventListener(event, stop);
    };
  }, [article.doc_id, ev.start, ev.end, split]);
  return <>
    <p className="drawer-act" lang="ru">{article.act_title_ru}</p>
    <h2>{article.title || article.article + "-бап"}</h2>
    <SourceTags meta={article} />
    <div className="drawer-id"><code>{article.doc_id}</code><span>{ev.start}–{ev.end} · Unicode</span></div>
    <div role="status" className={`drawer-check ${matches ? "verified" : "different"}`}>
      <Icon name={matches ? "supported" : "error"} />
      <span>{matches ? "Дәйексөз түпнұсқамен дәл сәйкес" : range
        ? "Сақталған дәйексөз бұл аралықтағы түпнұсқамен сәйкес келмейді."
        : "Сақталған аралық бап мәтініне сыймайды."}</span>
    </div>
    <div className="drawer-tools">
      <div className="segmented" role="group" aria-label="Мәтінді көрсету тәсілі">
        <button type="button" aria-pressed={split} onClick={() => setSplit(true)}>Тармақтарға бөліп</button>
        <button type="button" aria-pressed={!split} onClick={() => setSplit(false)}>Тұтас мәтін</button>
      </div>
      {range && <button className="link-button" onClick={jump}>Үзіндіге өту</button>}
    </div>
    <div ref={area} className="drawer-law" data-check={matches ? "match" : "different"} lang="kk">{blocks.map(b => <p key={b.from} className={`law-${b.kind}`}>
      {pieces(b.from, b.to, range, null).map(p => p.mark
        ? <mark className="hl" key={p.from}>{article.text.slice(p.from, p.to)}</mark>
        : <span key={p.from}>{article.text.slice(p.from, p.to)}</span>)}
    </p>)}</div>
  </>;
}

function DrawerContent({ item }: { item: CaseSource }) {
  const [attempt, setAttempt] = useState(0);
  const state = useArticle(item.evidence.doc_id, attempt);
  if (state.state === "error") return <ErrorPanel error={state.error} onRetry={() => setAttempt(n => n + 1)} />;
  if (state.state !== "done") return <p role="status">Түпнұсқа бап жүктелуде…</p>;
  if (state.article.doc_id !== item.evidence.doc_id) return <p role="alert">Сервер басқа құжатты қайтарды. Түпнұсқа тексерілмеді.</p>;
  return <DrawerArticle article={state.article} ev={item.evidence} />;
}

export function SourceDrawer({ sources, index, onSelect, onClose }: {
  sources: CaseSource[]; index: number; onSelect: (item: CaseSource) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number; pointer: number } | null>(null);
  const item = sources[index]!;
  const e = item.evidence;
  useLayoutEffect(() => {
    const el = ref.current!;
    const media = window.matchMedia("(max-width: 1180px)");
    function sync() {
      if (el.open) el.close();
      if (media.matches) el.showModal(); else el.show();
    }
    sync();
    media.addEventListener("change", sync);
    return () => { media.removeEventListener("change", sync); el.close(); };
  }, []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element)?.closest?.("dialog[open]")) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [onClose]);
  useEffect(() => { scroller.current?.scrollTo(0, 0); }, [item.key]);
  return <dialog id="case-source-panel" ref={ref} className="case-source-drawer" aria-label="Тұжырымның дереккөзі"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}
    onClick={event => { if (event.target === ref.current) {
      const box = ref.current!.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
    } }}>
    <div className="drawer-handle"
      onPointerDown={event => {
        if (event.pointerType !== "touch" || !event.isPrimary || (event.target as Element).closest("button") ||
          !window.matchMedia("(max-width: 700px)").matches) return;
        swipe.current = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
        ref.current!.classList.add("is-dragging");
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const start = swipe.current;
        if (!start || event.pointerId !== start.pointer) return;
        const dy = Math.max(0, event.clientY - start.y);
        ref.current!.style.transform = `translateY(${dy}px)`;
      }}
      onPointerUp={event => {
        const start = swipe.current;
        swipe.current = null;
        if (!start || event.pointerId !== start.pointer) return;
        ref.current!.classList.remove("is-dragging");
        ref.current!.style.removeProperty("transform");
        const dy = event.clientY - start.y;
        if (dy >= 64 && dy > 1.5 * Math.abs(event.clientX - start.x)) onClose();
      }}
      onPointerCancel={() => {
        swipe.current = null;
        ref.current!.classList.remove("is-dragging");
        ref.current!.style.removeProperty("transform");
      }}>
    <div className="drawer-grip" aria-hidden="true" />
    <header className="drawer-nav"><span aria-live="polite">Дереккөз · {index + 1} / {sources.length}</span>
      <div><button type="button" aria-label="Алдыңғы дереккөз" disabled={!index} onClick={() => onSelect(sources[index - 1]!)}>‹</button>
        <button type="button" aria-label="Келесі дереккөз" disabled={index + 1 === sources.length} onClick={() => onSelect(sources[index + 1]!)}>›</button>
        <button type="button" aria-label="Дереккөзді жабу" onClick={onClose}>×</button></div></header>
    </div>
    <div className="drawer-scroll" ref={scroller} tabIndex={0} role="region" aria-label="Баптың түпнұсқа мәтіні"><DrawerContent key={item.key} item={item} /></div>
    <footer><a className="btn" href={sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from: item.from + ".panel" })}>
      <Icon name="open" size={16} /> Бапты толық ашу</a></footer>
  </dialog>;
}
