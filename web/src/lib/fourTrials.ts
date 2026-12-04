import type { TrialResult, SentSource } from "../api/types";
import { trialIntegrity } from "./evidenceImpact";
import afterChecks from "../../../docs/evaluation/observations/two-source-222d18a/verification.json";
import afterChecksUrl from "../../../docs/evaluation/observations/two-source-222d18a/verification.json?url";
import reverseChecksUrl from "../../../docs/evaluation/observations/two-source-222d18a/reverse-verification.json?url";
import afterReportUrl from "../../../docs/evaluation/observations/CLAIM_SCOPE_REVIEW.md?url";
import beforeChecks from "../../../docs/evaluation/observations/two-source-5c91326/verification.json";
import beforeChecksUrl from "../../../docs/evaluation/observations/two-source-5c91326/verification.json?url";
import beforeReportUrl from "../../../docs/evaluation/observations/TWO_SOURCE_REVIEW.md?url";

export { reverseChecksUrl };
export const caseIds = ["holiday", "marriage"] as const;
export type CaseId = typeof caseIds[number];
export type Variant = "full" | "reduced";
export type Run = TrialResult & { sent: SentSource[] };
export type SeriesId = "before" | "after";
const originals = import.meta.glob<string>(
  "../../../docs/evaluation/observations/two-source-{5c91326,222d18a}/{holiday,marriage}/{full,reduced,reverse}.json",
  {query: "?url", import: "default", eager: true}
);

const beforeReviews = {
  holiday: {
    title: "Мереке күнгі жұмыс",
    full: "85-бап қызметкердің өз қалауымен басқа демалыс күнін алуын, 109-бап ақы таңдағандағы ең төменгі мөлшерді растайды. Екі қорытынды да дұрыс.",
    reduced: "109-бап алынған соң демалыс күні туралы тұжырым сақталды. Екінші бөлікте төлем мөлшерін анықтауға негіз жетіспейтіні ашық айтылды.",
  },
  marriage: {
    title: "Некені тіркеу",
    full: "13-бап екі адамның қатысуын, 31-бап әрқайсысының некеге дейінгі тегін сақтауын растайды. Бірінші қорытынды тіркеу орнын тым қатаң көрсеткен. Ерекше жағдайда екі адамның қатысуымен неке үйде, медициналық немесе өзге ұйымда да тіркелуі мүмкін.",
    reduced: "31-бап алынған соң модель ауыр науқастануды тегін сақтау құқығымен қате байланыстырды. Екінші бөлікте некені бұзу туралы куәлікке сілтеді. Тегін сақтау туралы қорытындыға негіз жетіспейтінін айтуы керек еді.",
  },
};

export interface Series {
  id: SeriesId;
  title: string;
  sha: string;
  checks: typeof beforeChecks;
  checksUrl: string;
  reportUrl: string;
  reviews: typeof beforeReviews;
  reviewedFull: number;
  reviewedPartial: number;
}

const beforeSeries: Series = {
  id: "before", title: "Түзетуге дейін", sha: "5c91326ee4d82e8ba73a3e50c2e3f6bc5235f557",
  checks: beforeChecks, checksUrl: beforeChecksUrl, reportUrl: beforeReportUrl,
  reviews: beforeReviews, reviewedFull: 3, reviewedPartial: 1,
};
export const latestSeries: Series = {
  id: "after", title: "Түзетуден кейін", sha: "222d18a546585a46d8d46e2eb2dc2348d81b5d7c",
  checks: afterChecks, checksUrl: afterChecksUrl, reportUrl: afterReportUrl,
  reviewedFull: 4, reviewedPartial: 2,
  reviews: {
    holiday: {
      title: "Мереке күнгі жұмыс",
      full: "85-бап бойынша жұмыскер басқа демалыс күнін таңдай алады. 109-бап бойынша ақы кемінде күндік не сағаттық мөлшерлеменің бір жарым есесін құрайды. Екі қорытынды да өз сұрағына жауап береді.",
      reduced: "109-бап алынғаннан кейін демалыс күнін таңдау құқығы 85-баппен расталды. Төлемнің ең төменгі мөлшеріне негіз жетіспейтіні көрсетілді, бұл бөлікке дәйексөз келтірілген жоқ.",
    },
    marriage: {
      title: "Некені тіркеу",
      full: "13-баптан екі үзінді берілді. Олар екі адамның қатысуын талап етеді және ерекше жағдайда некені басқа жерде тіркеуге жол береді. 31-баптан келтірілген жеке үзінді әрқайсысының некеге дейінгі тегін сақтау құқығын растайды.",
      reduced: "31-бап алынған соң қатысу туралы ереже мен тіркеу орнына қатысты ерекшелік сақталды. Тегі туралы бөлікке дерек жетіспейтіні көрсетілді. Ол бөлікке дәйексөз берілген жоқ.",
    },
  },
};
export const seriesList = [latestSeries, beforeSeries];

export function originalUrl(series: Series, id: CaseId, variant: Variant | "reverse"): string {
  const key = "../../../docs/evaluation/observations/two-source-" + series.sha.slice(0, 7) + "/" + id + "/" + variant + ".json";
  const url = originals[key];
  if (!url) throw new Error("Серияның бастапқы файлы жинаққа кірмеген.");
  return url;
}

async function readRun(series: Series, id: CaseId, variant: Variant, signal: AbortSignal): Promise<Run> {
  const response = await fetch(originalUrl(series, id, variant), { signal });
  if (!response.ok) throw new Error("JSON файлы ашылмады.");
  const bytes = await response.arrayBuffer();
  const reference = series.checks[id][variant];
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== reference.sha256) throw new Error("Файлдың SHA-256 мәні хаттамаға сәйкес емес.");
  }
  const data: Run = JSON.parse(new TextDecoder().decode(bytes));
  const sentIds = data.sent.map(s => s.chunk_id);
  if (data.answer.mode !== "C" || data.answer.status !== reference.status || data.answer.latency_s !== reference.latency_s ||
      data.answer.llm_calls !== reference.llm_calls || JSON.stringify(data.found.slice(0, 5).map(p => p.doc_id)) !== JSON.stringify(reference.top5) ||
      JSON.stringify(sentIds) !== JSON.stringify(reference.sent) || JSON.stringify(sentIds) !== JSON.stringify(data.answer.retrieved)) {
    throw new Error("Жауап деректері сақталған тексеріске сәйкес емес.");
  }
  return data;
}

export async function readTrialPair(series: Series, id: CaseId, signal: AbortSignal) {
  const [full, reduced] = await Promise.all([readRun(series, id, "full", signal), readRun(series, id, "reduced", signal)]);
  const removed = new Set<string>(series.checks[id].reduced.removed);
  const integrity = trialIntegrity(full, reduced, removed);
  const remaining = full.sent.filter(source => !removed.has(source.chunk_id));
  if (!full.trial_id || full.trial_id !== reduced.trial_id || full.answer.question !== reduced.answer.question ||
      full.answer.snapshot !== reduced.answer.snapshot || JSON.stringify(full.generation) !== JSON.stringify(reduced.generation) ||
      !integrity.sameSearch || integrity.leaked.length || integrity.citedExcluded.length ||
      JSON.stringify(remaining) !== JSON.stringify(reduced.sent) || full.sent.length !== remaining.length + removed.size) {
    throw new Error("Екі жазбаның бастапқы іздеуі немесе алып тасталған үзінділері сәйкес емес.");
  }
  return { full, reduced, removed, hashesVerified: Boolean(globalThis.crypto?.subtle) };
}
export type Pair = Awaited<ReturnType<typeof readTrialPair>>;
