import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {describe, expect, it, vi} from "vitest";

const adapter = readFileSync(new URL("../../demo/connection.js", import.meta.url), "utf8");
const site = "https://mustiks07.github.io/DalelAI/";
const origin = "https://dalel-test.trycloudflare.com";

function page(fetch: typeof globalThis.fetch) {
  const window = {fetch};
  runInNewContext(adapter, {
    window, document: {baseURI: site}, URL, Request, Response, Headers,
    setTimeout: (callback: () => void) => queueMicrotask(callback),
  });
  return window;
}

describe("public inference jobs", () => {
  it("recovers the accepted job after a lost connection and an edge error", async () => {
    const job = "/jobs/" + "a".repeat(27);
    const network = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({origin}))
      .mockResolvedValueOnce(Response.json({job}, {status: 202}))
      .mockRejectedValueOnce(new TypeError("Connection closed"))
      .mockResolvedValueOnce(new Response("Bad gateway", {status: 502}))
      .mockResolvedValueOnce(Response.json({pending: true}, {status: 202}))
      .mockResolvedValueOnce(Response.json({status: "complete"}));
    const result = await page(network).fetch("api/v1/trials", {method: "POST", body: "{}"});
    expect(await result.json()).toEqual({status: "complete"});
    expect(network.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
    expect(network.mock.calls.slice(2).map(([url]) => String(url))).toEqual(Array(4).fill(origin + job));
  });

  it("preserves a terminal model error delivered by the laptop", async () => {
    const error = {error: {code: "inference_error", message: "model unavailable"}};
    const network = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({origin}))
      .mockResolvedValueOnce(Response.json({job: "/jobs/" + "b".repeat(27)}, {status: 202}))
      .mockResolvedValueOnce(Response.json(error, {status: 503}));
    const result = await page(network).fetch("api/v1/answers", {method: "POST", body: "{}"});
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual(error);
    expect(network).toHaveBeenCalledTimes(3);
  });
});
