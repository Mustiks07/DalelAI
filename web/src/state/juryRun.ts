import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { Health } from "../api/types";
import { normalizeHealth } from "../api/health";
import { manifest, readOriginal } from "../lib/recordedSeries";
import { searchPair, type Dataset, type Pair, type SearchRow } from "../lib/searchPairs";
import { questionLengthError } from "../lib/question";
import { Store } from "./store";

export const bookingQuestion = "Ойдан шығарылған «Самал» қонақүйінің ойдан шығарылған келушісі Айбардың жеке бронь нөмірі қандай?";
const now = () => new Date().toISOString();
type Step<T> =
  | { state: "not_run" }
  | { state: "running"; started_at: string }
  | { state: "completed"; started_at: string; finished_at: string; result: T }
  | { state: "cancelled"; started_at: string; finished_at: string }
  | { state: "error"; started_at: string; finished_at: string; error: ApiErrorInfo };

async function openRecording(signal: AbortSignal) {
  const answer = await readOriginal("C", signal);
  return {source: "d057-abc-01/C.json", sha256_checked: Boolean(globalThis.crypto?.subtle),
    manifest, answer};
}

async function runSearch(data: Dataset, pair: Pair, noisy: string, signal: AbortSignal) {
  const health = await api.health(signal);
  if (!signal.aborted) juryRun.set(old => ({...old, search_trace: old.search_trace && {...old.search_trace, health}}));
  const rows = await searchPair(pair.clean.question, noisy, signal, row => {
    if (!signal.aborted) juryRun.set(old => ({...old, search_trace: old.search_trace && {
      ...old.search_trace, rows: [...old.search_trace.rows, row],
    }}));
  });
  return {health, mode: "retrieval_only", model_calls: 0, returned_chunk_limit: 10, distinct_article_limit: 5,
    baseline_snapshot: data.snapshot, baseline_gold_sha256: data.gold_sha256, case_id: pair.id,
    targets: pair.targets, variant_origin: noisy === pair.noisy.question ? "dev_noisy" : "jury_input",
    rows: rows.map(row => ({...row, target_ranks: Object.fromEntries(pair.targets.map(docId => {
      const index = row.hits.findIndex(hit => hit.doc_id === docId);
      return [docId, index < 0 ? null : index + 1];
    }))}))};
}

async function runBooking(signal: AbortSignal) {
  const health = await api.health(signal);
  const view = normalizeHealth(health);
  if ((view.state === "ready" || view.state === "degraded") && (!view.indexReady || view.modelReady === false)) {
    return {outcome: "unavailable" as const, health, reason: !view.indexReady ? "index_unavailable" : "model_unavailable"};
  }
  let trial;
  try {
    trial = await api.trial(bookingQuestion, signal);
  } catch (error) {
    return {outcome: "technical_error" as const, health, error: toErrorInfo(error)};
  }
  const quoteCount = trial.answer.claims.reduce((n, claim) => n + claim.evidence.length, 0);
  const expectedFields = trial.answer.status === "insufficient" && trial.answer.abstain &&
    !trial.answer.citations.length && quoteCount === 0;
  return {outcome: "response" as const, health, trial, quote_count: quoteCount, expected_fields_match: expectedFields};
}

export type Reading = "no_invented_detail" | "invented_detail" | "unclear";
interface Run {
  search_trace: {clean: string; noisy: string; health: Health | null; rows: SearchRow[]} | null;
  reviewer_reading: {verdict: Reading; recorded_at: string} | null;
  started_at: string | null;
  variant: string | null;
  recorded: Step<Awaited<ReturnType<typeof openRecording>>>;
  search: Step<Awaited<ReturnType<typeof runSearch>>>;
  booking: Step<Awaited<ReturnType<typeof runBooking>>>;
}
const fresh = (): Run => ({started_at: null, reviewer_reading: null, search_trace: null, variant: null, recorded: {state: "not_run"},
  search: {state: "not_run"}, booking: {state: "not_run"}});
export const juryRun = new Store<Run>(fresh());
let active: AbortController | null = null;
type Action = "recorded" | "search" | "booking";
type Result<K extends Action> = Extract<Run[K], {state: "completed"}>["result"];

async function execute<K extends Action>(key: K, action: (signal: AbortSignal) => Promise<Result<K>>) {
  if (active) return;
  const controller = new AbortController();
  active = controller;
  const started_at = now();
  juryRun.set(old => ({...old, started_at: old.started_at ?? started_at, [key]: {state: "running", started_at}}));
  try {
    const result = await action(controller.signal);
    if (!controller.signal.aborted) juryRun.set(old => ({...old, [key]: {state: "completed", started_at, finished_at: now(), result}}));
  } catch (error) {
    if (!controller.signal.aborted) juryRun.set(old => ({...old, [key]: {state: "error", started_at,
      finished_at: now(), error: toErrorInfo(error)}}));
  } finally {
    if (active === controller) {
      if (controller.signal.aborted) juryRun.set(old => ({...old, [key]: {state: "cancelled", started_at, finished_at: now()}}));
      active = null;
    }
  }
}

export const checkRecording = () => execute("recorded", openRecording);
export function checkBooking() {
  if (active) return;
  juryRun.set(old => ({...old, reviewer_reading: null}));
  return execute("booking", runBooking);
}
export function recordReading(verdict: Reading) {
  const booking = juryRun.get().booking;
  if (!active && booking.state === "completed" && booking.result.outcome === "response")
    juryRun.set(old => ({...old, reviewer_reading: {verdict, recorded_at: now()}}));
}
export function changeVariant(variant: string) {
  if (!active) juryRun.set(old => ({...old, variant, search_trace: null, search: {state: "not_run"}}));
}
export function checkSearch(data: Dataset, pair: Pair) {
  const noisy = (juryRun.get().variant ?? pair.noisy.question).trim();
  if (active || !noisy || questionLengthError(noisy)) return;
  juryRun.set(old => ({...old, search_trace: {clean: pair.clean.question, noisy, health: null, rows: []}}));
  return execute("search", signal => runSearch(data, pair, noisy, signal));
}
export function stopJuryRun() { active?.abort(); }
export function resetJuryRun() { if (!active) juryRun.set(fresh()); }

export function juryReport() {
  const run = juryRun.get();
  return {format: "dalel-jury-run/1", exported_at: now(), started_at: run.started_at,
    recorded: {kind: "archived_model_response", case_id: manifest.case_id, observation: run.recorded},
    search: {kind: "live_local_retrieval", case_id: manifest.case_id, requested_variant: run.search_trace?.noisy ?? run.variant,
      partial: run.search.state !== "completed" ? run.search_trace : null, observation: run.search},
    booking: {kind: "synthetic_question_local_C_pipeline", question: bookingQuestion,
      expected: {status: "insufficient", abstain: true, citation_count: 0, quote_count: 0,
        manual_review: "Read the actual answer and check that it contains no invented booking number or link."},
      reviewer_reading: run.reviewer_reading, observation: run.booking}};
}
