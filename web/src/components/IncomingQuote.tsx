import { t, useLang } from "../i18n";
import "./IncomingQuote.css";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import type { Article } from "../api/types";
import { checkQuote, LIMITS, type Change, type Located, type QuoteCheck, type Segment } from "../lib/quoteCheck";
import { shortSnapshot } from "../lib/labels";
import { navigate } from "../lib/router";
import { SourceTags } from "./Source";
import { Icon } from "./Icon";

// "Келтірілген дәйексөзді тексеру": a phrase someone else attributed to the law, checked
// against the article open in the reader. The phrase lives only in this component's state:
// it is not sent to the server, not written to the URL, history, session or case.

type Tone = "supported" | "conditional" | "conflict" | "unverified" | "missing" | "neutral";

export function IncomingQuote({
  article,
  snapshot,
  rangeHref,
  onClose,
}: {
  article: Article;
  snapshot: string;
  /** Link to a half-open code point range of this article (doc_id and numbers only). */
  rangeHref: (start: number, end: number) => string;
  onClose: () => void;
}) {
  useLang();
  const [draft, setDraft] = useState("");
  const [result, setResult] = useState<QuoteCheck | null>(null);
  const [chosen, setChosen] = useState(0);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const text = article.text ?? "";

  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  useEffect(() => {
    if (result && result.kind !== "empty") headRef.current?.focus();
  }, [result]);

  const run = () => {
    setResult(checkQuote(text, draft));
    setChosen(0);
  };
  const clear = () => {
    setDraft("");
    setResult(null);
    areaRef.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      run();
    }
  };
  const stale = result !== null && result.kind !== "empty" && draft.trim() !== result.quote;

  return (
    <section className="incoming-quote" id="incoming-quote" aria-labelledby="incoming-quote-title">
      <div className="incoming-head">
        <h2 id="incoming-quote-title">{t("incoming.open")}</h2>
        <button type="button" className="btn btn-ghost btn-small" onClick={onClose}>{t("incoming.close")}</button>
      </div>
      <p className="small">{t("incoming.intro")}</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <div className="field">
        <label htmlFor="incoming-quote-text">{t("incoming.input")}</label>
        <textarea
          id="incoming-quote-text"
          ref={areaRef}
          className="textarea"
          rows={4}
          value={draft}
          maxLength={LIMITS.quote}
          lang="kk"
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          aria-describedby="incoming-quote-privacy"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
        />
        <p id="incoming-quote-privacy" className="hint">{t("incoming.privacy")}</p>
        </div>
        <div className="cluster">
          <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>{t("incoming.check")}</button>
          {(draft || result) && (
            <button type="button" className="btn" onClick={clear}>{t("incoming.clear")}</button>
          )}
        </div>
      </form>

      {stale && (
        <p className="small incoming-stale" role="note">{t("incoming.stale")}</p>
      )}
      {result && result.kind !== "empty" && (
        <QuoteResult
          result={result}
          article={article}
          snapshot={snapshot}
          chosen={chosen}
          onChoose={setChosen}
          rangeHref={rangeHref}
          headRef={headRef}
        />
      )}
    </section>
  );
}

function verdict(result: Exclude<QuoteCheck, { kind: "empty" }>): { tone: Tone; title: string } {
  switch (result.kind) {
    case "exact":
      return result.found.some((f) => f.startWord || f.endWord)
        ? { tone: "conditional", title: t("incoming.cut") }
        : { tone: "supported", title: t("incoming.exact") };
    case "spacing":
      return { tone: "neutral", title: t("incoming.whitespace") };
    case "close":
      return { tone: "conflict", title: t("incoming.similar") };
    case "ambiguous":
      return { tone: "unverified", title: t("incoming.ambiguous") };
    case "none":
      return { tone: "missing", title: t("incoming.missing") };
  }
}

export function QuoteResult({
  result,
  article,
  snapshot,
  chosen,
  onChoose,
  rangeHref,
  headRef,
  separateTab = false,
}: {
  result: Exclude<QuoteCheck, { kind: "empty" }>;
  article: Article;
  snapshot: string;
  chosen: number;
  onChoose: (i: number) => void;
  rangeHref: (start: number, end: number) => string;
  headRef?: RefObject<HTMLHeadingElement | null>;
  separateTab?: boolean;
}) {
  const { tone, title } = verdict(result);
  const places = "found" in result ? result.found : [];
  const place = places[Math.min(chosen, places.length - 1)];
  return (
    <div className="incoming-result stack" data-verdict={result.kind}>
      <div className={`banner tone-${tone}`}>
        <h3 className="banner-title" ref={headRef} tabIndex={-1}>
          <Icon name={tone} />
          <span>{title}</span>
        </h3>
        <Explanation result={result} />
      </div>

      {places.length > 1 && <Places places={places} chosen={chosen} onChoose={onChoose} kind={result.kind} />}

      {result.kind === "close" && place && <SideBySide place={place} changes={result.comparison} />}

      {place && result.kind !== "close" && (
        <figure className="incoming-source">
          <figcaption className="small muted">{t("incoming.original")}</figcaption>
          <blockquote lang="kk">{place.text}</blockquote>
        </figure>
      )}

      {place && result.kind === "exact" && (place.startWord || place.endWord) && <CutWords place={place} />}

      {place && <SourceFacts article={article} snapshot={snapshot} place={place} rangeHref={rangeHref} separateTab={separateTab} />}

      {result.kind === "ambiguous" && (
        <ol className="incoming-places">
          {result.candidates.map((c, i) => (
            <li key={c.from}>
              <Context place={c} />
              <a className="btn btn-small" href={rangeHref(c.start, c.end)} target={separateTab ? "_blank" : undefined} rel={separateTab ? "noopener" : undefined} onClick={separateTab ? undefined : follow}>
                {t("incoming.candidate", {n: i + 1})} · {c.start}–{c.end}
              </a>
            </li>
          ))}
        </ol>
      )}

      <p className="small muted">{t("incoming.scope")}<code>{article.doc_id}</code>{t("incoming.snapshot")}{" "}
        <code title={snapshot}>{shortSnapshot(snapshot)}</code>{t("incoming.scopeEnd")}</p>
    </div>
  );
}

function Explanation({ result }: { result: Exclude<QuoteCheck, { kind: "empty" }> }) {
  switch (result.kind) {
    case "exact":
      return (
        <p className="small">{t("incoming.exactDetail")}{result.total > 1 && " "+t("incoming.locations", {n: result.total})}
        </p>
      );
    case "spacing":
      return (
        <p className="small">{t("incoming.spaceDetail")}{result.total > 1 && " "+t("incoming.locations", {n: result.total})}
        </p>
      );
    case "close":
      return (
        <p className="small">{t("incoming.countDiff", {n: result.comparison.changes.length})}{result.found.length > 1 && " "+t("incoming.locations", {n: result.found.length})}
        </p>
      );
    case "ambiguous":
      return (
        <p className="small">{t("incoming.ambiguousDetail")}</p>
      );
    case "none":
      return result.short ? (
        <p className="small">{t("incoming.tooShort")}</p>
      ) : (
        <p className="small">{t("incoming.missingDetail")}</p>
      );
  }
}

function follow(e: MouseEvent<HTMLAnchorElement>) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  // Replace, not push: "back" still leaves the article for where the reader came from.
  navigate(e.currentTarget.getAttribute("href")!, { replace: true });
}

function Context({ place }: { place: Located }) {
  return (
    <p className="incoming-context" lang="kk">
      {place.beforeCut && "… "}
      {place.before}
      <mark className="incoming-at">{place.text}</mark>
      {place.after}
      {place.afterCut && " …"}
    </p>
  );
}

function Places({
  places,
  chosen,
  onChoose,
  kind,
}: {
  places: Located[];
  chosen: number;
  onChoose: (i: number) => void;
  kind: QuoteCheck["kind"];
}) {
  return (
    <fieldset className="incoming-places">
      <legend>{kind === "close" ? t("incoming.candidates") : t("incoming.found")}</legend>
      {places.map((p, i) => (
        <label key={p.from} className={i === chosen ? "is-chosen" : undefined}>
          <input type="radio" name="incoming-place" checked={i === chosen} onChange={() => onChoose(i)} />
          <span className="incoming-place-text">
            <strong>
              {t("incoming.position", {n: i + 1})} {p.start}–{p.end}
            </strong>
            <Context place={p} />
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function CutWords({ place }: { place: Located }) {
  return (
    <p className="small incoming-cut" role="note">{t("incoming.boundary")}{place.startWord && " "+t("incoming.startWord", {word: place.startWord})}
      {place.endWord && " "+t("incoming.endWord", {word: place.endWord})}
    </p>
  );
}

function SourceFacts({
  article,
  snapshot,
  place,
  rangeHref,
  separateTab,
}: {
  article: Article;
  snapshot: string;
  place: Located;
  separateTab: boolean;
  rangeHref: (start: number, end: number) => string;
}) {
  return (
    <div className="incoming-facts">
      <dl className="meta">
        <dt>{t("incoming.source")}</dt>
        <dd>
          {article.title || t("jury.article", {n: article.article})} · <code>{article.doc_id}</code>
        </dd>
        <dt>{t("incoming.range")}</dt>
        <dd>
          {place.start}–{place.end} {t("incoming.rangeUnits")}</dd>
        <dt>{t("incoming.status")}</dt>
        <dd>
          <SourceTags meta={article} />
        </dd>
        <dt>{t("incoming.corpus")}</dt>
        <dd>
          <code title={snapshot}>{shortSnapshot(snapshot)}</code>
        </dd>
      </dl>
      <a className="btn btn-small" href={rangeHref(place.start, place.end)} target={separateTab ? "_blank" : undefined} rel={separateTab ? "noopener" : undefined} onClick={separateTab ? undefined : follow}>
        <Icon name="open" size={16} />{t("incoming.openRange")}</a>
    </div>
  );
}

function Marked({ segments, only }: { segments: Segment[]; only: "quote" | "source" }) {
  return (
    <>
      {segments.map((s, i) =>
        s.changed ? (
          <mark key={i} className={`incoming-only-${only}`}>
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}

function SideBySide({ place, changes }: { place: Located; changes: { source: Segment[]; quote: Segment[]; changes: Change[] } }) {
  return (
    <>
      <div className="incoming-compare">
        <section aria-labelledby="incoming-quote-side">
          <h4 id="incoming-quote-side">{t("incoming.pasted")}</h4>
          <p lang="kk" className="incoming-side">
            <Marked segments={changes.quote} only="quote" />
          </p>
        </section>
        <section aria-labelledby="incoming-source-side">
          <h4 id="incoming-source-side">{t("incoming.closest")} {place.start}–{place.end}
          </h4>
          <p lang="kk" className="incoming-side">
            <Marked segments={changes.source} only="source" />
          </p>
        </section>
      </div>
      <section aria-labelledby="incoming-changes-title">
        <h4 id="incoming-changes-title">{t("incoming.differences")}{changes.changes.length})</h4>
        <ol className="incoming-changes">
          {changes.changes.map((c, i) => (
            <li key={i}>
              <span className="incoming-pair">
                <span className="incoming-label">{t("incoming.inArticle")}</span>{" "}
                {c.source ? <span lang="kk">«{c.sourceParts ? <Marked segments={c.sourceParts} only="source" /> : c.source}»</span> : <em>{t("incoming.none")}</em>}
              </span>
              <span className="incoming-pair">
                <span className="incoming-label">{t("incoming.inQuote")}</span>{" "}
                {c.quote ? <span lang="kk">«{c.quoteParts ? <Marked segments={c.quoteParts} only="quote" /> : c.quote}»</span> : <em>{t("incoming.none")}</em>}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
