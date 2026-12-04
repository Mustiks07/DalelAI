import { describe, expect, it } from "vitest";
import { codePointLength, cpToUtf16, displayBlocks, pieces, sliceCodePoints, toUtf16Range } from "../../src/lib/codepoints";

const ASTRAL = "1. Белгі 𝔸 және 😀 таңбалары кодтық нүктелер мен UTF-16 бірліктерінің айырмасын тексереді. 2. Осы тармақтағы дәйексөз дәл белгіленуі тиіс.";

describe("code point offsets", () => {
  it("counts code points, not UTF-16 units", () => {
    expect(codePointLength("Әә𝔸😀")).toBe(4);
    expect("Әә𝔸😀".length).toBe(6);
  });

  it("slices the server range exactly when astral characters precede it", () => {
    const quote = "Осы тармақтағы дәйексөз дәл белгіленуі тиіс.";
    const start = Array.from(ASTRAL).join("").indexOf(quote); // UTF-16 index
    const cpStart = Array.from(ASTRAL.slice(0, start)).length;
    expect(cpStart).toBe(start - 2);
    expect(sliceCodePoints(ASTRAL, cpStart, cpStart + Array.from(quote).length)).toBe(quote);
    // Using code points as UTF-16 indices would shift the highlight:
    expect(ASTRAL.slice(cpStart, cpStart + quote.length)).not.toBe(quote);
  });

  it("maps several offsets in any order and rejects out-of-range ones", () => {
    expect(cpToUtf16("a𝔸b", [3, 0, 2, 1, 4])).toEqual([4, 0, 3, 1, -1]);
    expect(toUtf16Range("abc", { start: 1, end: 5 })).toBeNull();
    expect(toUtf16Range("abc", { start: 2, end: 2 })).toBeNull();
    expect(toUtf16Range("abc", { start: -1, end: 2 })).toBeNull();
    expect(toUtf16Range("a𝔸b", { start: 1, end: 3 })).toEqual({ from: 1, to: 4 });
  });
});

describe("display blocks", () => {
  const text =
    "1. Жұмыскер мыналарға құқылы: 1) демалыс; 2) ақы алу. 2. Осы Кодекстің 109-бабында көрсетілген мөлшерде ақы төленеді. 3. Үшінші тармақ.";

  it("never adds or removes characters", () => {
    const blocks = displayBlocks(text);
    expect(blocks.map((b) => text.slice(b.from, b.to)).join("")).toBe(text);
    expect(blocks[0]!.from).toBe(0);
    expect(blocks[blocks.length - 1]!.to).toBe(text.length);
  });

  it("starts numbered points and sub-points on new blocks", () => {
    const starts = displayBlocks(text).map((b) => text.slice(b.from, b.from + 3));
    expect(starts).toEqual(["1. ", "1) ", "2) ", "2. ", "3. "]);
  });

  it("does not split on article references such as 109-бабында", () => {
    expect(displayBlocks("Осы Кодекстің 109-бабында 5. тармақ емес").length).toBe(1);
  });

  it("cuts pieces at highlight borders inside a block", () => {
    const p = pieces(0, 10, { from: 3, to: 6 }, null);
    expect(p.map((x) => [x.from, x.to, x.mark])).toEqual([
      [0, 3, false],
      [3, 6, true],
      [6, 10, false],
    ]);
  });
});
