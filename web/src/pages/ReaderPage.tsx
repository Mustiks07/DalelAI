import "./CaseSource.css";
import { formatNumber, t } from "../i18n";
import { tx } from "../i18n/tx";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Article, Evidence } from "../api/types";
import { useArticle } from "../state/articles";
import { getCase } from "../state/session";
import { useHealth } from "../state/health";
import { codePointLength, displayBlocks, pieces, sliceCodePoints, toUtf16Range, type Utf16Range } from "../lib/codepoints";
import { actStatus, formatDate, shortSnapshot } from "../lib/labels";
import { back, href, type Route } from "../lib/router";
import { IncomingQuote } from "../components/IncomingQuote";
import { SourceTags } from "../components/Source";
import { Banner, ErrorPanel } from "../components/Status";
import { Icon } from "../components/Icon";
import { linkedArticleText, useArticleLinks } from "../components/ArticleReferences";

interface Origin {
  label: string;
  fallback: string;
  expected?: Evidence;
  snapshot?: string;
}

function origin(from: string | null): Origin {
  const parts = (from ?? "").split(".");
  const kind = parts[0];
  if (kind === "case" && parts.length >= 5) {
    const [, caseId, v, claim, ev] = parts;
    const c = getCase(caseId!);
    const version = c?.versions.find((x) => x.index === Number(v));
    const data = version?.answer.data;
    const evidence = data?.claims[Number(claim)]?.evidence[Number(ev)];
    return {
      label: t("reader.back.claim"),
      fallback: href(`/case/${caseId}`, { v, claim, src: parts[5] === "panel" ? claim + "." + ev : null }),
      expected: evidence,
      snapshot: data?.snapshot,
    };
  }
  if (kind === "letter" && parts.length >= 5) {
    // The basis of the letter's calculation: the reader re-checks the same cited range.
    const [, caseId, v, claim, ev] = parts;
    const data = getCase(caseId!)?.versions.find((x) => x.index === Number(v))?.answer.data;
    return {
      label: t("incoming.backLetter"),
      fallback: href(`/case/${caseId}/letter`, { v }),
      expected: data?.claims[Number(claim)]?.evidence[Number(ev)],
      snapshot: data?.snapshot,
    };
  }
  if (kind === "found" && parts.length >= 3) {
    return { label: t("reader.back.answer"), fallback: href(`/case/${parts[1]}`, { v: parts[2] }) };
  }
  if (kind === "report" && parts.length >= 3) {
    return { label: t("reader.back.report"), fallback: href(`/case/${parts[1]}/report`, { v: parts[2] }) };
  }
  if (kind === "audit" && parts.length >= 3) return { label: t("reader.back.audit"), fallback: href(`/case/${parts[1]}/audit`, { v: parts[2] }) };
  if (kind === "lab") return { label: t("reader.back.lab"), fallback: href("/lab") };
  if (kind === "four") return { label: t("reader.back.four"), fallback: href("/lab/four-trials", {series: parts[1], case: parts[2]}) };
  if (kind === "jury") return { label: t("reader.back.jury"), fallback: href("/lab/jury", { id: parts[1] }) };
  if (kind === "pairs") return { label: t("reader.back.pairs"), fallback: href("/lab/pairs", { id: parts[1] }) };
  if (kind === "search") return { label: t("reader.back.search"), fallback: href("/catalog", { tab: "text" }) };
  return { label: t("reader.back.catalog"), fallback: href("/catalog") };
}

export function ReaderPage({ route }: { route: Route }) {
  const docId = route.path[1] ?? "";
  const [attempt, setAttempt] = useState(0);
  const state = useArticle(docId, attempt);
  const parent = route.params.get("parent");
  const from = route.params.get("from") === "reference" && parent
    ? { label: t("reader.back.reference"), fallback: href(`/source/${parent}`, { s: route.params.get("ps"), e: route.params.get("pe") }) }
    : route.params.get("from") === "comparison" && parent
    ? { label: t("reader.back.comparison"), fallback: href(`/source/${parent}/compare`, { with: route.params.get("peer") }) }
    : origin(route.params.get("from"));
  const s = route.params.get("s");
  const e = route.params.get("e");
  const range = s !== null && e !== null ? { start: Number(s), end: Number(e) } : null;
  // A range opened from "Келтірілген дәйексөзді тексеру" (the phrase itself is never in the URL).
  const fromCheck = route.params.get("check") === "1";
  const [checking, setChecking] = useState(false);
  useEffect(() => setChecking(false), [docId]);
  const loaded = state.state === "done" && state.article.doc_id === docId;
  const rangeHref = (start: number, end: number) => {
    const params: Record<string, string> = Object.fromEntries(route.params);
    return href(`/source/${docId}`, { ...params, s: start, e: end, check: 1 });
  };

  return (
    <div className="law-reader-page">
      <div className="toolbar">
        <button type="button" className="btn" onClick={() => back(from.fallback)}>
          <Icon name="back" />
          {from.label}
        </button>
        {loaded && (
          <a className="btn" href={href(`/source/${docId}/compare`, Object.fromEntries(route.params))}>
            {t("reader.compareOther")}
          </a>
        )}
        {loaded && (state.article.text ?? "").length > 0 && (
          <button
            type="button"
            className="btn"
            aria-expanded={checking}
            aria-controls={checking ? "incoming-quote" : undefined}
            onClick={() => setChecking((v) => !v)}
          >{t("incoming.open")}</button>
        )}
      </div>
      {state.state === "loading" && (
        <div role="status" className="cluster">
          <span className="spinner" aria-hidden="true" /> {t("reader.loading")}
        </div>
      )}
      {state.state === "error" &&
        (state.error.kind === "not_found" ? (
          <>
            <h1 tabIndex={-1} data-page-heading>
              {t("reader.notFound")}
            </h1>
            <p>
              {tx("reader.notFoundBody", { id: <code>{docId}</code> })}
            </p>
          </>
        ) : (
          <>
            <h1 tabIndex={-1} data-page-heading>
              {t("reader.openFailed")}
            </h1>
            <ErrorPanel error={state.error} onRetry={() => setAttempt((n) => n + 1)} />
          </>
        ))}
      {loaded && (
        <Reader
          article={state.article}
          range={range}
          from={fromCheck ? { ...from, expected: undefined } : from}
          fromCheck={fromCheck}
          check={checking ? { rangeHref, onClose: () => setChecking(false) } : null}
        />
      )}
    </div>
  );
}

interface CheckProps {
  rangeHref: (start: number, end: number) => string;
  onClose: () => void;
}

function Reader({
  article,
  range,
  from,
  fromCheck = false,
  check,
}: {
  article: Article;
  range: { start: number; end: number } | null;
  from: Origin;
  fromCheck?: boolean;
  check: CheckProps | null;
}) {
  const health = useHealth();
  const [split, setSplit] = useState(true);
  const markRef = useRef<HTMLElement | null>(null);
  const text = article.text ?? "";
  const references = useArticleLinks(article);
  const renderText = linkedArticleText(article, references.links);
  const hl: Utf16Range | null = useMemo(() => (range ? toUtf16Range(text, range) : null), [text, range?.start, range?.end]);
  const slice = range && hl ? sliceCodePoints(text, range.start, range.end) : null;
  const expected = from.expected;
  const quoteOk = !expected ? null : article.doc_id === expected.doc_id &&
    range?.start === expected.start && range?.end === expected.end && expected.quote.trim().length > 0 && slice === expected.quote;
  const snapshot = from.snapshot ?? (health.state === "ready" || health.state === "degraded" ? health.snapshot : "");

  const blocks = useMemo(() => (split ? displayBlocks(text) : [{ from: 0, to: text.length, kind: "plain" as const }]), [text, split]);

  const jump = () => {
    const el = markRef.current;
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!hl) return;
    const frame = requestAnimationFrame(jump);
    // Web fonts can arrive after the first scroll and reflow a long article, moving the
    // highlight off screen. Re-centre on late layout changes for a few seconds, until
    // the reader scrolls or presses a key themselves.
    let active = true;
    const stop = () => {
      active = false;
    };
    const until = window.setTimeout(stop, 4000);
    const body = markRef.current?.closest(".law-text");
    const observer =
      body && "ResizeObserver" in window
        ? new ResizeObserver(() => {
            if (active) markRef.current?.scrollIntoView({ block: "center" });
          })
        : null;
    if (body) observer?.observe(body);
    const events = ["wheel", "touchstart", "keydown", "mousedown"] as const;
    for (const e of events) window.addEventListener(e, stop, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(until);
      observer?.disconnect();
      for (const e of events) window.removeEventListener(e, stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article.doc_id, hl?.from, hl?.to]);

  let firstMark = true;

  return (
    <article className="reader-grid" aria-labelledby="reader-title">
      <div className="reader-heading">
      <p className="eyebrow" lang="ru" translate="no" title={t("source.actNameFromData")}>
        {article.act_title_ru}
      </p>
      <h1 id="reader-title" tabIndex={-1} data-page-heading lang="kk" translate="no">
        {article.title || t("source.articleN", { n: article.article })}
      </h1>
      <div className="cluster" style={{ marginBottom: "var(--space-4)" }}>
        <SourceTags meta={article} />
      </div>

      </div>
      <aside className="reader-meta" aria-label={t("reader.metaAside")}>
      <details open className="disclosure">
        <summary>{t("reader.metaSummary")}</summary>
        <dl className="meta" style={{ marginTop: "var(--space-3)" }}>
          <dt>{t("reader.meta.act")}</dt>
          <dd lang="ru" translate="no">{article.act_title_ru}</dd>
          <dt>{t("reader.meta.actId")}</dt>
          <dd>
            <code>{article.act_id}</code>
          </dd>
          <dt>{t("reader.meta.article")}</dt>
          <dd>{article.article}</dd>
          <dt>{t("reader.meta.docId")}</dt>
          <dd>
            <code>{article.doc_id}</code>
          </dd>
          <dt>{t("reader.meta.actStatus")}</dt>
          <dd>{actStatus(article.act_status)}</dd>
          <dt>{t("reader.meta.articleState")}</dt>
          <dd>{article.repealed_article ? t("source.excluded") : t("reader.notExcluded")}</dd>
          <dt>{t("reader.meta.from")}</dt>
          <dd>{formatDate(article.valid_from)}</dd>
          <dt>{t("reader.meta.until")}</dt>
          <dd>{article.valid_until ? formatDate(article.valid_until) : t("reader.notSpecified")}</dd>
          <dt>{t("reader.meta.length")}</dt>
          <dd>{t("reader.chars", { n: formatNumber(codePointLength(text)) })}</dd>
          <dt>{t("case.meta.snapshot")}</dt>
          <dd>
            <code title={snapshot}>{shortSnapshot(snapshot)}</code>
          </dd>
        </dl>
        <p className="small muted" style={{ marginTop: "var(--space-3)", marginBottom: 0 }}>
          {t("reader.datesNote")}
        </p>
      </details>
      </aside>
      <div className="reader-body">
      {check && (
        <IncomingQuote key={article.doc_id} article={article} snapshot={snapshot} rangeHref={check.rangeHref} onClose={check.onClose} />
      )}
      {range && (
        <div className="stack" style={{ marginBottom: "var(--space-4)" }}>
          {hl ? (
            <Banner tone={quoteOk === false ? "conflict" : "neutral"} title={(fromCheck ? t("incoming.marked") : t("reader.marked"))}>
              <p className="small">
                {t(fromCheck ? "incoming.rangeNote" : "reader.rangeNote", { start: range.start, end: range.end })}
              </p>
              {quoteOk === true && <p className="small">{t("reader.quoteOk")}</p>}
              {quoteOk === false && (
                <p className="small">{t("reader.quoteBad")}</p>
              )}
              <button type="button" className="btn btn-small" onClick={jump}>
                {t("source.jump")}
              </button>
            </Banner>
          ) : (
            <Banner tone="conflict" title={t("reader.outside")}>
              <p className="small">
                {t("reader.outsideNote", { start: range.start, end: range.end })}
              </p>
            </Banner>
          )}
        </div>
      )}

      <div className="cluster" style={{ marginBottom: "var(--space-3)" }}>
        <div className="segmented" role="group" aria-label={t("source.viewMode")}>
          <button type="button" aria-pressed={split} onClick={() => setSplit(true)}>
            {t("source.byParagraph")}
          </button>
          <button type="button" aria-pressed={!split} onClick={() => setSplit(false)}>
            {t("reader.asInCorpus")}
          </button>
        </div>
        <span className="small muted">{t("reader.unchangedNote")}</span>
      </div>

      {references.links.length > 0 && (
        <p className="small muted">{t("reader.referencesHint")}</p>
      )}
      {references.failed && (
        <p className="small">{t("reader.referencesFailed")} <button className="btn btn-small" onClick={references.retry}>{t("error.retry")}</button></p>
      )}
      {text.length === 0 ? (
        <Banner tone="unverified" title={t("reader.empty")}>
          <p className="small">{t("reader.emptyNote")}</p>
        </Banner>
      ) : (
        <div className={`law-text${split ? "" : " law-raw"}`} data-check={quoteOk === false ? "different" : undefined} lang="kk" translate="no">
          {blocks.map((b) => (
            <p key={b.from} className={`law-block law-${b.kind}`}>
              {pieces(b.from, b.to, hl, null).map((p) => {
                const piece = renderText(p.from, p.to);
                if (!p.mark) return <span key={p.from}>{piece}</span>;
                const first = firstMark;
                firstMark = false;
                return (
                  <mark
                    key={p.from}
                    className="hl"
                    ref={first ? (el) => void (markRef.current = el) : undefined}
                    tabIndex={first ? -1 : undefined}
                  >
                    {piece}
                  </mark>
                );
              })}
            </p>
          ))}
        </div>
      )}
      </div>
    </article>
  );
}
