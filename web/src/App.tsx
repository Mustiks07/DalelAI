import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { href, lastNavigation, navigate, useRoute, type Route } from "./lib/router";
import { checkHealth, useHealth } from "./state/health";
import { Workspace } from "./components/Workspace";
import { shortSnapshot } from "./lib/labels";
import { t, useLang, type Key } from "./i18n";

import { CheckEntry } from "./pages/CheckEntry";
import { AskPage } from "./pages/AskPage";
import { CasePage } from "./pages/CasePage";
import { ReaderPage } from "./pages/ReaderPage";
import { SourceComparePage } from "./pages/SourceComparePage";
import { CatalogPage } from "./pages/CatalogPage";
import { ComparePage } from "./pages/ComparePage";
import { LetterPage } from "./pages/LetterPage";
import { ReportPage } from "./pages/ReportPage";
import { AuditPage } from "./pages/AuditPage";
import { SessionPage } from "./pages/SessionPage";
import { FourTrialsPage } from "./pages/FourTrialsPage";
import { ModelComparisonPage } from "./pages/ModelComparisonPage";
import { JuryRunPage } from "./pages/JuryRunPage";
import { LabPage } from "./pages/LabPage";
import { SearchPairsPage } from "./pages/SearchPairsPage";
import { NotFound } from "./pages/NotFound";

// A source opened from an answer or the lab belongs to that section, not to the catalog.
const sourceFrom = (r: Route) => (r.path[0] === "source" ? (r.params.get("from") ?? "catalog").split(".")[0] : null);

const NAV = [
  {
    to: "/",
    label: "nav.ask" as Key,
    match: (r: Route) => r.path.length === 0 || r.path[0] === "ask" || r.path[0] === "check" || r.path[0] === "case" || ["case", "found", "report", "audit", "letter"].includes(sourceFrom(r) ?? ""),
  },
  { to: "/catalog", label: "nav.catalog" as Key, match: (r: Route) => r.path[0] === "catalog" || ["catalog", "search", "comparison"].includes(sourceFrom(r) ?? "") },
  { to: "/session", label: "nav.session" as Key, match: (r: Route) => r.path[0] === "session" },
  { to: "/lab", label: "nav.lab" as Key, match: (r: Route) => r.path[0] === "lab" || ["lab", "pairs", "jury", "four"].includes(sourceFrom(r) ?? "") },
];

function page(route: Route, askKey: number) {
  const [head, , sub] = route.path;
  switch (head) {
    case undefined:
    case "ask":
      if (route.path[1]) return <CasePage route={route} />;
      return <AskPage key={askKey} />;
    case "check":
      return <CheckEntry />;
    case "case":
      if (sub === "audit") return <AuditPage route={route} />;
      if (sub === "compare") return <ComparePage route={route} />;
      if (sub === "letter") return <LetterPage route={route} />;
      if (sub === "report") return <ReportPage route={route} />;
      return <CasePage route={route} />;
    case "source":
      if (sub === "compare") return <SourceComparePage key={route.path[1]} route={route} />;
      return <ReaderPage route={route} />;
    case "catalog":
      return <CatalogPage route={route} />;
    case "session":
      return <SessionPage />;
    case "lab":
      if (route.path[1] === "jury") return <JuryRunPage route={route} />;
      if (route.path[1] === "four-trials") return <FourTrialsPage route={route} />;
      if (route.path[1] === "abc") return <ModelComparisonPage route={route} />;
      if (route.path[1] === "pairs") return <SearchPairsPage route={route} />;
      return <LabPage />;
    default:
      return <NotFound />;
  }
}

function titleName(route: Route): string {
  const [head, second, sub] = route.path;
  if (head === "lab" && second === "jury") return t("title.jury");
  if (head === "lab" && second === "four-trials") return t("title.fourTrials");
  if (head === "lab" && second === "abc") return t("title.abc");
  if (head === "lab" && second === "pairs") return t("title.pairs");
  if (sub === "audit") return t("title.check");
  if (head === "source" && sub === "compare") return t("title.sourceCompare");
  if (sub === "letter") return t("title.letter");
  if (sub === "report") return t("title.report");
  if (sub === "compare") return t("title.compare");
  const names: Record<string, Key> = {
    check: "title.check", ask: second ? "title.answer" : "title.ask", case: "title.answer", source: "title.source",
    catalog: "title.catalog", session: "title.session", lab: "title.lab",
  };
  const name = head === undefined ? "title.ask" : names[head];
  return name ? t(name) : t("title.notFound");
}

function title(route: Route): string {
  return t("title.withApp", { name: titleName(route) });
}

function HealthChip() {
  const h = useHealth();
  let dot = "dot";
  let text = t("health.checking");
  if (h.state === "unreachable") {
    dot = "dot dot-bad";
    text = t("health.unreachable");
  } else if (h.state === "ready") {
    dot = "dot dot-ok";
    text = t("health.ready");
  } else if (h.state === "degraded") {
    dot = "dot dot-warn";
    text = !h.indexReady ? t("health.indexNotReady") : h.modelReady === false ? t("health.modelUnavailable") : t("health.partial");
  }
  return (
    <button
      type="button"
      className="ws-device"
      onClick={() => void checkHealth()}
      title={t("health.recheck")}
      aria-label={t("health.aria", { state: text })}
    >
      <span className={dot} aria-hidden="true" />
      <span><strong>{text}</strong><small>{h.state === "ready" || h.state === "degraded" ? [h.modelName, shortSnapshot(h.snapshot)].filter(Boolean).join(" · ") : t("health.localService")}</small></span>
    </button>
  );
}

function HealthBanner() {
  const h = useHealth();
  if (h.state === "unreachable")
    return (
      <div className="health-banner tone-error" role="alert">
        <strong>{t("banner.unreachable.title")}</strong> {t("banner.unreachable.body")}{" "}
        <button type="button" className="link-button" onClick={() => void checkHealth()}>
          {t("banner.recheck")}
        </button>
      </div>
    );
  if (h.state === "degraded" && !h.indexReady)
    return (
      <div className="health-banner tone-error" role="alert">
        <strong>{t("banner.index.title")}</strong> {t("banner.index.body")}
      </div>
    );
  if (h.state === "degraded" && h.modelReady === false)
    return (
      <div className="health-banner tone-missing" role="status">
        <strong>{t("banner.model.title", { model: h.modelName ? ` (${h.modelName})` : "" })}</strong> {t("banner.model.body")}
      </div>
    );
  return null;
}

export function App() {
  const route = useRoute();
  // Subscribing here re-renders the whole tree in the new language; no state is reset or refetched.
  const lang = useLang();
  const [askKey, setAskKey] = useState(0);
  function newQuestion() {
    setAskKey(k => k + 1);
    navigate(href("/"));
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("[data-composer]")?.focus());
  }
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); newQuestion(); }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    document.title = title(route);
  }, [route, lang]);

  // In-app links go through the router, so every entry knows its place in the app history.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href^='#/']");
      if (!(a instanceof HTMLAnchorElement) || a.target) return;
      e.preventDefault();
      navigate(a.getAttribute("href")!);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // Move focus to the new page's heading so keyboard and screen reader users start there.
  // Not on the first load: then the skip link stays the first stop for Tab.
  const firstRender = useRef(true);
  useLayoutEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (lastNavigation === "pop") return;
    if (lastNavigation === "push") window.scrollTo(0, 0);
    const heading = document.querySelector<HTMLElement>("[data-page-heading]");
    heading?.focus({ preventScroll: true });
  }, [route.raw]);

  const crumb = route.path.length === 0 || (route.path[0] === "ask" && !route.path[1]) ? t("crumb.newQuestion") : titleName(route);

  return (
    <>
      <a className="skip-link" href="#main" onClick={(e) => {
        e.preventDefault();
        document.getElementById("main")?.focus();
      }}>
        {t("app.skip")}
      </a>
      <Workspace route={route} nav={NAV} crumb={crumb} health={<HealthChip />} onNew={newQuestion}>
        <HealthBanner />
        <main id="main" className="workspace-view" tabIndex={-1}>{page(route, askKey)}</main>
      </Workspace>
    </>
  );
}
