import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { href, lastNavigation, navigate, useRoute, type Route } from "./lib/router";
import { checkHealth, useHealth } from "./state/health";
import { Workspace } from "./components/Workspace";
import { shortSnapshot } from "./lib/labels";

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
    label: "Сұрақ",
    match: (r: Route) => r.path.length === 0 || r.path[0] === "ask" || r.path[0] === "check" || r.path[0] === "case" || ["case", "found", "report", "audit", "letter"].includes(sourceFrom(r) ?? ""),
  },
  { to: "/catalog", label: "Каталог", match: (r: Route) => r.path[0] === "catalog" || ["catalog", "search", "comparison"].includes(sourceFrom(r) ?? "") },
  { to: "/session", label: "Сессия", match: (r: Route) => r.path[0] === "session" },
  { to: "/lab", label: "Зертхана", match: (r: Route) => r.path[0] === "lab" || ["lab", "pairs", "jury", "four"].includes(sourceFrom(r) ?? "") },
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

function title(route: Route): string {
  if (route.path[0] === "lab" && route.path[1] === "jury") return "Қазылардың бақылау хаттамасы — Дәлел";
  if (route.path[0] === "lab" && route.path[1] === "four-trials") return "Екі сұрақ, төрт сынақ — Дәлел";
  if (route.path[0] === "lab" && route.path[1] === "abc") return "Бір сұрақ, үш жауап — Дәлел";
  if (route.path[0] === "lab" && route.path[1] === "pairs") return "Іздеу тұрақтылығы — Дәлел";
  const names: Record<string, string> = {
    check: "Дәйексөздерді тексеру",
    ask: route.path[1] ? "Жауап" : "Сұрақ қою",
    case: "Жауап",
    source: "Бап",
    catalog: "Каталог",
    session: "Сессия",
    lab: "Сарапшы зертханасы",
  };
  const head = route.path[0];
  const sub = route.path[2];
  if (sub === "audit") return "Дәйексөздерді тексеру — Дәлел";
  if (head === "source" && sub === "compare") return "Екі бапты салыстыру — Дәлел";
  if (sub === "letter") return "Өтініш жобасы — Дәлел";
  const name = sub === "report" ? "Анықтама" : sub === "compare" ? "Нұсқаларды салыстыру" : head ? names[head] : "Сұрақ қою";
  return `${name ?? "Дәлел"} — Дәлел`;
}

function HealthChip() {
  const h = useHealth();
  let dot = "dot";
  let text = "Тексерілуде…";
  if (h.state === "unreachable") {
    dot = "dot dot-bad";
    text = "Сервер жауап бермейді";
  } else if (h.state === "ready") {
    dot = "dot dot-ok";
    text = "Жүйе дайын";
  } else if (h.state === "degraded") {
    dot = "dot dot-warn";
    text = !h.indexReady ? "Индекс дайын емес" : h.modelReady === false ? "Модель қолжетімсіз" : "Ішінара дайын";
  }
  return (
    <button
      type="button"
      className="ws-device"
      onClick={() => void checkHealth()}
      title="Күйді қайта тексеру"
      aria-label={`Жүйе күйі: ${text}. Қайта тексеру`}
    >
      <span className={dot} aria-hidden="true" />
      <span><strong>{text}</strong><small>{h.state === "ready" || h.state === "degraded" ? [h.modelName, shortSnapshot(h.snapshot)].filter(Boolean).join(" · ") : "Жергілікті сервис"}</small></span>
    </button>
  );
}

function HealthBanner() {
  const h = useHealth();
  if (h.state === "unreachable")
    return (
      <div className="health-banner tone-error" role="alert">
        <strong>Жергілікті Дәлел сервері жауап бермейді.</strong> Сұрақ жіберу, каталог және іздеу уақытша қолжетімсіз.
        Қолданбаның жергілікті сервері іске қосылғанын тексеріңіз.{" "}
        <button type="button" className="link-button" onClick={() => void checkHealth()}>
          Қайта тексеру
        </button>
      </div>
    );
  if (h.state === "degraded" && !h.indexReady)
    return (
      <div className="health-banner tone-error" role="alert">
        <strong>Іздеу индексі дайын емес.</strong> Бұл техникалық күй: каталог пен жауаптар индекс дайын болғанда жұмыс
        істейді.
      </div>
    );
  if (h.state === "degraded" && h.modelReady === false)
    return (
      <div className="health-banner tone-missing" role="status">
        <strong>Тіл моделі қолжетімсіз{h.modelName ? ` (${h.modelName})` : ""}.</strong> Каталог, баптарды оқу және үзінді
        іздеу жұмыс істейді. Жауап алу үшін модельді іске қосып, қайталаңыз.
      </div>
    );
  return null;
}

export function App() {
  const route = useRoute();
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
  }, [route]);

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

  const crumb = route.path.length === 0 || (route.path[0] === "ask" && !route.path[1]) ? "Жаңа сұрақ" : title(route).replace(/ — Дәлел$/, "");

  return (
    <>
      <a className="skip-link" href="#main" onClick={(e) => {
        e.preventDefault();
        document.getElementById("main")?.focus();
      }}>
        Негізгі мазмұнға өту
      </a>
      <Workspace route={route} nav={NAV} crumb={crumb} health={<HealthChip />} onNew={newQuestion}>
        <HealthBanner />
        <main id="main" className="workspace-view" tabIndex={-1}>{page(route, askKey)}</main>
      </Workspace>
    </>
  );
}
