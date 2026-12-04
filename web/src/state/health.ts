import { api } from "../api/client";
import { normalizeHealth, type HealthView } from "../api/health";
import { Store, useStore } from "./store";

export const health = new Store<HealthView & { checkedAt?: number }>({ state: "checking" });

let timer: ReturnType<typeof setInterval> | null = null;
let inFlight: Promise<void> | null = null;

export function checkHealth(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = api
    .health()
    .then((raw) => health.set({ ...normalizeHealth(raw), checkedAt: Date.now() }))
    .catch((e: unknown) =>
      health.set({ state: "unreachable", message: e instanceof Error ? e.message : String(e), checkedAt: Date.now() }),
    )
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function startHealthPolling(intervalMs = 30_000): void {
  if (timer) return;
  void checkHealth();
  timer = setInterval(() => {
    if (document.visibilityState === "visible") void checkHealth();
  }, intervalMs);
}

export function useHealth() {
  return useStore(health, (h) => h);
}
