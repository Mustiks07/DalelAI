// Optional calculation for the resident's letter: the minimum total pay for hours worked on
// a holiday or day off, at an hourly rate, with the minimum multiple stated in a quote that
// the answer actually cited and that was checked against the full text of an article in
// force. An article name, topic or number alone is never enough; the multiple, the scope
// (work on holidays or days off) and the hourly rate must all be in the checked quote.
//
// Arithmetic is exact: hours and rate are read as decimals with at most two places,
// multiplied as integers (hundredths × tiyn × numerator) and rounded once, at the end, to
// a whole tiyn (half up).

import type { Answer, Evidence } from "../api/types";

export interface Multiple {
  num: number;
  den: number;
  /** As written in the quote, e.g. "бір жарым еседен төмен болмайтын". */
  phrase: string;
}

const WORDS: Record<string, number> = { бір: 1, екі: 2, үш: 3, төрт: 4, бес: 5 };
const MINIMUM = /(?:еседен|есе)\s+(?:төмен|кем)\s+(?:болмайтын|болмауы|емес)/giu;
const AT_LEAST = /кемінде\s+((?:[\p{L}\d.,]+\s+){0,1}[\p{L}\d.,]+)\s+есе/giu;

function wordsToFraction(words: string[]): { num: number; den: number } | null {
  const w = words.map((x) => x.toLocaleLowerCase("kk"));
  if (w.length === 1) {
    const digits = /^(\d{1,2})(?:[.,](\d{1,2}))?$/u.exec(w[0]!);
    if (digits) {
      const decimals = digits[2] ?? "";
      const den = 10 ** decimals.length;
      return { num: Number(digits[1]) * den + Number(decimals || 0), den };
    }
    const n = WORDS[w[0]!];
    return n ? { num: n, den: 1 } : null;
  }
  if (w.length === 2 && w[1] === "жарым") {
    const n = WORDS[w[0]!];
    return n ? { num: 2 * n + 1, den: 2 } : null;
  }
  return null;
}

/** The single minimum multiple stated in a quote, or null when there is none or more than one. */
export function minimumMultiple(quote: string): Multiple | null {
  const found: Multiple[] = [];
  for (const m of quote.matchAll(MINIMUM)) {
    const before = quote.slice(0, m.index).trimEnd().split(/\s+/u);
    for (const take of [2, 1]) {
      const words = before.slice(-take);
      const value = words.length === take ? wordsToFraction(words) : null;
      if (value) {
        found.push({ ...value, phrase: `${words.join(" ")} ${m[0]}` });
        break;
      }
    }
  }
  for (const m of quote.matchAll(AT_LEAST)) {
    const value = wordsToFraction(m[1]!.trim().split(/\s+/u));
    if (value) found.push({ ...value, phrase: m[0] });
  }
  const distinct = new Set(found.map((f) => f.num / f.den));
  if (distinct.size !== 1) return null;
  const [first] = found;
  return first!.num / first!.den > 1 ? first! : null;
}

/** The quote itself states the scope: pay for work on holidays or days off, from an hourly rate. */
export function quoteScope(quote: string): { holidayWork: boolean; pay: boolean; hourly: boolean } {
  return {
    holidayWork: /(?:мереке|мейрам|демалыс)\p{L}*\s+(?:(?:және|не|немесе)\s+(?:мереке|демалыс)\p{L}*\s+)?күн\p{L}*/iu.test(quote)
      && /жұмыс/iu.test(quote),
    pay: /ақы\s|ақысы|ақы$|төлен|төлеу/iu.test(quote),
    hourly: /сағаттық/iu.test(quote),
  };
}

/** The resident's own question is about working on a holiday or a day off. */
export function asksAboutHolidayWork(question: string): boolean {
  const day = /мереке|мейрам|демалыс\s+күн|праздни|выходн/iu.test(question);
  const work = /жұмыс|істед|істеген|еңбек\s+ет|работ/iu.test(question);
  return day && work;
}

/** The question mentions money: used only when the letter offers no day-off/pay choice. */
export function asksAboutPay(question: string): boolean {
  return /ақы|ақша|төле|сома|қанша|теңге|оплат|деньг|сколько/iu.test(question);
}

export interface PayBasis {
  docId: string;
  reference: string;
  quote: string;
  evidence: Evidence;
  claim: number;
  evidenceIndex: number;
  claimStatus: "supported" | "conditional";
  multiple: Multiple;
}

/** A checked source row (see checkLetterSources): the quote matched the article in force. */
export interface CheckedSource {
  evidence: Evidence;
  reference: string;
  active: boolean;
}

export type BasisResult = { basis: PayBasis } | { reason: "no_quote" | "inactive" | "ambiguous" };

/**
 * The pay basis among sources that were passed to the generator, cited by a claim that has
 * a confirmed status, and checked against the article text. Inactive or ambiguous norms
 * are reported, never used.
 */
export function findPayBasis(answer: Answer, checked: CheckedSource[]): BasisResult {
  const candidates: PayBasis[] = [];
  let inactive = false;
  answer.claims.forEach((claim, ci) => {
    if (claim.status !== "supported" && claim.status !== "conditional") return;
    claim.evidence.forEach((e, ei) => {
      const scope = quoteScope(e.quote);
      const multiple = minimumMultiple(e.quote);
      if (!scope.holidayWork || !scope.pay || !scope.hourly || !multiple) return;
      const row = checked.find((r) => sameEvidence(r.evidence, e));
      if (!row) return;
      if (!row.active) {
        inactive = true;
        return;
      }
      candidates.push({
        docId: e.doc_id, reference: row.reference, quote: e.quote, evidence: e, claim: ci, evidenceIndex: ei,
        claimStatus: claim.status as "supported" | "conditional", multiple,
      });
    });
  });
  const values = new Set(candidates.map((c) => c.multiple.num / c.multiple.den));
  if (values.size > 1) return { reason: "ambiguous" };
  if (candidates.length) return { basis: candidates[0]! };
  return { reason: inactive ? "inactive" : "no_quote" };
}

function sameEvidence(a: Evidence, b: Evidence): boolean {
  return a.doc_id === b.doc_id && a.chunk_id === b.chunk_id && a.start === b.start && a.end === b.end && a.quote === b.quote;
}

// ---------------------------------------------------------------------------
// Input and arithmetic

export type InputError = "empty" | "negative" | "not_number" | "precision" | "zero" | "too_large" | "unit";

export const LIMITS = { hours: 10_000n * 100n, rate: 100_000_000n * 100n } as const;

const UNIT = {
  hours: /\s*(?:сағаттан|сағатқа|сағат|сағ\.?|h)$/iu,
  rate: /\s*(?:₸|тг\.?|теңге|теңгеден|tg|kzt)$/iu,
};

/** A decimal with at most two places, in hundredths. Thousands may be grouped with spaces. */
export function parseAmount(raw: string, kind: "hours" | "rate"): { value: bigint } | { error: InputError } {
  let s = raw.replace(/[   ]/gu, " ").trim();
  if (!s) return { error: "empty" };
  if (kind === "rate") s = s.replace(/^₸\s*/u, "");
  s = s.replace(UNIT[kind], "").trim();
  if (/^[-−–]/u.test(s)) return { error: "negative" };
  if (/\p{L}/u.test(s)) return { error: "unit" };
  const m = /^(\d{1,3}(?: \d{3})+|\d+)(?:[.,](\d+))?$/u.exec(s);
  if (!m) return { error: "not_number" };
  const decimals = m[2] ?? "";
  if (decimals.length > 2) return { error: "precision" };
  const value = BigInt(m[1]!.replace(/ /gu, "")) * 100n + BigInt((decimals + "00").slice(0, 2));
  if (value === 0n) return { error: "zero" };
  if (value > LIMITS[kind]) return { error: "too_large" };
  return { value };
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/gu, " ");

/** Hundredths as a Kazakh decimal: 150n → "1,5", 200000n → "2 000". */
export function formatHundredths(value: bigint): string {
  const whole = group((value / 100n).toString());
  const cents = (value % 100n).toString().padStart(2, "0").replace(/0+$/u, "");
  return cents ? `${whole},${cents}` : whole;
}

export function formatMoney(tiyn: bigint): string {
  const whole = group((tiyn / 100n).toString());
  const cents = tiyn % 100n;
  return `${whole}${cents ? "," + cents.toString().padStart(2, "0") : ""} ₸`;
}

export function formatMultiple(m: { num: number; den: number }): string {
  const value = m.num / m.den;
  return Number.isInteger(value) ? String(value) : String(value).replace(".", ",");
}

export interface PayInput {
  hours: string;
  rate: string;
}

export interface PayCalculation {
  hours: string;
  rate: string;
  multiple: string;
  formula: string;
  total: string;
  totalTiyn: bigint;
  /** True when the exact product had a fraction of a tiyn. */
  rounded: boolean;
}

/** hours × rate × multiple, exact, rounded once to a whole tiyn (half up). */
export function calculate(input: PayInput, multiple: { num: number; den: number }):
  { result: PayCalculation } | { errors: Partial<Record<keyof PayInput, InputError>> } {
  const hours = parseAmount(input.hours, "hours");
  const rate = parseAmount(input.rate, "rate");
  const errors: Partial<Record<keyof PayInput, InputError>> = {};
  if ("error" in hours) errors.hours = hours.error;
  if ("error" in rate) errors.rate = rate.error;
  if ("error" in hours || "error" in rate) return { errors };
  // hundredths of an hour × tiyn × num / (100 × den) = tiyn
  const numerator = hours.value * rate.value * BigInt(multiple.num);
  const denominator = 100n * BigInt(multiple.den);
  const total = (2n * numerator + denominator) / (2n * denominator);
  const h = formatHundredths(hours.value);
  const r = formatMoney(rate.value);
  const k = formatMultiple(multiple);
  const t = formatMoney(total);
  return {
    result: {
      hours: h, rate: r, multiple: k, total: t, totalTiyn: total,
      formula: `${h}\u00a0сағ × ${r} × ${k} = ${t}`,
      rounded: numerator % denominator !== 0n,
    },
  };
}

export const INPUT_ERRORS: Record<keyof PayInput, Record<InputError, string>> = {
  hours: {
    empty: "Жұмыс істеген сағат санын жазыңыз.",
    negative: "Сағат саны теріс бола алмайды.",
    not_number: "Сағат санын сан түрінде жазыңыз, мысалы 8 немесе 1,5.",
    precision: "Үтірден кейін ең көбі екі цифр жазыңыз.",
    zero: "Сағат саны нөлден үлкен болуы керек.",
    too_large: "Сағат саны тым үлкен. Мәнді тексеріңіз.",
    unit: "Мұнда тек сағат санын жазыңыз. Күн немесе басқа өлшем бірлігі есепке алынбайды.",
  },
  rate: {
    empty: "Бір сағаттық мөлшерлемені теңгемен жазыңыз.",
    negative: "Мөлшерлеме теріс бола алмайды.",
    not_number: "Мөлшерлемені сан түрінде жазыңыз, мысалы 2000 немесе 2 000,50.",
    precision: "Тиынды ең көбі екі цифрмен жазыңыз.",
    zero: "Мөлшерлеме нөлден үлкен болуы керек.",
    too_large: "Мөлшерлеме тым үлкен. Мәнді тексеріңіз.",
    unit: "Мұнда бір сағаттық мөлшерлемені тек теңгемен жазыңыз.",
  },
};

export const RESULT_LABEL = "Көрсетілген сағаттар үшін мысал шарттарындағы ең төменгі жалпы сома";
export const RESULT_LIMITS = "Бұл өндіріп алынатын сома да, салық есебі де емес. Бұрын төленген сомамен айырма бөлек шама.";
