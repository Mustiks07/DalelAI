import type { Answer, Mode } from "../api/types";
import manifest from "../../../docs/evaluation/observations/d057-abc-01/manifest.json";
import manifestUrl from "../../../docs/evaluation/observations/d057-abc-01/manifest.json?url";
import aUrl from "../../../docs/evaluation/observations/d057-abc-01/A.json?url";
import bUrl from "../../../docs/evaluation/observations/d057-abc-01/B.json?url";
import cUrl from "../../../docs/evaluation/observations/d057-abc-01/C.json?url";
import { keyedError } from "../i18n";
import reviewUrl from "../../../docs/runtime.md?url";

export { manifest, manifestUrl, reviewUrl };
export const modes = ["A", "B", "C"] as const;
export const responseFiles: Record<Mode, string> = { A: aUrl, B: bUrl, C: cUrl };

/** Expert findings recorded by the team (Kazakh data). Mode names for display: recorded.mode.* keys. */
export const review = {
  A: {
    name: "Іздеусіз",
    finding: "Дереккөзсіз жауап жазбаша келісімді қате талап етті.",
    detail: "Жауап келісім болмаса мәміле заңды күшін жоғалтады және әкімшілік жауапкершілік туындауы мүмкін дейді. Бұл тұжырымдарға дереккөз келтірілмеген, олар эталондағы ережеге қайшы.",
  },
  B: {
    name: "Базалық іздеу",
    finding: "339-бап табылды. Ереженің маңызды шарты жауаптан түсіп қалды.",
    detail: "339-баптың дәйексөзінде заңда немесе шартта өзгеше көзделуі мүмкін делінген. Жауап осы шартты және бұрынғы несие берушіге төлеудің салдарын түсіріп қалдырды. 325-баптағы кепіл мен негізгі талаптың байланысы да ашылмаған.",
  },
  C: {
    name: "Өзгертілген іздеу",
    finding: "Екі бөлікке де басқа жағдайды реттейтін 276-бап келтірілді.",
    detail: "Модель үшінші жақтың міндеттемені орындауы туралы бір сөйлемді екі рет қолданды. Ол кепіл ұстаушының құқығын беру тәртібін де, борышқорға хабарламаудың салдарын да түсіндірмейді. Модельге 325-бап берілгенімен, жауапта ол қолданылмады.",
  },
} satisfies Record<Mode, { name: string; finding: string; detail: string }>;

export interface Recording {
  answers: Record<Mode, Answer>;
  hashesVerified: boolean;
}

export async function readOriginal(mode: Mode, signal: AbortSignal): Promise<Answer> {
  const response = await fetch(responseFiles[mode], { signal });
  if (!response.ok) throw keyedError("recorded.error.mode.notOpened", { mode });
  const bytes = await response.arrayBuffer();
  const expected = manifest.results[mode];
  if (bytes.byteLength !== expected.bytes) throw keyedError("recorded.error.mode.size", { mode });
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (hex !== expected.sha256) throw keyedError("recorded.error.mode.sha", { mode });
  }
  const answer: Answer = JSON.parse(new TextDecoder().decode(bytes));
  if (answer.mode !== mode || answer.question !== manifest.question || answer.snapshot !== manifest.partner_snapshot ||
      answer.status !== expected.status || answer.latency_s !== expected.latency_s || answer.llm_calls !== expected.llm_calls ||
      JSON.stringify(answer.citations) !== JSON.stringify(expected.citations)) {
    throw keyedError("recorded.error.mode.data", { mode });
  }
  return answer;
}

export async function readRecording(signal: AbortSignal): Promise<Recording> {
  const [A, B, C] = await Promise.all([readOriginal("A", signal), readOriginal("B", signal), readOriginal("C", signal)]);
  return { answers: { A, B, C }, hashesVerified: Boolean(globalThis.crypto?.subtle) };
}
