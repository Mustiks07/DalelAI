import { describe, expect, it } from "vitest";
import { locatePart, questionBlocks } from "../../src/lib/parts";

const Q = "Мереке күні жұмыс істедім. Оның орнына басқа демалыс күнін таңдай аламын ба? Маған қосымша қанша төленеді?";

describe("question parts", () => {
  it("splits blocks like the server: each ends with its question mark", () => {
    const blocks = questionBlocks(Q).map((b) => Q.slice(b.start, b.end));
    expect(blocks).toEqual([
      "Мереке күні жұмыс істедім. Оның орнына басқа демалыс күнін таңдай аламын ба?",
      "Маған қосымша қанша төленеді?",
    ]);
    expect(questionBlocks("  Бір? Екі  ").map((b) => b.start)).toEqual([2, 7]);
    expect(questionBlocks("Сұрақ белгісіз мәтін")).toEqual([{ start: 0, end: 20 }]);
  });

  it("finds a verbatim part first", () => {
    const r = locatePart(Q, " Маған қосымша қанша төленеді? ", 1);
    expect(r?.how).toBe("text");
    expect(Q.slice(r!.start, r!.end)).toBe("Маған қосымша қанша төленеді?");
  });

  it("falls back to the claim's section when the model paraphrased the part", () => {
    const r = locatePart(Q, "Қанша ақы төленеді?", 2);
    expect(r).toEqual({ start: Q.indexOf("Маған"), end: Q.length, how: "section" });
  });

  it("returns null when neither the text nor the section is usable", () => {
    expect(locatePart(Q, "Басқа сұрақ?", 5)).toBeNull();
    expect(locatePart(Q, "Басқа сұрақ?", null)).toBeNull();
    expect(locatePart(Q, "", 0)).toBeNull();
  });

  it("uses UTF-16 indices that a textarea selection accepts, also after astral characters", () => {
    const text = "𝔸 мәтін? Екінші бөлік?";
    const r = locatePart(text, "Екінші бөлік?")!;
    expect(text.slice(r.start, r.end)).toBe("Екінші бөлік?");
  });
});
