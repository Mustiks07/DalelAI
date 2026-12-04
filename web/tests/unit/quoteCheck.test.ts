import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { sliceCodePoints, utf16ToCp } from "../../src/lib/codepoints";
import { charDetail, checkQuote, compareWords, withoutSpacing, type QuoteCheck } from "../../src/lib/quoteCheck";

// The competition article, fixed from the pinned corpus (tests/fixtures), and the
// evidence quote the example case saved for it (public/examples/holiday-case.json).
const fixture = JSON.parse(fs.readFileSync(new URL("../fixtures/K1500000414-109.json", import.meta.url), "utf8"));
const ARTICLE: string = fixture.record.text;
const example = JSON.parse(fs.readFileSync(new URL("../../public/examples/holiday-case.json", import.meta.url), "utf8"));
const EVIDENCE = example.case.versions[0].answer.data.claims[1].evidence[0];

// Synthetic texts of the API test double (tests/mock-api/fixtures.mjs).
const DEMO5 =
  "1. Жыл сайынғы ақылы демалыстың ұзақтығы оған тура келген мереке күндері есепке алынбай, күнтізбелік күндермен есептеледі. 2. Демалыс ақысы ол басталғанға дейін үш жұмыс күнінен кешіктірілмей төленеді, ал демалыс кестеден тыс берілген жағдайда ол берілген күннен бастап үш жұмыс күнінен кешіктірілмей төленеді.";
const DEMO9 =
  "1. Белгі 𝔸 және 😀 таңбалары кодтық нүктелер мен UTF-16 бірліктерінің айырмасын тексереді. 2. Осы тармақтағы дәйексөз дәл белгіленуі тиіс.";
function longText(): string {
  const parts: string[] = [];
  for (let i = 1; i <= 640; i++) {
    parts.push(
      `${i}. Ұзын мәтіннің ${i}-тармағы: жергілікті атқарушы орган өтінішті қарап, өтініш берушіге жазбаша жауап жібереді, ал мерзімі өткен жағдайда ол себебін түсіндіреді және қайта қарау тәртібін көрсетеді.`,
    );
  }
  parts[600] = "601. Ұзын баптағы іздеген сөйлем: өтініш он бес жұмыс күні ішінде қаралады, ал күрделі жағдайда мерзім бір айға дейін ұзартылуы мүмкін.";
  return parts.join(" ");
}

function changed(result: QuoteCheck) {
  if (result.kind !== "close") throw new Error(`expected close, got ${result.kind}`);
  return result.comparison.changes.map((c) => [c.source, c.quote]);
}

/** Every located range must give back its own characters through the code point offsets. */
function rangesHold(text: string, result: QuoteCheck): void {
  const places = "found" in result ? result.found : "candidates" in result ? result.candidates : [];
  for (const p of places) {
    expect(sliceCodePoints(text, p.start, p.end)).toBe(p.text);
    expect(text.slice(p.from, p.to)).toBe(p.text);
  }
}

describe("incoming quote: the competition article K1500000414:109", () => {
  it("the fixed original is the pinned corpus record and the example's evidence quote is its 0–289 range", () => {
    expect(fixture.sha256).toBe("dcbe58cb4ee6c9b2862102d05d1543035f0806576fb5d9aee56155d759f1d0e0");
    expect(EVIDENCE.doc_id).toBe("K1500000414:109");
    expect(sliceCodePoints(ARTICLE, EVIDENCE.start, EVIDENCE.end)).toBe(EVIDENCE.quote);
  });

  it("the original quote is verbatim at 0–289", () => {
    const r = checkQuote(ARTICLE, EVIDENCE.quote);
    expect(r.kind).toBe("exact");
    if (r.kind !== "exact") return;
    expect(r.total).toBe(1);
    expect(r.found[0]).toMatchObject({ start: 0, end: 289, startWord: null, endWord: null });
    expect(r.found[0]!.text).toBe(EVIDENCE.quote);
    rangesHold(ARTICLE, r);
  });

  it("«бір жарым» replaced by «екі» is not verbatim: both expressions are shown, range 0–289", () => {
    const forged = EVIDENCE.quote.replace("бір жарым", "екі");
    const r = checkQuote(ARTICLE, forged);
    expect(changed(r)).toEqual([["бір жарым", "екі"]]);
    if (r.kind !== "close") return;
    expect(r.found).toHaveLength(1);
    expect(r.found[0]).toMatchObject({ start: 0, end: 289 });
    expect(r.comparison.source.filter((s) => s.changed).map((s) => s.text)).toEqual(["бір жарым"]);
    expect(r.comparison.quote.filter((s) => s.changed).map((s) => s.text)).toEqual(["екі"]);
    expect(r.comparison.quote.map((s) => s.text).join("")).toBe(forged);
    expect(r.comparison.source.map((s) => s.text).join("")).toBe(ARTICLE);
    rangesHold(ARTICLE, r);
  });

  it("changed spaces and line breaks are marked separately and keep the original coordinates", () => {
    const spaced = EVIDENCE.quote
      .replace("мөлшерде, бірақ", "мөлшерде,\nбірақ")
      .replace("негізге алына", "негізге  алына")
      .replace("ақы төлеу", "ақы төлеу")
      .replace("еседен төмен", "еседентөмен");
    const r = checkQuote(ARTICLE, `  ${spaced}\n`);
    expect(r.kind).toBe("spacing");
    if (r.kind !== "spacing") return;
    expect(r.found[0]).toMatchObject({ start: 0, end: 289 });
    expect(r.found[0]!.text).toBe(ARTICLE);
    rangesHold(ARTICLE, r);
  });

  it.each([
    ["a lost negation", "болмайтын", "болатын"],
    ["a Kazakh letter", "жұмыскердің", "жумыскердің"],
    ["punctuation", "(сағаттық)", "(сағаттық"],
    ["a capital letter", "Мереке және", "мереке және"],
    ["a significant word", "төмен", "жоғары"],
  ])("%s is never verbatim or spacing", (_label, from, to) => {
    const r = checkQuote(ARTICLE, EVIDENCE.quote.replace(from, to));
    expect(r.kind).toBe("close");
    expect(changed(r)).toHaveLength(1);
    rangesHold(ARTICLE, r);
  });

  it("a one-letter change is pointed out inside the word", () => {
    const r = checkQuote(ARTICLE, EVIDENCE.quote.replace("жұмыскердің", "жумыскердің"));
    if (r.kind !== "close") throw new Error(r.kind);
    const c = r.comparison.changes[0]!;
    expect(c.sourceParts?.filter((p) => p.changed).map((p) => p.text)).toEqual(["ұ"]);
    expect(c.quoteParts?.filter((p) => p.changed).map((p) => p.text)).toEqual(["у"]);
  });

  it("a shorter excerpt with one substitution maps to the right sub-range", () => {
    const part = "бір жарым еседен төмен болмайтын мөлшерде жүргізіледі.";
    const at = utf16ToCp(ARTICLE, [ARTICLE.indexOf(part)])[0]!;
    const r = checkQuote(ARTICLE, part.replace("бір жарым", "екі"));
    expect(changed(r)).toEqual([["бір жарым", "екі"]]);
    if (r.kind !== "close") return;
    expect(r.found[0]).toMatchObject({ start: at, end: at + Array.from(part).length });
  });
});

describe("incoming quote: edge cases on synthetic texts", () => {
  it("an unrelated phrase has no similar fragment", () => {
    expect(checkQuote(DEMO5, "Жұмыс беруші қызметкерге жыл сайын сыйлық ретінде қосымша ақша береді.")).toMatchObject({
      kind: "none",
      short: false,
    });
    expect(checkQuote(DEMO5, "сыйлық береді")).toMatchObject({ kind: "none", short: true });
    expect(checkQuote(DEMO5, "   \n")).toEqual({ kind: "empty" });
  });

  it("two identical fragments are both listed with context, in text order", () => {
    const r = checkQuote(DEMO5, "үш жұмыс күнінен кешіктірілмей төленеді");
    expect(r.kind).toBe("exact");
    if (r.kind !== "exact") return;
    expect(r.total).toBe(2);
    expect(r.found[0]!.start).toBeLessThan(r.found[1]!.start);
    expect(r.found[0]!.before).toContain("басталғанға дейін");
    expect(r.found[1]!.before).toContain("берілген күннен бастап");
    rangesHold(DEMO5, r);
  });

  it("two identical fragments with the same change: one comparison, both places to choose", () => {
    const r = checkQuote(DEMO5, "үш жұмыс күнінен кешіктірілмей төленбейді");
    expect(changed(r)).toEqual([["төленеді", "төленбейді"]]);
    if (r.kind !== "close") return;
    expect(r.found).toHaveLength(2);
    rangesHold(DEMO5, r);
  });

  it("a quote after astral characters gets code point offsets, not UTF-16 ones", () => {
    const quote = "Осы тармақтағы дәйексөз дәл белгіленуі тиіс.";
    const r = checkQuote(DEMO9, quote);
    if (r.kind !== "exact") throw new Error(r.kind);
    const utf16 = DEMO9.indexOf(quote);
    expect(r.found[0]!.start).toBe(utf16 - 2);
    expect(r.found[0]!.end).toBe(utf16 - 2 + quote.length);
    rangesHold(DEMO9, r);
    const astral = checkQuote(DEMO9, "Белгі 𝔸 және 😀 таңбалары кодтық нүктелер");
    expect(astral.kind).toBe("exact");
    rangesHold(DEMO9, astral);
    const swapped = checkQuote(DEMO9, "Белгі 𝔹 және 😀 таңбалары кодтық нүктелер");
    expect(changed(swapped)).toEqual([["𝔸", "𝔹"]]);
    rangesHold(DEMO9, swapped);
  });

  it("a word cut at the edge of a verbatim match is reported with the whole word", () => {
    const r = checkQuote(DEMO5, "кестеден тыс берілген жағдай");
    if (r.kind !== "exact") throw new Error(r.kind);
    expect(r.found[0]!.endWord).toBe("жағдайда");
    expect(r.found[0]!.startWord).toBeNull();
  });

  it("long article: the one changed sentence is found among 640 similar points", () => {
    const text = longText();
    expect(text.length).toBeGreaterThan(100_000);
    const sentence = "өтініш он бес жұмыс күні ішінде қаралады, ал күрделі жағдайда мерзім бір айға дейін ұзартылуы мүмкін.";
    const started = performance.now();
    const r = checkQuote(text, sentence.replace("он бес", "отыз"));
    const elapsed = performance.now() - started;
    expect(changed(r)).toEqual([["он бес", "отыз"]]);
    if (r.kind !== "close") return;
    expect(r.found).toHaveLength(1);
    expect(r.found[0]!.text).toBe(sentence);
    rangesHold(text, r);
    expect(elapsed).toBeLessThan(1500);
  });

  it("long article: a point number that does not exist matches many points equally and is ambiguous", () => {
    const text = longText();
    const r = checkQuote(
      text,
      "Ұзын мәтіннің 9999-тармағы: жергілікті атқарушы орган өтінішті қарап, өтініш берушіге жазбаша жауап жібереді",
    );
    expect(r.kind).toBe("ambiguous");
    if (r.kind !== "ambiguous") return;
    expect(r.candidates.length).toBeGreaterThan(1);
    rangesHold(text, r);
  });
});

describe("incoming quote: helpers", () => {
  it("UTF-16 indices map to code points; an index inside a surrogate pair maps to -1", () => {
    expect(utf16ToCp("а𝔸б", [0, 1, 2, 3, 4, 5])).toEqual([0, 1, -1, 2, 3, -1]);
  });

  it("spacing normalisation keeps the space between two digits", () => {
    expect(withoutSpacing("1 500 теңге\nжәне­").text).toBe("1 500теңгежәне");
    expect(withoutSpacing("1500 теңге").text).toBe("1500теңге");
    expect(checkQuote("Айыппұл 1 500 теңге.", "Айыппұл 1500 теңге.").kind).not.toBe("spacing");
  });

  it("word comparison keeps both texts intact", () => {
    const c = compareWords("бір жарым еседен төмен", "екі еседен төмен емес");
    expect(c.changes).toEqual([
      { source: "бір жарым", quote: "екі" },
      { source: "", quote: "емес" },
    ]);
    expect(c.source.map((s) => s.text).join("")).toBe("бір жарым еседен төмен");
    expect(c.quote.map((s) => s.text).join("")).toBe("екі еседен төмен емес");
  });

  it("character detail only for mostly similar short pairs", () => {
    expect(charDetail("бір жарым", "екі")).toBeNull();
    expect(charDetail("болмайтын", "болатын")?.source.filter((p) => p.changed).map((p) => p.text)).toEqual(["м", "й"]);
  });
});
