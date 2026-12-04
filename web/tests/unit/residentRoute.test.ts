// Client side of the shared contract POST /api/v1/resident/answers (UI test, fetch is a stub).
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, residentRouteState } from "../../src/api/client";

const answer = {
  question: "q", mode: "C", status: "insufficient", answer: "Жоқ.", claims: [], retrieved: [], citations: [],
  abstain: true, latency_s: 0.01, llm_calls: 0, snapshot: "s",
};

function reply(status: number, body: unknown, json = true): Response {
  return new Response(json ? JSON.stringify(body) : String(body), {
    status, headers: { "Content-Type": json ? "application/json" : "text/plain" },
  });
}

function stub(...responses: (Response | Error)[]) {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    const next = responses.shift();
    if (!next) throw new Error("unexpected request");
    if (next instanceof Error) throw next;
    return next;
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  residentRouteState(true);
});

describe("resident answer route", () => {
  it("asks the resident route once with mode C and returns its Answer as is", async () => {
    const calls = stub(reply(200, answer));
    expect(await api.residentAnswer("Брон нөмірім қандай?")).toEqual(answer);
    expect(calls).toEqual([{ url: "api/v1/resident/answers", body: { question: "Брон нөмірім қандай?", mode: "C" } }]);
    expect(residentRouteState()).toBe("present");
  });

  it("falls back to /answers only when an older server confirms the route does not exist", async () => {
    const calls = stub(
      reply(404, { error: { code: "route_not_found", message: "Мұндай API жолы жоқ." } }),
      reply(200, { ...answer, llm_calls: 1 }),
      reply(200, { ...answer, llm_calls: 1 }),
    );
    await api.residentAnswer("бір");
    expect(calls.map((c) => c.url)).toEqual(["api/v1/resident/answers", "api/v1/answers"]);
    expect(calls[1]!.body).toEqual({ question: "бір", mode: "C" });
    // The page remembers it: the next question goes straight to /answers.
    await api.residentAnswer("екі");
    expect(calls.map((c) => c.url)).toEqual(["api/v1/resident/answers", "api/v1/answers", "api/v1/answers"]);
  });

  it.each([
    ["timeout", reply(504, { error: { code: "model_timeout", message: "" } }), "timeout"],
    ["model unavailable", reply(503, { error: { code: "model_unavailable", message: "" } }), "model"],
    ["invalid model output", reply(502, { error: { code: "invalid_model_response", message: "" } }), "model"],
    ["busy", reply(429, { error: { code: "model_busy", message: "" } }), "model"],
    ["a 404 without the API error body", reply(404, "Not found", false), "not_found"],
    ["another 404 code", reply(404, { error: { code: "not_found", message: "" } }), "not_found"],
    ["bad request", reply(400, { error: { code: "invalid_question", message: "" } }), "invalid"],
    ["proxy without the server", reply(502, "Bad gateway", false), "network"],
  ])("never re-sends after %s", async (_name, response, kind) => {
    const calls = stub(response);
    await expect(api.residentAnswer("сұрақ")).rejects.toMatchObject({ kind });
    expect(calls).toHaveLength(1);
    expect(residentRouteState()).toBe("unknown");
  });

  it("never re-sends after a network failure or a cancelled request", async () => {
    let calls = stub(new TypeError("Failed to fetch"));
    await expect(api.residentAnswer("сұрақ")).rejects.toMatchObject({ kind: "network" });
    expect(calls).toHaveLength(1);
    calls = stub(new DOMException("aborted", "AbortError"));
    await expect(api.residentAnswer("сұрақ")).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toHaveLength(1);
  });

  it("leaves the experiments on /answers", async () => {
    const calls = stub(reply(200, answer));
    await api.answer("сұрақ", "B");
    expect(calls).toEqual([{ url: "api/v1/answers", body: { question: "сұрақ", mode: "B" } }]);
  });
});
