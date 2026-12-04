import "./CaseSource.css";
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
      label: "Тұжырымға оралу",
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
      label: "Өтінішке оралу",
      fallback: href(`/case/${caseId}/letter`, { v }),
      expected: data?.claims[Number(claim)]?.evidence[Number(ev)],
      snapshot: data?.snapshot,
    };
  }
  if (kind === "found" && parts.length >= 3) {
    return { label: "Жауапқа оралу", fallback: href(`/case/${parts[1]}`, { v: parts[2] }) };
  }
  if (kind === "report" && parts.length >= 3) {
    return { label: "Анықтамаға оралу", fallback: href(`/case/${parts[1]}/report`, { v: parts[2] }) };
  }
  if (kind === "audit" && parts.length >= 3) return { label: "Тексеруге оралу", fallback: href(`/case/${parts[1]}/audit`, { v: parts[2] }) };
  if (kind === "lab") return { label: "Зертханаға оралу", fallback: href("/lab") };
  if (kind === "four") return { label: "Төрт сынаққа оралу", fallback: href("/lab/four-trials", {series: parts[1], case: parts[2]}) };
  // "jury" is the archived D-057 answer; "jury.<pair>" is a pair chosen in the protocol.
  if (kind === "jury") return { label: "Бақылау хаттамасына оралу", fallback: href("/lab/jury", { id: parts[1] }) };
  if (kind === "pairs") return { label: "Сұрақтар жұбына оралу", fallback: href("/lab/pairs", { id: parts[1] }) };
  if (kind === "search") return { label: "Іздеу нәтижесіне оралу", fallback: href("/catalog", { tab: "text" }) };
  return { label: "Каталогқа оралу", fallback: href("/catalog") };
}

export function ReaderPage({ route }: { route: Route }) {
  const docId = route.path[1] ?? "";
  const [attempt, setAttempt] = useState(0);
  const state = useArticle(docId, attempt);
  const parent = route.params.get("parent");
  const from = route.params.get("from") === "reference" && parent
    ? { label: "Сілтеме берілген бапқа оралу", fallback: href(`/source/${parent}`, { s: route.params.get("ps"), e: route.params.get("pe") }) }
    : route.params.get("from") === "comparison" && parent
    ? { label: "Салыстыруға оралу", fallback: href(`/source/${parent}/compare`, { with: route.params.get("peer") }) }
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
            Басқа баппен салыстыру
          </a>
        )}
        {loaded && (state.article.text ?? "").length > 0 && (
          <button
            type="button"
            className="btn"
            aria-expanded={checking}
            aria-controls={checking ? "incoming-quote" : undefined}
            onClick={() => setChecking((v) => !v)}
          >
            Келтірілген дәйексөзді тексеру
          </button>
        )}
      </div>
      {state.state === "loading" && (
        <div role="status" className="cluster">
          <span className="spinner" aria-hidden="true" /> Бап жүктелуде…
        </div>
      )}
      {state.state === "error" &&
        (state.error.kind === "not_found" ? (
          <>
            <h1 tabIndex={-1} data-page-heading>
              Бап табылмады
            </h1>
            <p>
              Корпуста <code>{docId}</code> идентификаторы бар бап жоқ.
            </p>
          </>
        ) : (
          <>
            <h1 tabIndex={-1} data-page-heading>
              Бапты ашу мүмкін болмады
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
      <p className="eyebrow" lang="ru">
        {article.act_title_ru}
      </p>
      <h1 id="reader-title" tabIndex={-1} data-page-heading>
        {article.title || `${article.article}-бап`}
      </h1>
      <div className="cluster" style={{ marginBottom: "var(--space-4)" }}>
        <SourceTags meta={article} />
      </div>

      </div>
      <aside className="reader-meta" aria-label="Баптың деректері">
      <details open className="disclosure">
        <summary>Дереккөз туралы толық мәлімет</summary>
        <dl className="meta" style={{ marginTop: "var(--space-3)" }}>
          <dt>Акт</dt>
          <dd lang="ru">{article.act_title_ru}</dd>
          <dt>Акт ID</dt>
          <dd>
            <code>{article.act_id}</code>
          </dd>
          <dt>Бап</dt>
          <dd>{article.article}</dd>
          <dt>Құжат ID</dt>
          <dd>
            <code>{article.doc_id}</code>
          </dd>
          <dt>Актінің мәртебесі</dt>
          <dd>{actStatus(article.act_status)}</dd>
          <dt>Баптың күйі</dt>
          <dd>{article.repealed_article ? "Бап алып тасталған" : "Бап алып тасталмаған"}</dd>
          <dt>Күшіне енген күні</dt>
          <dd>{formatDate(article.valid_from)}</dd>
          <dt>Қолданылуы аяқталған күні</dt>
          <dd>{article.valid_until ? formatDate(article.valid_until) : "көрсетілмеген"}</dd>
          <dt>Мәтін ұзындығы</dt>
          <dd>{codePointLength(text).toLocaleString("ru-RU")} таңба</dd>
          <dt>Корпус нұсқасы</dt>
          <dd>
            <code title={snapshot}>{shortSnapshot(snapshot)}</code>
          </dd>
        </dl>
        <p className="small muted" style={{ marginTop: "var(--space-3)", marginBottom: 0 }}>
          Күндер актінің метадеректерінен алынған. Олар әр тармақтың барлық редакциясын көрсетпейді.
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
            <Banner tone={quoteOk === false ? "conflict" : "neutral"} title={fromCheck ? "Тексеру көрсеткен үзінді" : "Белгіленген үзінді"}>
              <p className="small">
                {fromCheck ? "Келтірілген дәйексөзді тексеру тапқан аралық" : "Сервер көрсеткен аралық"}: {range.start}–{range.end}{" "}
                (Unicode таңбалары). Төменде түпнұсқа мәтін өзгертілмей көрсетілген.
              </p>
              {quoteOk === true && <p className="small">Тұжырымдағы дәйексөз осы аралықпен дәл сәйкес келеді.</p>}
              {quoteOk === false && (
                <p className="small">Назар аударыңыз: тұжырымдағы дәйексөздің құжаты, аралығы немесе мәтіні сәйкес келмейді.</p>
              )}
              <button type="button" className="btn btn-small" onClick={jump}>
                Үзіндіге өту
              </button>
            </Banner>
          ) : (
            <Banner tone="conflict" title="Аралық мәтіннен тыс">
              <p className="small">
                Көрсетілген {range.start}–{range.end} аралығы бұл баптың мәтініне сыймайды. Бап толық көрсетілді, бірақ үзінді
                белгіленбеді.
              </p>
            </Banner>
          )}
        </div>
      )}

      <div className="cluster" style={{ marginBottom: "var(--space-3)" }}>
        <div className="segmented" role="group" aria-label="Мәтінді көрсету тәсілі">
          <button type="button" aria-pressed={split} onClick={() => setSplit(true)}>
            Тармақтарға бөліп
          </button>
          <button type="button" aria-pressed={!split} onClick={() => setSplit(false)}>
            Бір жолмен, корпустағыдай
          </button>
        </div>
        <span className="small muted">Мәтін өзгертілмейді: тек тармақтар жаңа жолдан басталады.</span>
      </div>

      {references.links.length > 0 && (
        <p className="small muted">Мәтіндегі сілтемені басып, осы актінің тиісті бабын ашыңыз.</p>
      )}
      {references.failed && (
        <p className="small">Бапаралық сілтемелер жүктелмеді. <button className="btn btn-small" onClick={references.retry}>Қайталау</button></p>
      )}
      {text.length === 0 ? (
        <Banner tone="unverified" title="Мәтін бос">
          <p className="small">Бұл жазбаның мәтіні корпуста бос. Одан дәйексөз алынбайды.</p>
        </Banner>
      ) : (
        <div className={`law-text${split ? "" : " law-raw"}`} data-check={quoteOk === false ? "different" : undefined} lang="kk">
          {blocks.map((b) => (
            <p key={b.from} className={`law-block law-${b.kind}`}>
              {pieces(b.from, b.to, hl, null).map((p) => {
                const t = renderText(p.from, p.to);
                if (!p.mark) return <span key={p.from}>{t}</span>;
                const first = firstMark;
                firstMark = false;
                return (
                  <mark
                    key={p.from}
                    className="hl"
                    ref={first ? (el) => void (markRef.current = el) : undefined}
                    tabIndex={first ? -1 : undefined}
                  >
                    {t}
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
