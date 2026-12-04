import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { href, type Route } from "../lib/router";
import { useCases } from "../state/session";
import { setTheme, useTheme, type ThemeChoice } from "../state/theme";
import { WorkspaceIcon as Icon } from "./WorkspaceIcon";
import { LANGS, LANGUAGE_NAMES, setLanguage, t, useLang, type Key } from "../i18n";

const WIDTH_KEY = "dalel.sidebar.width";
const COLLAPSED_KEY = "dalel.sidebar.collapsed";
const minWidth = 208, maxWidth = 380;
const bounded = (value: number) => Math.min(maxWidth, Math.max(minWidth, value));

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function persist(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Private browsing can disable storage. */ }
}
function useMedia(query: string) {
  const [matches, set] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const change = () => set(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [query]);
  return matches;
}
function ThemePicker() {
  const theme = useTheme();
  const systemDark = useMedia("(prefers-color-scheme: dark)");
  const dark = theme === "dark" || (theme === "system" && systemDark);
  return <label className="ws-icon-button ws-theme" title={t("ws.theme")}>
    <Icon name={dark ? "sun" : "moon"} />
    <select aria-label={t("ws.theme")} value={theme} onChange={e => setTheme(e.target.value as ThemeChoice)}>
      <option value="system">{t("ws.theme.system")}</option><option value="light">{t("ws.theme.light")}</option><option value="dark">{t("ws.theme.dark")}</option>
    </select>
  </label>;
}
/** Always in the top bar, so it stays reachable with the sidebar closed and on a phone. */
export function LanguageSwitch() {
  const current = useLang();
  return <div className="ws-lang" role="group" aria-label={t("ws.language")}>
    {LANGS.map(lang => <button key={lang} type="button" lang={lang} aria-pressed={current === lang}
      aria-label={LANGUAGE_NAMES[lang]} title={LANGUAGE_NAMES[lang]} onClick={() => setLanguage(lang)}>
      <span className="ws-lang-full">{LANGUAGE_NAMES[lang]}</span>
      <span className="ws-lang-short" aria-hidden="true">{lang === "kk" ? "Қаз" : "Рус"}</span>
    </button>)}
  </div>;
}
type Nav = { to: string; label: Key; match: (route: Route) => boolean };
const icons = ["ask", "book", "bookmark", "flask"];

export function Workspace({ route, nav, crumb, health, onNew, children }: {
  route: Route; nav: Nav[]; crumb: string; health: ReactNode; onNew: () => void; children: ReactNode;
}) {
  const narrow = useMedia("(max-width: 900px)");
  const [collapsed, setCollapsed] = useState(() => read(COLLAPSED_KEY) === "true");
  const [width, setWidth] = useState(() => {
    const value = Number(read(WIDTH_KEY));
    return value && Number.isFinite(value) ? bounded(value) : 264;
  });
  const [opened, setOpened] = useState(false);
  const [offset, setOffset] = useState<number | null>(null);
  const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const cases = useCases();
  const readingCase = ["ask", "case"].includes(route.path[0] ?? "") && !route.path[2]
    ? cases.find(c => c.id === route.path[1]) : undefined;
  const breadcrumb = readingCase?.versions[0]?.question.split(/[.?!]/u, 1)[0] || crumb;
  const modal = narrow && opened;
  const hidden = narrow ? !opened : collapsed;
  const close = useCallback((restore = true) => {
    setOffset(null);
    setOpened(false);
    if (!narrow) {
      setCollapsed(true);
      persist(COLLAPSED_KEY, "true");
    }
    if (restore) requestAnimationFrame(() => trigger.current?.focus());
  }, [narrow]);
  const open = () => {
    if (narrow) setOpened(true);
    else { setCollapsed(false); persist(COLLAPSED_KEY, "false"); requestAnimationFrame(() => closeButton.current?.focus()); }
  };
  useLayoutEffect(() => { setOpened(false); setOffset(null); }, [route.raw, narrow]);
  useLayoutEffect(() => {
    if (!modal) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus({ preventScroll: true });
    const handle = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab") return;
      const focusable = panel.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])");
      if (!focusable?.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", handle);
    return () => { document.body.style.overflow = previous; document.removeEventListener("keydown", handle); };
  }, [modal, close]);
  // Track one native touch. Reserve the left edge for opening and keep ordinary vertical scrolling native.
  useEffect(() => {
    if (!narrow) return;
    let start: { x: number; y: number; dx: number; dragging: boolean } | null = null;
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || e.touches.length !== 1 || (opened ? !panel.current?.contains(e.target as Node) : t.clientX > 24)) return;
      if (!opened && document.querySelector('[aria-modal="true"], dialog[open]')) return;
      start = { x: t.clientX, y: t.clientY, dx: 0, dragging: false };
    };
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!start || !t || e.touches.length !== 1) { start = null; setOffset(null); return; }
      const dx = t.clientX - start.x, dy = Math.abs(t.clientY - start.y);
      if (!start.dragging && dy > 8 && dy > Math.abs(dx)) { start = null; return; }
      if (!start.dragging && (Math.abs(dx) < 7 || (opened ? dx > 0 : dx < 0))) return;
      start.dragging = true; start.dx = dx;
      if (e.cancelable) e.preventDefault();
      const panelWidth = panel.current?.offsetWidth || 300;
      setOffset(Math.min(0, Math.max(-panelWidth, opened ? dx : dx - panelWidth)));
    };
    const finish = () => {
      if (start?.dragging && Math.abs(start.dx) > 48) {
        if (opened) close(); else setOpened(true);
      }
      start = null; setOffset(null);
    };
    const cancel = () => { start = null; setOffset(null); };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", finish);
    document.addEventListener("touchcancel", cancel);
    return () => {
      document.removeEventListener("touchstart", onStart); document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", finish); document.removeEventListener("touchcancel", cancel);
    };
  }, [narrow, opened, close]);
  const resize = (value: number) => { const next = bounded(value); setWidth(next); return next; };
  return <div className="ws-shell" data-collapsed={!narrow && collapsed} data-open={modal}
    style={{ "--sidebar": (narrow ? 264 : collapsed ? 0 : width) + "px" } as CSSProperties}>
    {(modal || offset !== null) && <div className="ws-scrim no-print" aria-hidden="true" onClick={() => close()} />}
    <aside id="workspace-sidebar" aria-label={t("ws.sidebar")} ref={panel} className="ws-sidebar no-print"
      role={modal ? "dialog" : undefined} aria-modal={modal || undefined} inert={hidden}
      style={offset === null ? undefined : { transform: `translateX(${offset}px)`, transition: "none" }}>
      <div className="ws-brand-row">
        <a className="ws-brand" href={href("/")} aria-label={t("ws.home")}><Icon name="mark" size={28} /><span lang="kk" translate="no">Дәлел</span></a>
        <button className="ws-icon-button ws-close" ref={closeButton} onClick={() => close()} aria-label={t("ws.closeMenu")} title={t("ws.closeMenu")}><Icon name={narrow ? "x" : "menu"} /></button>
      </div>
      <button className="ws-new" onClick={() => { if (modal) close(false); onNew(); }}><Icon name="plus" size={18} />{t("crumb.newQuestion")}</button>
      <nav className="ws-nav" aria-label={t("ws.mainSections")} onClick={() => { if (modal) close(false); }}>
        {nav.map((n, i) => <a key={n.to} href={href(n.to)} aria-current={n.match(route) ? "page" : undefined}><Icon name={icons[i]!} />{t(n.label)}</a>)}
      </nav>
      {cases.length > 0 && <div className="ws-recent"><div>{t("ws.recent")}</div>
        {cases.slice(0, 8).map(c => <a key={c.id} href={href(`/case/${c.id}`)} aria-current={route.path[1] === c.id || undefined}
          title={c.versions[0]?.question} translate="no">{c.versions[0]?.question}</a>)}</div>}
      {health}
    </aside>
    {!narrow && !collapsed && <div role="separator" aria-orientation="vertical" aria-label={t("ws.sidebarWidth")} aria-controls="workspace-sidebar"
      aria-valuemin={minWidth} aria-valuemax={maxWidth} aria-valuenow={width} tabIndex={0} className="ws-divider no-print"
      onPointerDown={e => { if (e.button === 0) { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX); }}
      onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { persist(WIDTH_KEY, String(resize(e.clientX))); e.currentTarget.releasePointerCapture(e.pointerId); } }}
      onKeyDown={e => {
        const next = { ArrowLeft: width - 16, ArrowRight: width + 16, Home: minWidth, End: maxWidth }[e.key];
        if (next !== undefined) { e.preventDefault(); persist(WIDTH_KEY, String(resize(next))); }
      }} />}
    <div className="ws-main-wrap" inert={modal}>
      <header className="ws-topbar no-print">
        {(narrow || collapsed) && <button type="button" ref={trigger} className="ws-icon-button" onClick={open}
          aria-label={t("ws.menu")} aria-controls="workspace-sidebar" aria-expanded={modal || !hidden}><Icon name="menu" /></button>}
        <div className="ws-crumb" title={breadcrumb} translate={readingCase ? "no" : undefined}>{breadcrumb}</div>
        <span className="ws-privacy" aria-label={t("ws.privacy")} title={t("ws.privacy")}><Icon name="lock" size={14} /><span>{t("ws.privacy")}</span></span>
        <LanguageSwitch />
        <ThemePicker />
      </header>
      {children}
    </div>
  </div>;
}
