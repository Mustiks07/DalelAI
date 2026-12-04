import { describe, expect, it } from "vitest";
import { normalizeHealth } from "../../src/api/health";
import { classify } from "../../src/api/client";
import examples from "../../../contracts/examples.json";

describe("health normalisation", () => {
  it("accepts the contract example as ready", () => {
    const h = normalizeHealth(examples.health);
    expect(h).toMatchObject({ state: "ready", indexReady: true, modelReady: true, modelName: "qwen3.5:4b-q4_K_M" });
  });

  it.each([
    [{ status: "degraded", index_ready: true, model: "m", snapshot: "s" }],
    [{ status: "ok", index_ready: true, model: "m", model_ready: false, snapshot: "s" }],
    [{ status: "ok", index_ready: true, model: { name: "m", available: false }, snapshot: "s" }],
    [{ status: "ok", index_ready: true, model: null, snapshot: "s" }],
    [{ status: "model_unavailable", index_ready: true, model: "m", snapshot: "s" }],
  ])("shows a missing model as a technical state: %j", (raw) => {
    const h = normalizeHealth(raw);
    expect(h.state).toBe("degraded");
    if (h.state === "degraded") expect(h.modelReady).toBe(false);
  });

  it("keeps a missing index separate", () => {
    const h = normalizeHealth({ status: "error", index_ready: false, model: "m", snapshot: "s" });
    expect(h).toMatchObject({ state: "degraded", indexReady: false });
  });
});

describe("error classification", () => {
  it("separates technical failures from not-found and expiry", () => {
    expect(classify(503, examples.error.error.code)).toBe("model");
    expect(classify(504, "generation_timeout")).toBe("timeout");
    expect(classify(410, "trial_expired")).toBe("expired");
    expect(classify(404, "trial_not_found")).toBe("expired");
    expect(classify(404, "not_found")).toBe("not_found");
    expect(classify(400, "unknown_chunk")).toBe("invalid");
    expect(classify(500, "internal_error")).toBe("server");
  });

  it("classifies the codes dalel/server.py returns", () => {
    expect(classify(429, "model_busy")).toBe("model");
    expect(classify(502, "invalid_model_response")).toBe("model");
    expect(classify(502, "incomplete_generation")).toBe("model");
    expect(classify(504, "model_timeout")).toBe("timeout");
    expect(classify(503, "model_unavailable")).toBe("model");
    expect(classify(422, "context_overflow")).toBe("model");
    expect(classify(503, "index_unavailable")).toBe("server");
    expect(classify(400, "invalid_request")).toBe("invalid");
    expect(classify(400, "invalid_question")).toBe("invalid");
    expect(classify(404, "article_not_found")).toBe("not_found");
  });
});
