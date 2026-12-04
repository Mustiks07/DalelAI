import { describe, expect, it } from "vitest";
import type { Answer, Evidence } from "../../src/api/types";
import fixture from "../fixtures/K1500000414-109.json";
import {
  asksAboutHolidayWork, calculate, findPayBasis, formatMoney, minimumMultiple, parseAmount, quoteScope,
} from "../../src/lib/holidayPay";

const ARTICLE = fixture.record.text;
const nb = (s: string) => s.replace(/ /gu, " ");

const evidence: Evidence = {
  doc_id: "K1500000414:109", chunk_id: "K1500000414:109#0", start: 0, end: [...ARTICLE].length, quote: ARTICLE,
};
const answer = (status: "supported" | "conditional" | "missing", e: Evidence[] = [evidence]): Answer => ({
  question: "q", mode: "C", status: "complete", answer: "a", abstain: false, latency_s: 1, llm_calls: 1, snapshot: "s",
  retrieved: [evidence.chunk_id], citations: [evidence.doc_id],
  claims: [{ part: "Ақшалай төлемнің ең төменгі мөлшері қанша?", text: "…", status, evidence: e }],
});
const checked = (active = true) => [{ evidence, reference: "Еңбек кодексі · 109-бап", active }];

describe("the norm in the quote of K1500000414:109", () => {
  it("reads the minimum multiple 1,5 from «бір жарым еседен төмен болмайтын»", () => {
    expect(minimumMultiple(ARTICLE)).toEqual({ num: 3, den: 2, phrase: "бір жарым еседен төмен болмайтын" });
  });

  it("finds scope, pay and the hourly rate in the quote itself", () => {
    expect(quoteScope(ARTICLE)).toEqual({ holidayWork: true, pay: true, hourly: true });
  });

  it("does not take a multiple that is not stated as a minimum, or two different ones", () => {
    expect(minimumMultiple("ақы бір жарым есе мөлшерде төленеді")).toBeNull();
    expect(minimumMultiple("екі еседен төмен болмайтын, бірақ үш еседен кем болмайтын")).toBeNull();
    expect(minimumMultiple("кемінде екі есе мөлшерде")).toMatchObject({ num: 2, den: 1 });
    expect(minimumMultiple("1,5 еседен төмен болмайтын")).toMatchObject({ num: 15, den: 10 });
  });

  it("overtime with the same multiple is not holiday work", () => {
    const overtime = "Үстеме жұмыс үшін ақы жұмыскердің сағаттық мөлшерлемесі негізге алына отырып, бір жарым еседен төмен болмайтын мөлшерде төленеді.";
    expect(quoteScope(overtime).holidayWork).toBe(false);
    const result = findPayBasis(answer("supported", [{ ...evidence, quote: overtime }]), [{ evidence: { ...evidence, quote: overtime }, reference: "", active: true }]);
    expect(result).toEqual({ reason: "no_quote" });
  });

  it("knows which questions it applies to", () => {
    expect(asksAboutHolidayWork("Мереке күні жұмыс істедім. Ақшалай төлем қанша?")).toBe(true);
    expect(asksAboutHolidayWork("Демалыс ақысы қашан төленеді?")).toBe(false);
  });
});

describe("the basis must be cited, confirmed, checked and in force", () => {
  it("uses the checked quote of a confirmed claim", () => {
    const result = findPayBasis(answer("supported"), checked());
    expect("basis" in result && result.basis).toMatchObject({ docId: "K1500000414:109", claim: 0, evidenceIndex: 0, multiple: { num: 3, den: 2 } });
  });

  it("refuses a repealed article, a quote that failed the check and a part without basis", () => {
    expect(findPayBasis(answer("supported"), checked(false))).toEqual({ reason: "inactive" });
    expect(findPayBasis(answer("supported"), [])).toEqual({ reason: "no_quote" });
    expect(findPayBasis(answer("missing", []), checked())).toEqual({ reason: "no_quote" });
    const shifted = { ...evidence, start: 1, end: evidence.end + 1 };
    expect(findPayBasis(answer("supported", [shifted]), checked())).toEqual({ reason: "no_quote" });
  });

  it("never uses the article number or title alone", () => {
    const titleOnly = { ...evidence, quote: "109-бап. Мереке және демалыс күндеріндегі жұмысқа ақы төлеу" };
    expect(findPayBasis(answer("supported", [titleOnly]), [{ evidence: titleOnly, reference: "", active: true }])).toEqual({ reason: "no_quote" });
  });
});

describe("hours × hourly rate × multiple", () => {
  const k = { num: 3, den: 2 };
  const total = (hours: string, rate: string) => {
    const r = calculate({ hours, rate }, k);
    return "result" in r ? r.result : r.errors;
  };

  it("8 × 2 000 × 1,5 = 24 000 ₸ and 1,5 × 2 000 × 1,5 = 4 500 ₸", () => {
    expect(total("8", "2000")).toMatchObject({ total: nb("24 000 ₸"), formula: `${nb("8 сағ")} × ${nb("2 000 ₸")} × 1,5 = ${nb("24 000 ₸")}`, rounded: false });
    expect(total("1,5", "2 000")).toMatchObject({ total: nb("4 500 ₸"), hours: "1,5" });
    expect(total("1.5", "2000 ₸")).toMatchObject({ total: nb("4 500 ₸") });
    expect(total("8 сағат", "2 000 теңге")).toMatchObject({ total: nb("24 000 ₸") });
  });

  it("rounds once, to a whole tiyn, half up", () => {
    // 0,01 h × 0,01 ₸ × 1,5 = 0,00015 ₸ → 0,00 ₸; 1,33 × 1 000,01 × 1,5 = 1995,019953 → 1 995,02 ₸
    expect(total("1,33", "1000,01")).toMatchObject({ total: nb("1 995,02 ₸"), rounded: true });
    expect(total("0,01", "0,01")).toMatchObject({ total: nb("0 ₸"), rounded: true });
    // 0,5 × 0,01 × 1,5 = 0,0075 → 0,01 (half up)
    expect(total("0,5", "0,01")).toMatchObject({ total: nb("0,01 ₸") });
  });

  it("rejects empty, negative, non-numeric, zero, over-precise and other units", () => {
    expect(total("", "")).toEqual({ hours: "empty", rate: "empty" });
    expect(total("-8", "2000")).toEqual({ hours: "negative" });
    expect(total("сегіз", "2000")).toEqual({ hours: "unit" });
    expect(total("8", "абв")).toEqual({ rate: "unit" });
    expect(total("8..5", "2000")).toEqual({ hours: "not_number" });
    expect(total("0", "2000")).toEqual({ hours: "zero" });
    expect(total("8", "2.000")).toEqual({ rate: "precision" });
    expect(total("1 күн", "2000")).toEqual({ hours: "unit" });
    expect(total("8", "2000 $")).toEqual({ rate: "not_number" });
    expect(total("100000", "2000")).toEqual({ hours: "too_large" });
  });

  it("formats money with grouped thousands and tiyn", () => {
    expect(formatMoney(2_400_000n)).toBe(nb("24 000 ₸"));
    expect(formatMoney(123_456_789n)).toBe(nb("1 234 567,89 ₸"));
    expect(parseAmount("2 000,5", "rate")).toEqual({ value: 200_050n });
  });
});
