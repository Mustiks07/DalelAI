import { describe, expect, it } from "vitest";
import { hasChanges, wordDiff } from "../../src/lib/diff";
import { compareClaims, setDiff } from "../../src/lib/compare";
import type { Answer, Claim } from "../../src/api/types";

describe("word diff", () => {
  it("marks the changed circumstance only", () => {
    const d = wordDiff("Демалысым кесте бойынша берілді.", "Демалысым кестеден тыс берілді.");
    expect(d.filter((t) => t.op === "del").map((t) => t.text.trim())).toEqual(["кесте бойынша"]);
    expect(d.filter((t) => t.op === "add").map((t) => t.text.trim())).toEqual(["кестеден тыс"]);
    expect(hasChanges(d)).toBe(true);
    expect(d.map((t) => t.text).join("").replace("кесте бойынша ", "")).toBe("Демалысым кестеден тыс берілді.");
  });

  it("keeps the after text intact when only words are appended", () => {
    const d = wordDiff("Демалыс берілді.", "Демалыс берілді. Кестеден тыс.");
    expect(d.filter((t) => t.op !== "del").map((t) => t.text).join("")).toBe("Демалыс берілді. Кестеден тыс.");
    expect(d.filter((t) => t.op === "add").map((t) => t.text.trim())).toEqual(["Кестеден тыс."]);
  });

  it("ignores whitespace-only edits", () => {
    expect(hasChanges(wordDiff("а  б", "а б"))).toBe(false);
  });
});

const claim = (part: string, text: string, status: Claim["status"] = "supported", chunk = "D:1#0"): Claim => ({
  part,
  text,
  status,
  evidence: status === "missing" ? [] : [{ doc_id: chunk.split("#")[0]!, chunk_id: chunk, start: 0, end: 4, quote: "мәтін" }],
});

const answer = (claims: Claim[], citations: string[]): Answer => ({
  question: "q",
  mode: "C",
  status: "complete",
  answer: "",
  claims,
  retrieved: [],
  citations,
  abstain: false,
  latency_s: 1,
  llm_calls: 1,
  snapshot: "s",
});

describe("claim comparison", () => {
  it("keeps unchanged parts and flags the changed one", () => {
    const a = answer([claim("Мереке кіре ме?", "Жоқ."), claim("Қашан төленеді?", "Басталғанға дейін.", "conditional", "D:5#1")], ["D"]);
    const b = answer([claim("Мереке кіре ме?", "Жоқ."), claim("Қашан төленеді?", "Берілген күннен бастап.", "supported", "D:5#1")], ["D"]);
    expect(compareClaims(a, b).map((r) => r.kind)).toEqual(["same", "changed"]);
  });

  it("compares a reworded part at the same position and reports extra parts", () => {
    const one = answer([claim("Бірінші?", "Иә.")], []);
    const two = answer([claim("Бірінші бөлік?", "Иә, бірақ шартпен."), claim("Екінші?", "Жоқ.")], []);
    expect(compareClaims(one, two).map((r) => r.kind)).toEqual(["changed", "added"]);
    expect(compareClaims(two, one).map((r) => r.kind)).toEqual(["changed", "removed"]);
  });

  it("matches parts by text even when their order changes", () => {
    const a = answer([claim("Бірінші?", "Иә."), claim("Екінші?", "Жоқ.")], []);
    const b = answer([claim("Екінші?", "Жоқ."), claim("Бірінші?", "Иә.")], []);
    expect(compareClaims(a, b).map((r) => r.kind)).toEqual(["same", "same"]);
  });

  it("diffs citation sets", () => {
    expect(setDiff(["A", "B"], ["B", "C"])).toEqual({ added: ["C"], removed: ["A"], kept: ["B"] });
  });
});
