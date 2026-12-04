import type { TrialResult, SentSource } from "../api/types";
import { trialIntegrity } from "./evidenceImpact";
import checks from "../../../docs/evaluation/observations/two-source-5c91326/verification.json";
import checksUrl from "../../../docs/evaluation/observations/two-source-5c91326/verification.json?url";
import reportUrl from "../../../docs/evaluation/observations/TWO_SOURCE_REVIEW.md?url";
import holidayFull from "../../../docs/evaluation/observations/two-source-5c91326/holiday/full.json?url";
import holidayReduced from "../../../docs/evaluation/observations/two-source-5c91326/holiday/reduced.json?url";
import marriageFull from "../../../docs/evaluation/observations/two-source-5c91326/marriage/full.json?url";
import marriageReduced from "../../../docs/evaluation/observations/two-source-5c91326/marriage/reduced.json?url";

export { checks, checksUrl, reportUrl };
export const files = {
  holiday: { full: holidayFull, reduced: holidayReduced },
  marriage: { full: marriageFull, reduced: marriageReduced },
};
export type CaseId = keyof typeof files;
export type Variant = "full" | "reduced";
export type Run = TrialResult & { sent: SentSource[] };

export const reviews = {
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

async function readRun(id: CaseId, variant: Variant, signal: AbortSignal): Promise<Run> {
  const response = await fetch(files[id][variant], { signal });
  if (!response.ok) throw new Error("JSON файлы ашылмады.");
  const bytes = await response.arrayBuffer();
  const reference = checks[id][variant];
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== reference.sha256) throw new Error("Файлдың SHA-256 мәні хаттамаға сәйкес емес.");
  }
  const data: Run = JSON.parse(new TextDecoder().decode(bytes));
  const sentIds = data.sent.map(s => s.chunk_id);
  if (data.answer.mode !== "C" || data.answer.status !== reference.status || data.answer.latency_s !== reference.latency_s ||
      JSON.stringify(sentIds) !== JSON.stringify(reference.sent) || JSON.stringify(sentIds) !== JSON.stringify(data.answer.retrieved)) {
    throw new Error("Жауап деректері сақталған тексеріске сәйкес емес.");
  }
  return data;
}

export async function readTrialPair(id: CaseId, signal: AbortSignal) {
  const [full, reduced] = await Promise.all([readRun(id, "full", signal), readRun(id, "reduced", signal)]);
  const removed = new Set<string>(checks[id].reduced.removed);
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
