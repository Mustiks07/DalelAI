import { useSyncExternalStore } from "react";

// Hash routing: the built files are served by the Python server from web/dist,
// and a hash route never needs a server-side fallback.

export interface Route {
  path: string[];
  params: URLSearchParams;
  raw: string;
}

function parse(hash: string): Route {
  const raw = hash.replace(/^#/, "") || "/";
  const [pathPart = "/", query = ""] = raw.split("?", 2);
  const path = pathPart
    .split("/")
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
  return { path, params: new URLSearchParams(query), raw };
}

let current = parse(typeof window === "undefined" ? "" : window.location.hash);

// Every entry created by the app carries its position, so "back" never leaves the app.
interface EntryState {
  dalelIdx: number;
}

let lastIndex = 0;

function entryIndex(): number {
  const state = window.history.state as Partial<EntryState> | null;
  return typeof state?.dalelIdx === "number" ? state.dalelIdx : 0;
}

if (typeof window !== "undefined" && typeof (window.history.state as Partial<EntryState> | null)?.dalelIdx !== "number") {
  window.history.replaceState({ dalelIdx: 0 }, "");
}

/** How the current route was reached: a "pop" (browser back/forward) keeps the scroll position. */
export let lastNavigation: "push" | "replace" | "pop" = "push";

function emit(): void {
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

function subscribe(listener: () => void): () => void {
  const onChange = () => {
    // A hash typed by hand or a link opened outside the router: give the entry a place.
    if (typeof (window.history.state as Partial<EntryState> | null)?.dalelIdx !== "number") {
      window.history.replaceState({ dalelIdx: lastIndex + 1 }, "");
    }
    lastIndex = entryIndex();
    current = parse(window.location.hash);
    listener();
  };
  const onPop = () => {
    lastNavigation = "pop";
    onChange();
  };
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onPop);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("popstate", onPop);
  };
}

export function useRoute(): Route {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  );
}

export function href(path: string, params?: Record<string, string | number | null | undefined>): string {
  const encoded = path
    .split("/")
    .map((s) => (s ? encodeURIComponent(s) : s))
    .join("/");
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v !== null && v !== undefined && v !== "") q.set(k, String(v));
  const qs = q.toString();
  return `#${encoded}${qs ? `?${qs}` : ""}`;
}

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  const target = to.startsWith("#") ? to : `#${to}`;
  const url = `${window.location.pathname}${window.location.search}${target}`;
  lastNavigation = options.replace ? "replace" : "push";
  if (options.replace) {
    window.history.replaceState({ dalelIdx: entryIndex() }, "", url);
  } else {
    if (window.location.hash === target) return;
    window.history.pushState({ dalelIdx: entryIndex() + 1 }, "", url);
  }
  current = parse(target);
  emit();
}

/** Go back within the app when possible, otherwise to the given fallback. */
export function back(fallback: string): void {
  if (entryIndex() > 0) window.history.back();
  else navigate(fallback, { replace: true });
}

/** Rewrite the current entry (for example to remember the claim a source was opened from). */
export function rememberInCurrentEntry(to: string): void {
  const target = to.startsWith("#") ? to : `#${to}`;
  window.history.replaceState({ dalelIdx: entryIndex() }, "", `${window.location.pathname}${window.location.search}${target}`);
  current = parse(target);
}
