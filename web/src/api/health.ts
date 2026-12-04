import type { Health } from "./types";

export type HealthView =
  | { state: "checking" }
  | { state: "unreachable"; message: string }
  | {
      state: "ready" | "degraded";
      indexReady: boolean;
      modelReady: boolean | null; // null: the server did not say
      modelName: string | null;
      snapshot: string;
      status: string;
    };

function asBool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/**
 * The contract fixes `status, index_ready, model, snapshot` but not how a missing
 * model is reported. Accept the common shapes so that a missing model is shown
 * as a technical state and never as "no legal basis".
 */
export function normalizeHealth(raw: Health): HealthView {
  const status = String(raw.status ?? "unknown");
  const indexReady = raw.index_ready === true;
  let modelName: string | null = null;
  let modelReady: boolean | null = null;

  const model = raw.model as unknown;
  if (typeof model === "string") modelName = model || null;
  else if (model && typeof model === "object") {
    const m = model as Record<string, unknown>;
    modelName = typeof m.name === "string" ? m.name : typeof m.model === "string" ? m.model : null;
    modelReady = asBool(m.ready) ?? asBool(m.available) ?? asBool(m.ok);
  } else if (model === null) {
    modelReady = false;
  }
  modelReady =
    asBool(raw.model_ready) ?? asBool(raw.model_available) ?? asBool(raw.ollama_ready) ?? modelReady;

  const lowered = status.toLowerCase();
  if (modelReady === null) {
    if (lowered === "ok" || lowered === "ready") modelReady = true;
    else if (lowered.includes("model") || lowered === "degraded") modelReady = false;
  }

  const healthy = indexReady && modelReady !== false && (lowered === "ok" || lowered === "ready");
  return {
    state: healthy ? "ready" : "degraded",
    indexReady,
    modelReady,
    modelName,
    snapshot: String(raw.snapshot ?? ""),
    status,
  };
}
