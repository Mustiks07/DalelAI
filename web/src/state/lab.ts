import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { Answer, Mode, Passage, TrialResult } from "../api/types";
import { Store, useStore } from "./store";
import type { RunState } from "./session";

// Expert lab state. Every value here is a fresh computation on the live API.

export const LAB_KEY = "dalel.lab.v1";
export const LAB_SEARCH_LIMIT = 10;

export interface Timed {
  startedAt?: number;
  finishedAt?: number;
  error?: ApiErrorInfo;
  state: RunState;
}

export interface LabSearch extends Timed {
  items: Passage[];
}

export interface LabAnswer extends Timed {
  data?: Answer;
}

export interface Ablation extends Timed {
  id: string;
  exclude: string[];
  data?: TrialResult;
}

export interface LabTrial extends Timed {
  question?: string;
  data?: TrialResult;
  ablations: Ablation[];
}

export interface LabState {
  question: string;
  ranQuestion: string;
  search: Record<"B" | "C", LabSearch>;
  answers: Record<"B" | "C", LabAnswer>;
  trial: LabTrial;
}

const empty = (): LabState => ({
  question: "",
  ranQuestion: "",
  search: { B: { state: "idle", items: [] }, C: { state: "idle", items: [] } },
  answers: { B: { state: "idle" }, C: { state: "idle" } },
  trial: { state: "idle", ablations: [] },
});

function revive(raw: unknown): LabState | null {
  if (!raw || typeof raw !== "object" || !("trial" in raw)) return null;
  const s = raw as LabState;
  const fix = <T extends Timed>(t: T): T =>
    t.state === "pending" ? { ...t, state: "error", error: { kind: "aborted", code: "interrupted", message: "", status: 0 } } : t;
  return {
    ...s,
    search: { B: fix(s.search.B), C: fix(s.search.C) },
    answers: { B: fix(s.answers.B), C: fix(s.answers.C) },
    trial: { ...fix(s.trial), ablations: s.trial.ablations.map(fix) },
  };
}

export const lab = new Store<LabState>(empty(), LAB_KEY, revive);

export function useLab<S>(select: (s: LabState) => S): S {
  return useStore(lab, select);
}

let controller = new AbortController();

function fresh(): AbortSignal {
  controller.abort();
  controller = new AbortController();
  return controller.signal;
}

export function setLabQuestion(question: string): void {
  lab.set((s) => ({ ...s, question }));
}

export function cancelLab(): void {
  controller.abort();
}

export async function compareSearch(question: string): Promise<void> {
  const signal = fresh();
  const startedAt = Date.now();
  lab.set((s) => ({
    ...s,
    ranQuestion: question,
    search: { B: { state: "pending", items: [], startedAt }, C: { state: "pending", items: [], startedAt } },
  }));
  await Promise.all(
    (["B", "C"] as const).map(async (mode) => {
      try {
        const r = await api.search(question, mode, LAB_SEARCH_LIMIT, signal);
        lab.set((s) => ({ ...s, search: { ...s.search, [mode]: { state: "done", items: r.items ?? [], startedAt, finishedAt: Date.now() } } }));
      } catch (e) {
        lab.set((s) => ({ ...s, search: { ...s.search, [mode]: { state: "error", items: [], error: toErrorInfo(e), startedAt, finishedAt: Date.now() } } }));
      }
    }),
  );
}

/** B then C, one after the other: the single local generator is not shared during a timing. */
export async function compareAnswers(question: string): Promise<void> {
  const signal = fresh();
  lab.set((s) => ({ ...s, ranQuestion: question, answers: { B: { state: "pending" }, C: { state: "idle" } } }));
  for (const mode of ["B", "C"] as Mode[]) {
    if (signal.aborted) break;
    const startedAt = Date.now();
    lab.set((s) => ({ ...s, answers: { ...s.answers, [mode]: { state: "pending", startedAt } } }));
    try {
      const data = await api.answer(question, mode, signal);
      lab.set((s) => ({ ...s, answers: { ...s.answers, [mode]: { state: "done", data, startedAt, finishedAt: Date.now() } } }));
    } catch (e) {
      lab.set((s) => ({ ...s, answers: { ...s.answers, [mode]: { state: "error", error: toErrorInfo(e), startedAt, finishedAt: Date.now() } } }));
    }
  }
}

export async function startTrial(question: string): Promise<void> {
  const signal = fresh();
  const startedAt = Date.now();
  lab.set((s) => ({ ...s, trial: { state: "pending", question, ablations: [], startedAt } }));
  try {
    const data = await api.trial(question, signal);
    lab.set((s) => ({ ...s, trial: { ...s.trial, state: "done", data, finishedAt: Date.now() } }));
  } catch (e) {
    lab.set((s) => ({ ...s, trial: { ...s.trial, state: "error", error: toErrorInfo(e), finishedAt: Date.now() } }));
  }
}

export async function ablate(exclude: string[]): Promise<void> {
  const trialId = lab.get().trial.data?.trial_id;
  if (!trialId || !exclude.length) return;
  const signal = fresh();
  const id = `${Date.now().toString(36)}-${exclude.length}`;
  const startedAt = Date.now();
  const entry: Ablation = { id, exclude: [...exclude], state: "pending", startedAt };
  const update = (patch: Partial<Ablation>) =>
    lab.set((s) => ({
      ...s,
      trial: { ...s.trial, ablations: s.trial.ablations.map((a) => (a.id === id ? { ...a, ...patch } : a)) },
    }));
  lab.set((s) => ({ ...s, trial: { ...s.trial, ablations: [entry, ...s.trial.ablations] } }));
  try {
    const data = await api.ablate(trialId, exclude, signal);
    update({ state: "done", data, finishedAt: Date.now() });
  } catch (e) {
    update({ state: "error", error: toErrorInfo(e), finishedAt: Date.now() });
  }
}

export function resetLab(): void {
  controller.abort();
  lab.set(empty());
  lab.forget();
}
