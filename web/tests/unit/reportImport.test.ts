import { afterEach, describe, expect, it } from "vitest";
import { buildReportFile, getCase, importReport, ReportFileError, session } from "../../src/state/session";

function report() {
  const date = "2026-12-04T07:10:00.000Z";
  const meta = {
    doc_id: "EXAMPLE:1", act_id: "EXAMPLE", article: "1", title: "1-бап", act_title_ru: "Учебный акт",
    act_status: "in_force", repealed_article: false, valid_from: null, valid_until: null,
  };
  const ref = { doc_id: meta.doc_id, chunk_id: "EXAMPLE:1#0", start: 0, end: 11, quote: "Нақты мәтін" };
  const passage = { ...ref, ...meta, text: ref.quote, score: 0.8 };
  const question = "Бапта не жазылған?";
  return buildReportFile({
    id: "example", createdAt: date, versions: [{
      index: 0, basedOn: null, createdAt: date, question, search: { state: "done", items: [passage] },
      answer: { state: "done", data: {
        question, mode: "C", status: "complete", answer: ref.quote, abstain: false, snapshot: "test-snapshot",
        retrieved: [ref.chunk_id], citations: [ref.chunk_id], latency_s: 1.5, llm_calls: 1,
        claims: [{ part: question, text: ref.quote, status: "supported", evidence: [ref] }],
      } },
    }],
  }, 0, { [meta.doc_id]: meta });
}

afterEach(() => session.set({ cases: [] }));

describe("saved report imports", () => {
  it("keeps legacy claims without section, optional metadata and the fallback version", () => {
    const { articles: _articles, ...file } = report();
    const opened = importReport("ескі.json", JSON.stringify({
      ...file, version: 8, case: { versions: file.case.versions },
    }));
    const c = getCase(opened.id)!;
    expect(opened.version).toBe(0);
    expect(c.createdAt).toBe(file.savedAt);
    expect(c.articles).toEqual({});
    expect(c.versions[0]!.answer.data!.claims[0]).not.toHaveProperty("section");
  });

  it("retains a changed string quote verbatim for comparison against the original article", () => {
    const file = report();
    const changed = "Дәйексөзге кейін енгізілген өзгеріс";
    file.case.versions[0]!.answer.data!.claims[0]!.evidence[0]!.quote = changed;
    const { id } = importReport("өзгерген.json", JSON.stringify(file));
    const version = getCase(id)!.versions[0]!;
    expect(version.answer.data!.claims[0]!.evidence[0]!.quote).toBe(changed);
    expect(version.search.items[0]!.text).toBe("Нақты мәтін");
  });

  it("keeps the part a version clarified, and opens it read-only", () => {
    const file = report();
    const first = file.case.versions[0]!;
    const second = { ...first, index: 1, basedOn: 0, refined: { claim: 0, part: first.question, section: 1, status: "missing" } };
    file.case.versions.push(second as typeof first);
    const { id } = importReport("нақтылау.json", JSON.stringify(file));
    const c = getCase(id)!;
    expect(c.imported).toBeDefined();
    expect(c.versions[1]!.refined).toEqual({ claim: 0, part: first.question, section: 1, status: "missing" });
  });

  it.each([
    ["refined part status", { claim: 0, part: "Бөлік?", section: 1, status: "unknown" }],
    ["refined part index", { claim: "0", part: "Бөлік?", section: 1, status: "missing" }],
    ["refined part text", { claim: 0, part: null, section: null, status: "missing" }],
  ])("rejects an invalid %s", (_field, refined) => {
    const file = JSON.parse(JSON.stringify(report()));
    file.case.versions[0].refined = refined;
    expect(() => importReport("қате.json", JSON.stringify(file))).toThrow(ReportFileError);
  });

  it.each([
    ["version", "case.versions.0", null],
    ["search items", "case.versions.0.search.items", {}],
    ["nested error", "case.versions.0.search.error", { kind: [], message: 1 }],
    ["found passage metadata", "case.versions.0.search.items.0.valid_from", { value: "2016" }],
    ["retrieved IDs", "case.versions.0.answer.data.retrieved", "EXAMPLE:1"],
    ["citation ID", "case.versions.0.answer.data.citations.0", {}],
    ["claim status", "case.versions.0.answer.data.claims.0.status", "unknown"],
    ["claim", "case.versions.0.answer.data.claims.0", null],
    ["claim section", "case.versions.0.answer.data.claims.0.section", "1"],
    ["quote", "case.versions.0.answer.data.claims.0.evidence.0.quote", { text: "өзгеріс" }],
    ["quote offsets", "case.versions.0.answer.data.claims.0.evidence.0.start", "0"],
    ["article metadata", "articles.EXAMPLE:1.title", ["Бап"]],
    ["article map", "articles", []],
    ["answer status", "case.versions.0.answer.data.status", "unlisted"],
  ])("rejects invalid %s before changing the session", (_field, key, value) => {
    const original = importReport("дұрыс.json", JSON.stringify(report()));
    const previous = session.get();
    const invalid = JSON.parse(JSON.stringify(report()));
    const path = String(key).split(".");
    const last = path.pop()!;
    let obj = invalid;
    for (const part of path) obj = obj[part];
    obj[last] = value;
    expect(() => importReport("қате.json", JSON.stringify(invalid))).toThrow(ReportFileError);
    expect(session.get()).toBe(previous);
    expect(getCase(original.id)).toBeDefined();
  });
});
