import { useEffect, useState } from "react";
import { t } from "../i18n";
import { api, toErrorInfo } from "../api/client";
import type { ApiErrorInfo } from "../api/client";
import type { Article, ArticleSummary } from "../api/types";
import { useArticleLinks } from "../components/ArticleReferences";
import { Icon } from "../components/Icon";
import { SourceTags } from "../components/Source";
import { ErrorPanel } from "../components/Status";
import { formatDate, shortSnapshot } from "../lib/labels";
import { back, href, navigate, type Route } from "../lib/router";
import { useArticle, type ArticleState } from "../state/articles";
import { useHealth } from "../state/health";
import "./sourceCompare.css";

const PAGE = 12;
const subject = (title: string) => title.replace(/^\s*\d+(?:[-–]\d+)*[-–\s]*бап\s*[.:]?\s*/iu, "").trim();
const normalized = (title: string) => subject(title).normalize("NFC").toLocaleLowerCase("kk").replace(/\s+/g, " ");

function PendingArticle({ state, retry }: { state: ArticleState; retry: () => void }) {
  return state.state === "error"
    ? <ErrorPanel error={state.error} onRetry={retry} />
    : <p role="status" className="muted">{t("reader.loading")}</p>;
}

function ArticleCard({ article, label }: { article: Article; label: string }) {
  return (
    <section className="card compare-article" aria-label={label}>
      <p className="eyebrow">{label}</p>
      <h2 lang="kk" translate="no">{article.title || t("source.articleN", { n: article.article })}</h2>
      <p className="small compare-act-name" lang="ru" translate="no">{article.act_title_ru}</p>
      <details className="compare-act-details"><summary>{t("sourceCompare.actName")}</summary><p lang="ru" translate="no">{article.act_title_ru}</p></details>
      <code>{article.doc_id}</code>
      <SourceTags meta={article} showDates={false} />
      <dl className="source-dates">
        <div><dt>{t("reader.meta.from")}</dt><dd>{formatDate(article.valid_from)}</dd></div>
        <div><dt>{t("sourceCompare.until")}</dt><dd>{formatDate(article.valid_until)}</dd></div>
      </dl>
    </section>
  );
}

function Picker({ article, select }: { article: Article; select: (id: string) => void }) {
  const references = useArticleLinks(article);
  const [suggested, setSuggested] = useState<ArticleSummary[]>([]);
  const [input, setInput] = useState("");
  const [request, setRequest] = useState<{ query: string; offset: number }>();
  const [result, setResult] = useState<{ items: ArticleSummary[]; more: boolean }>();
  const [error, setError] = useState<ApiErrorInfo>();

  useEffect(() => {
    const title = subject(article.title);
    if (!title) return;
    const ctrl = new AbortController();
    const prefix = title.split(/\s+/).slice(0, 8).join(" ").slice(0, 140);
    api.catalog(prefix, 0, 100, ctrl.signal).then(({ items }) => {
      if (!ctrl.signal.aborted) setSuggested(items.filter((a) =>
        a.act_id !== article.act_id && normalized(a.title) === normalized(title)
      ));
    }, () => { /* A manual catalogue search remains available. */ });
    return () => ctrl.abort();
  }, [article]);

  useEffect(() => {
    if (!request) return;
    const ctrl = new AbortController();
    api.catalog(request.query, request.offset, PAGE + 1, ctrl.signal).then(({ items }) => {
      if (!ctrl.signal.aborted) setResult({
        items: items.slice(0, PAGE).filter((a) => a.doc_id !== article.doc_id), more: items.length > PAGE,
      });
    }, (e) => { if (!ctrl.signal.aborted) setError(toErrorInfo(e)); });
    return () => ctrl.abort();
  }, [article.doc_id, request]);

  const search = (query: string, offset = 0) => {
    setError(undefined);
    setResult(undefined);
    setRequest({ query, offset });
  };
  const links = Array.from(new Map(references.links.map(({ ref }) => [ref.target_doc_id, ref])).values())
    .filter((ref) => ref.target_doc_id !== article.doc_id).slice(0, 4);
  return (
    <section className="card compare-picker" aria-labelledby="choose-source">
      <h2 id="choose-source">{t("sourceCompare.choose")}</h2>
      <form role="search" onSubmit={(e) => { e.preventDefault(); search(input.trim()); }}>
        <label htmlFor="compare-query">{t("sourceCompare.query")}</label>
        <div className="compare-search">
          <input id="compare-query" type="search" className="input" value={input} maxLength={300}
            onChange={(e) => setInput(e.target.value)} autoComplete="off" />
          <button type="submit" className="btn btn-primary"><Icon name="search" /> {t("catalog.search")}</button>
        </div>
      </form>
      {!request && suggested.length > 0 && (
        <div><h3>{t("sourceCompare.sameTitle")}</h3><ul className="source-choices">
          {suggested.map((a) => <li key={a.doc_id}><button className="source-choice" onClick={() => select(a.doc_id)}>
            <strong lang="kk" translate="no">{a.title}</strong><span lang="ru" translate="no">{a.act_title_ru}</span><code>{a.doc_id}</code><SourceTags meta={a} showDates={false} />
          </button></li>)}
        </ul></div>
      )}
      {!request && links.length > 0 && (
        <div><h3>{t("sourceCompare.referenced")}</h3><ul className="source-choices">
          {links.map((ref) => <li key={ref.target_doc_id}><button className="source-choice" onClick={() => select(ref.target_doc_id)}>
            <strong lang="kk" translate="no">{ref.target_title}</strong><code>{ref.target_doc_id}</code>
          </button></li>)}
        </ul></div>
      )}
      {request && !result && !error && <p role="status">{t("catalog.searching")}</p>}
      {request && error && <ErrorPanel error={error} onRetry={() => search(request.query, request.offset)} />}
      {request && result && <>
        {result.items.length === 0 && <p role="status">{t("sourceCompare.none")}</p>}
        <ul className="source-choices">{result.items.map((a) => <li key={a.doc_id}>
          <button className="source-choice" onClick={() => select(a.doc_id)}>
            <strong lang="kk" translate="no">{a.title || t("source.articleN", { n: a.article })}</strong><span lang="ru" translate="no">{a.act_title_ru}</span>
            <code>{a.doc_id}</code><SourceTags meta={a} showDates={false} />
          </button>
        </li>)}</ul>
        {(request.offset > 0 || result.more) && <div className="cluster">
          {request.offset > 0 && <button className="btn" onClick={() => search(request.query, request.offset - PAGE)}>{t("sourceCompare.previous")}</button>}
          {result.more && <button className="btn" onClick={() => search(request.query, request.offset + PAGE)}>{t("sourceCompare.next")}</button>}
        </div>}
      </>}
    </section>
  );
}

function SourceTexts({ first, second }: { first: Article; second: Article }) {
  const [showSecond, setShowSecond] = useState(false);
  const both = [first, second];
  return (
    <section className="source-texts" aria-labelledby="compare-text-heading">
      <h2 id="compare-text-heading">{t("sourceCompare.texts")}</h2>
      {first.act_id !== second.act_id && normalized(first.title) === normalized(second.title) && (
        <p className="compare-note">{t("sourceCompare.sameTitleNote")}</p>
      )}
      {first.text.trim() && second.text.trim() && (
        <p className="compare-note">{first.text === second.text
          ? t("sourceCompare.identical")
          : t("sourceCompare.different")}</p>
      )}
      <div className="compare-switch" role="group" aria-label={t("sourceCompare.reading")}>
        {both.map((a, i) => <button type="button" key={a.doc_id} className="btn" aria-pressed={showSecond === Boolean(i)}
          onClick={() => setShowSecond(Boolean(i))}>{i ? t("sourceCompare.secondShort") : t("sourceCompare.firstShort")} · {t("source.articleN", { n: a.article })}</button>)}
      </div>
      <div className="source-columns">{both.map((a, i) => (
        <section className="source-original" data-visible={showSecond === Boolean(i)} key={a.doc_id} aria-label={t("sourceCompare.original", { id: a.doc_id })}>
          <h3 lang="kk" translate="no">{a.title || t("source.articleN", { n: a.article })}</h3>
          <a href={href(`/source/${a.doc_id}`, { from: "comparison", parent: first.doc_id, peer: second.doc_id })}>
            {t("sourceCompare.openReader")} <code>{a.doc_id}</code>
          </a>
          {a.text.trim() ? <div className="original-verbatim" data-source-text={a.doc_id} lang="kk" translate="no">{a.text}</div>
            : <p className="muted">{t("sourceCompare.noText")}</p>}
        </section>
      ))}</div>
    </section>
  );
}

function SecondArticle({ first, docId, clear }: { first: Article; docId: string; clear: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const state = useArticle(docId, attempt);
  return <>
    <div className="source-columns selected-sources">
      <ArticleCard article={first} label={t("sourceCompare.first")} />
      {state.state === "done" ? <ArticleCard article={state.article} label={t("sourceCompare.second")} />
        : <div className="card"><h2>{t("sourceCompare.second")}</h2><code>{docId}</code><PendingArticle state={state} retry={() => setAttempt((n) => n + 1)} /></div>}
    </div>
    <button type="button" className="btn change-selected" onClick={clear}>{t("sourceCompare.change")}</button>
    {state.state === "done" && <SourceTexts first={first} second={state.article} />}
  </>;
}

export function SourceComparePage({ route }: { route: Route }) {
  const id = route.path[1]!;
  const [attempt, setAttempt] = useState(0);
  const state = useArticle(id, attempt);
  const health = useHealth();
  const params = Object.fromEntries(route.params);
  const peer = route.params.get("with");
  const readerUrl = href(`/source/${id}`, { ...params, with: null });
  const select = (other: string | null) => navigate(href(`/source/${id}/compare`, { ...params, with: other }), { replace: true });
  return <div className="page source-comparison">
    <div className="toolbar"><button type="button" className="btn" onClick={() => back(readerUrl)}>
      <Icon name="back" /> {t("sourceCompare.back")}
    </button></div>
    <h1 data-page-heading tabIndex={-1}>{t("title.sourceCompare")}</h1>
    <p className="small muted">{t("sourceCompare.datesFrom")}
      {(health.state === "ready" || health.state === "degraded") && health.snapshot && <> {t("sourceCompare.snapshot")} <code title={health.snapshot}>{shortSnapshot(health.snapshot)}</code>.</>}
    </p>
    {state.state === "done" ? (peer && peer !== id
      ? <SecondArticle key={peer} first={state.article} docId={peer} clear={() => select(null)} />
      : <div className="source-columns"><ArticleCard article={state.article} label={t("sourceCompare.first")} />
          <Picker article={state.article} select={select} /></div>)
      : <PendingArticle state={state} retry={() => setAttempt((n) => n + 1)} />}
  </div>;
}
