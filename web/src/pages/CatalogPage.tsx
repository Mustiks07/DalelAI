import { useEffect, useId, useState } from "react";
import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { ArticleSummary, Passage } from "../api/types";
import { href, navigate, type Route } from "../lib/router";
import { PassageItem, SourceTags, sourceHref } from "../components/Source";
import { ErrorPanel } from "../components/Status";
import { Icon } from "../components/Icon";

const PAGE = 20;
const TEXT_LIMIT = 20;

type Tab = "acts" | "text";

export function CatalogPage({ route }: { route: Route }) {
  const tab: Tab = route.params.get("tab") === "text" ? "text" : "acts";
  const q = route.params.get("q") ?? "";
  const id = useId();
  const [input, setInput] = useState(q);
  useEffect(() => setInput(q), [q, tab]);

  const go = (next: { tab?: Tab; q?: string }) =>
    navigate(href("/catalog", { tab: (next.tab ?? tab) === "text" ? "text" : null, q: next.q ?? q }), { replace: true });

  return (
    <div className="page">
      <p className="eyebrow">Дереккөздер</p>
      <h1 tabIndex={-1} data-page-heading>
        Заңдар каталогы
      </h1>
      <p className="lead">
        Корпустағы актілер мен баптарды тіл моделінсіз-ақ ашуға болады. Әр бап түпнұсқа мәтінімен, мәртебесімен және
        күндерімен көрсетіледі.
      </p>

      <div className="segmented" role="tablist" aria-label="Іздеу түрі" style={{ marginBottom: "var(--space-4)" }}>
        <button type="button" role="tab" aria-selected={tab === "acts"} aria-controls={`${id}-panel`} onClick={() => go({ tab: "acts" })}>
          Актілер мен баптар
        </button>
        <button type="button" role="tab" aria-selected={tab === "text"} aria-controls={`${id}-panel`} onClick={() => go({ tab: "text" })}>
          Мәтін ішінен іздеу
        </button>
      </div>

      <form
        className="card"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go({ q: input.trim() });
        }}
      >
        <div className="field">
          <label htmlFor={`${id}-q`}>
            {tab === "acts" ? "Акт атауы, бап нөмірі немесе тақырыбы" : "Заң мәтінінен іздейтін сөздер немесе сұрақ"}
          </label>
          <div className="cluster" style={{ flexWrap: "nowrap" }}>
            <input
              id={`${id}-q`}
              className="input"
              type="search"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={tab === "acts" ? "Мысалы: Еңбек кодексі 85 немесе неке" : "Мысалы: мереке күндеріндегі жұмысқа ақы төлеу"}
              autoComplete="off"
            />
            <button type="submit" className="btn btn-primary">
              <Icon name="search" />
              <span>Іздеу</span>
            </button>
          </div>
          <span className="hint">
            {tab === "acts"
              ? "Бос сұрау барлық баптарды тізіммен көрсетеді."
              : "Бұл — жақсартылған іздеу (C) нәтижесі: жауап құрастырылмайды, тек үзінділер көрсетіледі."}
          </span>
        </div>
      </form>

      <div id={`${id}-panel`} role="tabpanel" style={{ marginTop: "var(--space-5)" }}>
        {tab === "acts" ? <ActList key={q} q={q} /> : <TextSearch key={q} q={q} />}
      </div>
    </div>
  );
}

// Loaded pages survive a visit to an article and back.
const listCache = new Map<string, { items: ArticleSummary[]; state: "done" | "end" }>();

function ActList({ q }: { q: string }) {
  const cached = listCache.get(q);
  const [items, setItems] = useState<ArticleSummary[]>(cached?.items ?? []);
  const [state, setState] = useState<"loading" | "more" | "done" | "end" | "error">(cached?.state ?? "loading");
  const [error, setError] = useState<ApiErrorInfo | null>(null);

  const load = (offset: number) => {
    setState(offset === 0 ? "loading" : "more");
    api.catalog(q, offset, PAGE).then(
      (page) => {
        const next = offset === 0 ? page.items : [...items.slice(0, offset), ...page.items];
        // The last incomplete page ends the listing.
        const end = page.items.length < PAGE ? "end" : "done";
        setItems(next);
        setState(end);
        listCache.set(q, { items: next, state: end });
      },
      (e) => {
        setError(toErrorInfo(e));
        setState("error");
      },
    );
  };

  useEffect(() => {
    if (!cached) load(0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section aria-label="Каталог нәтижелері" aria-busy={state === "loading" || state === "more"}>
      {state === "loading" && (
        <p role="status" className="cluster">
          <span className="spinner" aria-hidden="true" /> Каталог жүктелуде…
        </p>
      )}
      {state === "error" && error && <ErrorPanel error={error} onRetry={() => load(items.length)} />}
      {state !== "loading" && items.length === 0 && state !== "error" && (
        <p role="status">{q ? `«${q}» бойынша бап табылмады.` : "Каталог бос."}</p>
      )}
      {items.length > 0 && (
        <>
          <p className="small muted" role="status">
            Көрсетілген бап: {items.length}
            {state === "end" ? " — тізім соңы" : ""}
          </p>
          <ul className="result-list">
            {items.map((a) => (
              <li key={a.doc_id} className="result">
                <p className="result-title">
                  <a href={sourceHref({ docId: a.doc_id, from: "catalog" })}>{a.title || `${a.article}-бап`}</a>
                </p>
                <p className="small" style={{ margin: "0 0 var(--space-2)" }} lang="ru">
                  {a.act_title_ru}
                </p>
                <div className="cluster small">
                  <code>{a.doc_id}</code>
                  <SourceTags meta={a} />
                </div>
              </li>
            ))}
          </ul>
          <div className="cluster" style={{ marginTop: "var(--space-4)" }}>
            {(state === "done" || state === "more") && (
              <button type="button" className="btn" disabled={state === "more"} onClick={() => load(items.length)}>
                {state === "more" ? <span className="spinner" aria-hidden="true" /> : null}
                Тағы {PAGE} бап көрсету
              </button>
            )}
            {state === "end" && <span className="small muted">Барлығы көрсетілді.</span>}
          </div>
        </>
      )}
    </section>
  );
}

function TextSearch({ q }: { q: string }) {
  const [items, setItems] = useState<Passage[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">(q ? "loading" : "idle");
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!q) return;
    const controller = new AbortController();
    setState("loading");
    api.search(q, "C", TEXT_LIMIT, controller.signal).then(
      (r) => {
        setItems(r.items ?? []);
        setState("done");
      },
      (e) => {
        const info = toErrorInfo(e);
        if (info.kind === "aborted") return;
        setError(info);
        setState("error");
      },
    );
    return () => controller.abort();
  }, [q, attempt]);

  if (state === "idle") return <p className="muted">Іздеу үшін сөз енгізіңіз.</p>;
  return (
    <section aria-label="Іздеу нәтижелері" aria-busy={state === "loading"}>
      {state === "loading" && (
        <p role="status" className="cluster">
          <span className="spinner" aria-hidden="true" /> Іздеу…
        </p>
      )}
      {state === "error" && error && <ErrorPanel error={error} onRetry={() => setAttempt((n) => n + 1)} />}
      {state === "done" && items.length === 0 && <p role="status">Сәйкес үзінді табылмады.</p>}
      {state === "done" && items.length > 0 && (
        <>
          <p className="small muted" role="status">
            Табылған үзінді: {items.length}. Үзіндіні ашсаңыз, ол бап ішінде белгіленеді.
          </p>
          <ol className="result-list">
            {items.map((p, i) => (
              <PassageItem key={p.chunk_id} passage={p} rank={i + 1} from="search" />
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
