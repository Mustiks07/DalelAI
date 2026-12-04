import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { Answer, Mode } from "../api/types";
import { manifest } from "../lib/recordedSeries";
import { Store, useStore } from "./store";
import { keyedError } from "../i18n";

type Result = { answer: Answer; at: number };
interface State {
  pending: { mode: Mode; at: number } | null;
  results: Partial<Record<Mode, Result>>;
  errors: Partial<Record<Mode, ApiErrorInfo>>;
}

// Results survive opening a source and returning to this comparison in the same tab.
const state = new Store<State>({ pending: null, results: {}, errors: {} });
let controller: AbortController | null = null;
export const useSeriesRepeat = () => useStore(state, s => s);
export function cancelRepeat() { controller?.abort(); }

export async function repeatMode(mode: Mode): Promise<void> {
  if (controller) return;
  controller = new AbortController();
  const at = Date.now();
  state.set(s => ({ ...s, pending: { mode, at }, errors: { ...s.errors, [mode]: undefined } }));
  try {
    const answer = await api.answer(manifest.question, mode, controller.signal);
    if (answer.question !== manifest.question || answer.mode !== mode) throw keyedError("recorded.error.otherQuestion");
    state.set(s => ({ ...s, results: { ...s.results, [mode]: { answer, at: Date.now() } } }));
  } catch (error) {
    state.set(s => ({ ...s, errors: { ...s.errors, [mode]: toErrorInfo(error) } }));
  } finally {
    controller = null;
    state.set(s => ({ ...s, pending: null }));
  }
}
