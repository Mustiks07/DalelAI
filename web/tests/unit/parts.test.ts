import type { Claim } from "../../src/api/types";
import { describe, expect, it } from "vitest";
import { locatePart, matchRefinedClaim, questionBlocks, staysInPart } from "../../src/lib/parts";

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

describe("one-part refinement provenance", () => {
  const claim=(part: string, section: number | null): Claim => ({part, section, status:"missing", text:"", evidence:[]});
  it("anchors a repeated label only to its own section or leaves an ambiguous match open", () => {
    const text="Құқығым қандай? Құқығым қандай?";
    expect(locatePart(text,"Құқығым қандай?",2)?.start).toBe(text.lastIndexOf("Құқығым"));
    expect(locatePart(text,"Құқығым қандай?")).toBeNull();
    expect(locatePart("Негіз, негіз?","Негіз",1)?.start).toBe(0);
    expect(locatePart("Негіз, Негіз?","Негіз",1)).toBeNull();
  });
  it("preserves surrounding text and the boundary between questions", () => {
    const text="Қашан? Қандай?";
    const range=locatePart(text,"Қашан?",1)!;
    expect(staysInPart(text,"Нақты қашан? Қандай?",range)).toBe(true);
    expect(staysInPart(text,"Қашан? Неге?",range)).toBe(false);
    expect(staysInPart(text,"Қашан Қандай?",range)).toBe(false);
  });
  it("uses exact wording within a shared section and refuses to guess when it is absent", () => {
    const before=[claim("Қатысу",1),claim("Тегі",1)];
    const target={part:"Тегі",section:1};
    expect(matchRefinedClaim(before,[before[1]!,before[0]!],target)).toBe(0);
    expect(matchRefinedClaim(before,[claim("Қатысу",1)],target)).toBeNull();
    expect(matchRefinedClaim(before,[claim("Жаңа",3),claim("Басқа",4)],target)).toBeNull();
    const repeated=[claim("Қашан?",1),claim("Қашан?",2)];
    expect(matchRefinedClaim(repeated,[repeated[0]!],{part:"Қашан?",section:2})).toBeNull();
    expect(matchRefinedClaim(repeated,[repeated[1]!,repeated[0]!],{part:"Қашан?",section:2})).toBe(0);
    expect(matchRefinedClaim([claim("Кім?",1),claim("Қашан?",2)],[claim("Кім?",2)],{part:"Қашан?",section:2})).toBeNull();
    expect(matchRefinedClaim([claim("Тегі",2)],[claim("Жаңаша",2)],{part:"Тегі",section:2})).toBe(0);
  });
});
