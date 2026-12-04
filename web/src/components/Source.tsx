import { useEffect, useState } from "react";
import type { ArticleSummary, Evidence, Passage } from "../api/types";
import { loadArticle } from "../state/articles";
import { quoteMatches } from "../lib/evidenceAudit";
import { actStatus, formatDate } from "../lib/labels";
import { href } from "../lib/router";
import { Icon } from "./Icon";

type Meta = Pick<ArticleSummary, "act_status" | "repealed_article" | "valid_from" | "valid_until">;

/** Status, exclusion and dates of a source, always in words. Unknown dates stay "белгісіз". */
export function SourceTags({ meta, showDates = true }: { meta: Meta; showDates?: boolean }) {
  return (
    <span className="cluster" style={{ gap: "0.35rem" }}>
      <span className={meta.act_status === "in_force" ? "tag" : "tag tag-old"}>{actStatus(meta.act_status)}</span>
      {meta.repealed_article && <span className="tag tag-warn">Бап алып тасталған</span>}
      {showDates && (
        <span className="tag">
          {formatDate(meta.valid_from)} — {meta.valid_until ? formatDate(meta.valid_until) : "мерзімі көрсетілмеген"}
        </span>
      )}
    </span>
  );
}

export interface SourceLink {
  docId: string;
  start?: number;
  end?: number;
  from?: string;
}

export function sourceHref({ docId, start, end, from }: SourceLink): string {
  return href(`/source/${docId}`, { s: start, e: end, from });
}

export type QuoteCheck = "pending" | "ok" | "mismatch" | "unavailable";

export interface EvidenceInfo {
  article: string | null;
  title: string | null;
  actTitle: string | null;
  meta: Meta | null;
  check: QuoteCheck;
}

/**
 * Loads the article of an evidence span (cached) to show its title and to compare
 * the server's quote with the original text at the given code point range.
 */
export function useEvidenceInfo(ev: Evidence, saved?: ArticleSummary): EvidenceInfo {
  const [result, setResult] = useState<{ evidence: Evidence; info: EvidenceInfo }>();
  const pending: EvidenceInfo = {
    article: saved?.article ?? null, title: saved?.title ?? null, actTitle: saved?.act_title_ru ?? null, meta: saved ?? null, check: "pending",
  };
  useEffect(() => {
    let alive = true;
    loadArticle(ev.doc_id).then(
      (a) => {
        if (!alive) return;
        const matches = a.doc_id === ev.doc_id && quoteMatches(a.text, ev);
        setResult({ evidence: ev, info: { article: a.article, title: a.title, actTitle: a.act_title_ru, meta: a, check: matches ? "ok" : "mismatch" } });
      },
      () => { if (alive) setResult({ evidence: ev, info: {
        article: saved?.article ?? null, title: saved?.title ?? null, actTitle: saved?.act_title_ru ?? null, meta: saved ?? null, check: "unavailable",
      } }); },
    );
    return () => { alive = false; };
  }, [ev, saved]);
  return result?.evidence === ev ? result.info : pending;
}

export function EvidenceItem({
  ev,
  from,
  inContext,
  saved,
  previewKey,
  onPreview,
  onOpen,
}: {
  ev: Evidence;
  from: string;
  inContext: boolean;
  saved?: ArticleSummary;
  previewKey: string;
  onPreview: () => void;
  onOpen?: () => void;
}) {
  const info = useEvidenceInfo(ev, saved);
  return (
    <li>
      <span className="law-label">Заң мәтіні</span>
      <blockquote className="quote" lang="kk">
        {info.check === "ok" ? <mark>{ev.quote}</mark> : ev.quote}
      </blockquote>
      {info.check === "mismatch" && (
        <p className="check-note" role="note">
          Назар аударыңыз: дәйексөз бастапқы мәтіннің көрсетілген аралығымен сәйкес келмейді.
        </p>
      )}
      {!inContext && (
        <p className="check-note" role="note">
          Назар аударыңыз: бұл үзінді модельге берілген контексте жоқ.
        </p>
      )}
      <div className="source-evidence-bar">
        <details className="evidence-provenance"><summary>{info.article ? info.article + "-бап · " : ""}Дерек туралы</summary>
          <div className="source-line">
            <span>
              {info.title ? <strong style={{ color: "var(--ink-2)" }}>{info.title}</strong> : null}
              {info.actTitle ? (
                <>
                  {" · "}
                  <span lang="ru">{info.actTitle}</span>
                </>
              ) : null}
            </span>
            <code>{ev.chunk_id}</code>
            {info.meta && <SourceTags meta={info.meta} showDates={false} />}
          </div>
          {info.check === "ok" && <span className="small muted">Дәйексөз бастапқы мәтінмен дәл сәйкес</span>}
        </details>
        <button type="button" className="card-preview" data-citation-card={previewKey} onClick={onPreview}>Дереккөзді қарау</button>
        <a
          className="card-full-link" aria-label="Негізін ашу" title="Негізін ашу"
          href={sourceHref({ docId: ev.doc_id, start: ev.start, end: ev.end, from })}
          onClick={onOpen}
        >
          <Icon name="open" size={16} />
        </a>
      </div>
    </li>
  );
}

export function PassageItem({
  passage,
  rank,
  from,
  cited,
  given,
  onOpen,
}: {
  passage: Passage;
  rank: number;
  from: string;
  cited?: boolean;
  given?: boolean;
  onOpen?: () => void;
}) {
  return (
    <li className="result">
      <p className="result-title">
        <span className="muted">{rank}. </span>
        <a
          href={sourceHref({ docId: passage.doc_id, start: passage.start, end: passage.end, from })}
          onClick={onOpen}
        >
          {passage.title || passage.doc_id}
        </a>
      </p>
      <div className="cluster small">
        <code>{passage.chunk_id}</code>
        <SourceTags meta={passage} />
        {given && <span className="tag">Модельге берілді</span>}
        {cited && <span className="tag" style={{ borderColor: "var(--supported-line)", color: "var(--supported-ink)" }}>Жауапта қолданылды</span>}
      </div>
      <p className="result-excerpt" lang="kk">
        {passage.text}
      </p>
    </li>
  );
}
