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
        <h2 id="incoming-quote-title">Келтірілген дәйексөзді тексеру</h2>
        <button type="button" className="btn btn-ghost btn-small" onClick={onClose}>
          Жабу
        </button>
      </div>
      <p className="small">
        Хатта немесе жауапта «заңнан» деп келтірілген сөйлемді ғана қойыңыз. Дәлел оны осы баптың корпустағы түпнұсқа мәтінімен
        таңбама-таңба салыстырады.
      </p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <div className="field">
        <label htmlFor="incoming-quote-text">Келтірілген мәтін</label>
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
        <p id="incoming-quote-privacy" className="hint">
          Мәтін тек осы браузерде салыстырылады: серверге, сілтемеге, іс тарихына және модельге жіберілмейді. Беттен шыққанда
          өшеді. Ctrl+Enter да тексереді.
        </p>
        </div>
        <div className="cluster">
          <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>
            Тексеру
          </button>
          {(draft || result) && (
            <button type="button" className="btn" onClick={clear}>
              Тазалау
            </button>
          )}
        </div>
      </form>

      {stale && (
        <p className="small incoming-stale" role="note">
          Өріс өзгертілді: төмендегі нәтиже алдыңғы мәтінге қатысты. Қайта тексеріңіз.
        </p>
      )}
      {result && result.kind !== "empty" && (
        <Result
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
        ? { tone: "conditional", title: "Сөзбе-сөз бар, бірақ сөздің ішінен кесілген" }
        : { tone: "supported", title: "Сөзбе-сөз сәйкес" };
    case "spacing":
      return { tone: "neutral", title: "Тек бос орындар мен жол ауыстыру ерекшеленеді" };
    case "close":
      return { tone: "conflict", title: "Ұқсас үзінді бар, бірақ мәтін өзгеше" };
    case "ambiguous":
      return { tone: "unverified", title: "Сенімді салыстыру мүмкін емес" };
    case "none":
      return { tone: "missing", title: "Бұл бапта ұқсас үзінді табылмады" };
  }
}

function Result({
  result,
  article,
  snapshot,
  chosen,
  onChoose,
  rangeHref,
  headRef,
}: {
  result: Exclude<QuoteCheck, { kind: "empty" }>;
  article: Article;
  snapshot: string;
  chosen: number;
  onChoose: (i: number) => void;
  rangeHref: (start: number, end: number) => string;
  headRef: RefObject<HTMLHeadingElement | null>;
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
          <figcaption className="small muted">Түпнұсқадағы мәтін</figcaption>
          <blockquote lang="kk">{place.text}</blockquote>
        </figure>
      )}

      {place && result.kind === "exact" && (place.startWord || place.endWord) && <CutWords place={place} />}

      {place && <SourceFacts article={article} snapshot={snapshot} place={place} rangeHref={rangeHref} />}

      {result.kind === "ambiguous" && (
        <ol className="incoming-places">
          {result.candidates.map((c, i) => (
            <li key={c.from}>
              <Context place={c} />
              <a className="btn btn-small" href={rangeHref(c.start, c.end)} onClick={follow}>
                {i + 1}-үзіндіні түпнұсқадан ашу · {c.start}–{c.end}
              </a>
            </li>
          ))}
        </ol>
      )}

      <p className="small muted">
        Салыстыру тек осы баптың корпустағы мәтінін сипаттайды (<code>{article.doc_id}</code>, корпус нұсқасы{" "}
        <code title={snapshot}>{shortSnapshot(snapshot)}</code>). Бұл құқықтық қорытынды емес: түпнұсқаны өзіңіз оқып шығыңыз.
      </p>
    </div>
  );
}

function Explanation({ result }: { result: Exclude<QuoteCheck, { kind: "empty" }> }) {
  switch (result.kind) {
    case "exact":
      return (
        <p className="small">
          Келтірілген мәтін бапта дәл осы түрде бар.
          {result.total > 1 && ` Ол бапта ${result.total} жерде кездеседі: қажетті орынды таңдаңыз.`}
        </p>
      );
    case "spacing":
      return (
        <p className="small">
          Әріптер, сандар мен тыныс белгілері түпнұсқамен бірдей. Айырмашылық тек бос орындарда немесе жол ауыстыруда, сондықтан
          бұл сөзбе-сөз сәйкестік деп белгіленбейді. Төменде түпнұсқа мәтін мен оның нақты аралығы көрсетілген.
          {result.total > 1 && ` Мұндай үзінді бапта ${result.total} жерде бар: қажетті орынды таңдаңыз.`}
        </p>
      );
    case "close":
      return (
        <p className="small">
          Бапта ең жақын үзінді табылды, бірақ ол келтірілген мәтіннен {result.comparison.changes.length} жерде ерекшеленеді.
          Төменде екеуі қатар көрсетілген, айырмашылықтар тізімделген.
          {result.found.length > 1 && ` Бұл үзінді бапта ${result.found.length} жерде бірдей кездеседі: қажетті орынды таңдаңыз.`}
        </p>
      );
    case "ambiguous":
      return (
        <p className="small">
          Бапта келтірілген мәтінге бірдей ұқсайтын бірнеше түрлі үзінді бар, сондықтан Дәлел олардың біреуін таңдамайды.
          Төмендегі орындарды ашып, өзіңіз салыстырыңыз.
        </p>
      );
    case "none":
      return result.short ? (
        <p className="small">
          Келтірілген мәтін бұл бапта сөзбе-сөз жоқ. Мәтін үш сөзден қысқа болғандықтан, ұқсас үзінді ізделмеді.
        </p>
      ) : (
        <p className="small">
          Келтірілген мәтін бұл бапта жоқ, оған сенімді түрде ұқсайтын үзінді де табылмады. Сөйлем басқа бапта не басқа құжатта
          болуы мүмкін: Дәлел тек осы бапты тексерді. Бапты өзіңіз толық оқып шығыңыз.
        </p>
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
      <legend>{kind === "close" ? "Ұқсас үзінді тұрған орындар" : "Бапта табылған орындар"}</legend>
      {places.map((p, i) => (
        <label key={p.from} className={i === chosen ? "is-chosen" : undefined}>
          <input type="radio" name="incoming-place" checked={i === chosen} onChange={() => onChoose(i)} />
          <span className="incoming-place-text">
            <strong>
              {i + 1}-орын · {p.start}–{p.end}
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
    <p className="small incoming-cut" role="note">
      Назар аударыңыз: үзіндінің шеті бапта сөздің ішіне түседі.
      {place.startWord && ` Басындағы толық сөз: «${place.startWord}».`}
      {place.endWord && ` Соңындағы толық сөз: «${place.endWord}».`}
    </p>
  );
}

function SourceFacts({
  article,
  snapshot,
  place,
  rangeHref,
}: {
  article: Article;
  snapshot: string;
  place: Located;
  rangeHref: (start: number, end: number) => string;
}) {
  return (
    <div className="incoming-facts">
      <dl className="meta">
        <dt>Дереккөз</dt>
        <dd>
          {article.title || `${article.article}-бап`} · <code>{article.doc_id}</code>
        </dd>
        <dt>Аралық</dt>
        <dd>
          {place.start}–{place.end} (Unicode таңбалары; басы кіреді, соңы кірмейді)
        </dd>
        <dt>Мәртебесі</dt>
        <dd>
          <SourceTags meta={article} />
        </dd>
        <dt>Корпус нұсқасы</dt>
        <dd>
          <code title={snapshot}>{shortSnapshot(snapshot)}</code>
        </dd>
      </dl>
      <a className="btn btn-small" href={rangeHref(place.start, place.end)} onClick={follow}>
        <Icon name="open" size={16} />
        Түпнұсқадан осы аралықты ашу
      </a>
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
          <h4 id="incoming-quote-side">Сіз қойған мәтін</h4>
          <p lang="kk" className="incoming-side">
            <Marked segments={changes.quote} only="quote" />
          </p>
        </section>
        <section aria-labelledby="incoming-source-side">
          <h4 id="incoming-source-side">
            Баптағы ең жақын үзінді · {place.start}–{place.end}
          </h4>
          <p lang="kk" className="incoming-side">
            <Marked segments={changes.source} only="source" />
          </p>
        </section>
      </div>
      <section aria-labelledby="incoming-changes-title">
        <h4 id="incoming-changes-title">Айырмашылықтар ({changes.changes.length})</h4>
        <ol className="incoming-changes">
          {changes.changes.map((c, i) => (
            <li key={i}>
              <span className="incoming-pair">
                <span className="incoming-label">Бапта:</span>{" "}
                {c.source ? <span lang="kk">«{c.sourceParts ? <Marked segments={c.sourceParts} only="source" /> : c.source}»</span> : <em>жоқ</em>}
              </span>
              <span className="incoming-pair">
                <span className="incoming-label">Келтірілген мәтінде:</span>{" "}
                {c.quote ? <span lang="kk">«{c.quoteParts ? <Marked segments={c.quoteParts} only="quote" /> : c.quote}»</span> : <em>жоқ</em>}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
