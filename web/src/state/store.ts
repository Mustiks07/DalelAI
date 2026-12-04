import { useSyncExternalStore } from "react";

/** Tiny observable store with optional sessionStorage persistence. */
export class Store<T> {
  private value: T;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    initial: T,
    private readonly storageKey: string | null = null,
    revive: (raw: unknown) => T | null = () => null,
  ) {
    this.value = initial;
    if (storageKey && typeof sessionStorage !== "undefined") {
      try {
        const raw = sessionStorage.getItem(storageKey);
        const revived = raw ? revive(JSON.parse(raw)) : null;
        if (revived) this.value = revived;
      } catch {
        sessionStorage.removeItem(storageKey);
      }
    }
  }

  get = (): T => this.value;

  set(update: T | ((prev: T) => T)): void {
    this.value = typeof update === "function" ? (update as (prev: T) => T)(this.value) : update;
    for (const l of this.listeners) l();
    this.persistSoon();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private persistSoon(): void {
    if (!this.storageKey || typeof sessionStorage === "undefined") return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.persistNow(), 150);
  }

  persistNow(): void {
    if (!this.storageKey) return;
    try {
      sessionStorage.setItem(this.storageKey, JSON.stringify(this.value));
    } catch {
      // Storage full or disabled: the session simply is not kept across reloads.
    }
  }

  forget(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.storageKey) sessionStorage.removeItem(this.storageKey);
  }
}

export function useStore<T, S>(store: Store<T>, select: (value: T) => S): S {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.get()),
    () => select(store.get()),
  );
}
