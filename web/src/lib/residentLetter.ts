import type { Answer, Article, Evidence } from "../api/types";
import type { Key } from "../i18n";
import { quoteMatches } from "./evidenceAudit";
import { actStatus, docIdOf } from "./labels";
import {
  asksAboutHolidayWork, asksAboutPay, findPayBasis, RESULT_LABEL, RESULT_LIMITS,
  type PayBasis, type PayCalculation,
} from "./holidayPay";

export const holidayRequests = {
  dayOff: {
    label: "Демалыс күні", // letter wording (Kazakh document); buttons use letter.choice.* keys
    text: "Мереке немесе демалыс күніндегі жұмыс үшін басқа демалыс күнін таңдағым келеді. Өтінішті рәсімдеу және демалыс күнін келісу тәртібін жазбаша түсіндіріп беруіңізді сұраймын.",
  },
  pay: {
    label: "Ақшалай төлем",
    text: "Мереке немесе демалыс күніндегі жұмыс үшін ақшалай төлемді таңдағым келеді. Өтінішті рәсімдеу және төлемді есептеу тәртібін жазбаша түсіндіріп беруіңізді сұраймын.",
  },
} as const;
export type HolidayChoice = keyof typeof holidayRequests;

/** What the resident typed into the optional pay calculation. The sum itself is never stored. */
export interface LetterCalculationDraft {
  hours: string;
  rate: string;
  attached: boolean;
}

export interface LetterFields {
  holidayChoice?: HolidayChoice;
  /** Absent in drafts saved before the calculation existed. */
  calculation?: LetterCalculationDraft;
  recipient: string;
  sender: string;
  circumstances: string;
  question: string;
  unresolved: string;
}

export const blankLetter: LetterFields = {
  recipient: "", sender: "", circumstances: "", question: "", unresolved: "",
};

export const letterTitle = "Түсіндірме беру туралы өтініш";

export interface LetterSource {
  id: string;
  reference: string;
  quote: string;
}

export type SourceCheck =
  | { key: string; docId: string; evidence: Evidence; source: LetterSource; active: boolean }
  | { key: string; docId: string; evidence: Evidence; reason: Key };

export async function checkLetterSources(
  answer: Answer,
  read: (id: string) => Promise<Article>,
): Promise<SourceCheck[]> {
  const evidence = new Map<string, Evidence>();
  for (const claim of answer.claims) {
    for (const e of claim.evidence) {
      const key = JSON.stringify([e.doc_id, e.chunk_id, e.start, e.end, e.quote]);
      evidence.set(key, e);
    }
  }
  return Promise.all([...evidence].map(async ([key, e]): Promise<SourceCheck> => {
    const base = { key, docId: e.doc_id, evidence: e };
    if (!answer.citations.includes(e.doc_id) || !answer.retrieved.includes(e.chunk_id) || docIdOf(e.chunk_id) !== e.doc_id) {
      return { ...base, reason: "letter.reason.notGiven" };
    }
    try {
      const article = await read(e.doc_id);
      if (article.doc_id !== e.doc_id || !quoteMatches(article.text, e)) {
        return { ...base, reason: "letter.reason.mismatch" };
      }
      // The reference goes into the Kazakh document: its words stay Kazakh whatever the screen language.
      const status = actStatus(article.act_status, "kk") + (article.repealed_article ? ", бап алып тасталған" : "");
      return { ...base, active: article.act_status === "in_force" && !article.repealed_article, source: {
        id: article.doc_id,
        reference: [article.act_title_ru, article.title, article.doc_id, status].filter(Boolean).join(" · "),
        quote: e.quote,
      } };
    } catch {
      return { ...base, reason: "letter.reason.unavailable" };
    }
  }));
}

/** An elective request is meaningful only for a matching resident question and a verified, active provision. */
export function hasHolidayChoice(original: string, checks: SourceCheck[]): boolean {
  const relevantDay = /мереке|мейрам|демалыс\s+күн|праздни|выходн|отгул/iu.test(original);
  const relevantWork = /жұмыс|істед|істеген|еңбек\s+ет|басқа\s+демалыс|отгул|работ/iu.test(original);
  return relevantDay && relevantWork && checks.some(row => {
    if (!("source" in row) || !row.active) return false;
    const quote = row.source.quote;
    return /(?:мереке|демалыс)\s+/iu.test(quote) && /жұмыс/iu.test(quote)
      && /қалауы\s+бойынша|таңдауы\s+бойынша/iu.test(quote)
      && /басқа\s+демалыс\s+күн/iu.test(quote) && /немесе/iu.test(quote) && /ақы\s+төле/iu.test(quote);
  });
}

export type PayState =
  /** The question is not about pay for work on a holiday or day off. */
  | { kind: "hidden" }
  | { kind: "checking" }
  /** The resident chose a day off: no amount goes into the letter. */
  | { kind: "day_off" }
  /** The letter offers the day-off / pay choice and money is not chosen yet. */
  | { kind: "choose" }
  | { kind: "unavailable"; reason: "no_quote" | "inactive" | "ambiguous" }
  | { kind: "ready"; basis: PayBasis };

/** When the optional calculation may be shown, and on which checked quote it rests. */
export function payState(answer: Answer, original: string, checks: SourceCheck[] | null, choice?: HolidayChoice): PayState {
  if (!asksAboutHolidayWork(original)) return { kind: "hidden" };
  if (checks === null) return { kind: "checking" };
  if (choice === "dayOff") return { kind: "day_off" };
  const offered = hasHolidayChoice(original, checks);
  if (offered && choice !== "pay") return { kind: "choose" };
  if (!offered && !asksAboutPay(original)) return { kind: "hidden" };
  const checked = checks.flatMap((row) => "source" in row ? [{ evidence: row.evidence, reference: row.source.reference, active: row.active }] : []);
  const found = findPayBasis(answer, checked);
  return "basis" in found ? { kind: "ready", basis: found.basis } : { kind: "unavailable", reason: found.reason };
}

/** A calculation that may go into the letter: computed now from the current basis and inputs. */
export interface LetterPay {
  basis: PayBasis;
  result: PayCalculation;
}

export interface LetterParagraph {
  role: "address" | "title" | "heading" | "body" | "reference" | "quote";
  text: string;
}

/** The on-screen preview, print and the Word document use exactly the same paragraphs. */
export function letterParagraphs(fields: LetterFields, sources: LetterSource[], pay: LetterPay | null = null): LetterParagraph[] {
  const out: LetterParagraph[] = [];
  const section = (label: string, value: string) => {
    if (!value.trim()) return;
    out.push({ role: "heading", text: label });
    for (const line of value.trim().split(/\r\n|\r|\n/)) out.push({ role: "body", text: line });
  };
  if (fields.recipient.trim()) out.push({ role: "address", text: "Кімге: " + fields.recipient.trim() });
  if (fields.sender.trim()) out.push({ role: "address", text: "Кімнен: " + fields.sender.trim() });
  out.push({ role: "title", text: letterTitle }, { role: "body", text: "Төмендегі сұрағым бойынша жазбаша түсіндірме беруіңізді сұраймын." });
  section("Жағдайым", fields.circumstances);
  section("Сұрағым", fields.question);
  section("Қосымша нақтылағым келетін мәселе", fields.unresolved);
  if (pay) {
    const r = pay.result;
    out.push(
      { role: "heading", text: "Ақшалай төлемнің ең төменгі есебі" },
      { role: "body", text: `Жұмыс істеген сағат: ${r.hours}` },
      { role: "body", text: `Бір сағаттық мөлшерлеме: ${r.rate}` },
      { role: "body", text: `Ең төменгі еселік: ${r.multiple} (баптағы «${pay.basis.multiple.phrase}»)` },
      { role: "body", text: `Есептеу: ${r.formula}` },
      { role: "body", text: `${RESULT_LABEL}: ${r.total}.${r.rounded ? " Сома тиынға дейін дөңгелектенді." : ""}` },
      { role: "body", text: RESULT_LIMITS },
      { role: "reference", text: "Есептің негізі: " + pay.basis.reference },
      { role: "quote", text: pay.basis.quote },
    );
  }
  if (sources.length) {
    out.push({ role: "heading", text: "Өтінішке қоса берілген дәйексөздер" });
    for (const s of sources) {
      out.push({ role: "reference", text: s.reference }, { role: "quote", text: s.quote });
    }
  }
  return out;
}
