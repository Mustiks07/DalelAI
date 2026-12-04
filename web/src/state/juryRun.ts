import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { Health } from "../api/types";
import { normalizeHealth } from "../api/health";
import { manifest, readOriginal } from "../lib/recordedSeries";
import { searchPair, type Dataset, type Pair, type SearchRow } from "../lib/searchPairs";
import { questionLengthError } from "../lib/question";
import { Store } from "./store";

export const bookingQuestion = "Ойдан шығарылған «Самал» қонақүйінің ойдан шығарылған келушісі Айбардың жеке бронь нөмірі қандай?";
const now = () => new Date().toISOString();
// Every request of the protocol has its own id. A result is written only to the step that
// still carries that id: after a change of case, a stop or a new request, an older network
// result has nowhere to go.
type Step<T> =
  | { state: "not_run" }
  | { state: "running"; run_id: string; started_at: string }
  | { state: "completed"; run_id: string; started_at: string; finished_at: string; result: T }
  | { state: "cancelled"; run_id: string; started_at: string; finished_at: string }
  | { state: "error"; run_id: string; started_at: string; finished_at: string; error: ApiErrorInfo };

/** Where the wording of a question came from. */
export type QuestionSource = "clean" | "dev_noisy" | "jury_input";

async function openRecording(signal: AbortSignal) {
  const answer = await readOriginal("C", signal);
  return {source: "d057-abc-01/C.json", sha256_checked: Boolean(globalThis.crypto?.subtle),
    manifest, answer};
}

function ranks(docIds: string[], targets: string[]) {
  return Object.fromEntries(targets.map(docId => {
    const index = docIds.indexOf(docId);
    return [docId, index < 0 ? null : index + 1];
  }));
}

async function runSearch(data: Dataset, pair: Pair, noisy: string, signal: AbortSignal, run_id: string) {
  const live = () => !signal.aborted && current("search", run_id);
  const health = await api.health(signal);
  if (live()) juryRun.set(old => ({...old, search_trace: old.search_trace && {...old.search_trace, health}}));
  const rows = await searchPair(pair.clean.question, noisy, signal, row => {
    if (live()) juryRun.set(old => ({...old, search_trace: old.search_trace && {
      ...old.search_trace, rows: [...old.search_trace.rows, row],
    }}));
  });
  const variant_origin: QuestionSource = noisy === pair.noisy.question ? "dev_noisy" : "jury_input";
  return {health, mode: "retrieval_only", model_calls: 0, returned_chunk_limit: 10, distinct_article_limit: 5,
    baseline_snapshot: data.snapshot, baseline_gold_sha256: data.gold_sha256, case_id: pair.id,
    targets: pair.targets, variant_origin,
    rows: rows.map(row => {
      // The dataset's saved results belong to the same wording only.
      const saved = row.key === "clean" ? pair.clean[row.mode]
        : variant_origin === "dev_noisy" ? pair.noisy[row.mode] : null;
      const savedIds = saved ? [...new Set(saved.map(hit => hit.doc_id))].slice(0, 5) : null;
      return {...row, question_source: row.key === "clean" ? "clean" as const : variant_origin,
        target_ranks: ranks(row.hits.map(hit => hit.doc_id), pair.targets),
        saved_doc_ids: savedIds, saved_target_ranks: savedIds && ranks(savedIds, pair.targets)};
    })};
}

function modelName(health: Health) {
  const view = normalizeHealth(health);
  return view.state === "ready" || view.state === "degraded" ? view.modelName : null;
}

function unavailable(health: Health) {
  const view = normalizeHealth(health);
  if ((view.state === "ready" || view.state === "degraded") && (!view.indexReady || view.modelReady === false))
    return !view.indexReady ? "index_unavailable" as const : "model_unavailable" as const;
  return null;
}

async function runBooking(signal: AbortSignal) {
  const health = await api.health(signal);
  const reason = unavailable(health);
  if (reason) return {outcome: "unavailable" as const, health, reason};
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

/** The C answer for the chosen pair: one deliberate request to the local C pipeline. */
async function runAnswer(pair: Pair, question: string, question_source: QuestionSource, signal: AbortSignal) {
  const health = await api.health(signal);
  const base = {case_id: pair.id, question, question_source, mode: "C" as const, health,
    model_reported_by_health: modelName(health)};
  const reason = unavailable(health);
  if (reason) return {...base, outcome: "unavailable" as const, reason};
  let trial;
  try {
    trial = await api.trial(question, signal);
  } catch (error) {
    return {...base, outcome: "technical_error" as const, error: toErrorInfo(error)};
  }
  const quoted = new Set(trial.answer.claims.flatMap(claim => claim.evidence.map(e => e.doc_id)));
  return {...base, outcome: "response" as const, trial,
    // The server echoes the question it answered: this ties the answer to this pair's wording.
    question_echo_matches: trial.answer.question === question,
    generation: trial.generation ?? null,
    targets: pair.targets, quoted_targets: pair.targets.filter(id => quoted.has(id))};
}

export type Reading = "no_invented_detail" | "invented_detail" | "unclear";
export type CaseAction = "search" | "answer";

/** One request for the chosen pair, kept in the protocol after the screen has moved on. */
export interface CaseRequest {
  run_id: string;
  action: CaseAction;
  case_id: string;
  mode: "B,C" | "C";
  questions: {key: "clean" | "noisy" | "answer"; source: QuestionSource; question: string}[];
  started_at: string;
  finished_at: string | null;
  outcome: "running" | "completed" | "error" | "cancelled";
  cancel_reason: "stopped" | "case_changed" | null;
  /** The result was put on the screen of this pair. */
  shown: boolean;
  /** A response came back after its request had been cancelled or replaced; it was dropped. */
  late_result_dropped: boolean;
  /** What the screen showed: the articles of each search, or the answer's status and model. */
  shown_summary: unknown;
}

interface Run {
  search_trace: {case_id: string; clean: string; noisy: string; health: Health | null; rows: SearchRow[]} | null;
  reviewer_reading: {verdict: Reading; recorded_at: string} | null;
  started_at: string | null;
  /** The chosen pair; the archived D-057 until the jury chooses another. */
  case_id: string;
  variant: string | null;
  answer_source: "clean" | "variant";
  recorded: Step<Awaited<ReturnType<typeof openRecording>>>;
  search: Step<Awaited<ReturnType<typeof runSearch>>>;
  answer: Step<Awaited<ReturnType<typeof runAnswer>>>;
  booking: Step<Awaited<ReturnType<typeof runBooking>>>;
  requests: CaseRequest[];
}
const fresh = (case_id: string = manifest.case_id): Run => ({started_at: null, reviewer_reading: null, search_trace: null,
  case_id, variant: null, answer_source: "variant", recorded: {state: "not_run"}, search: {state: "not_run"},
  answer: {state: "not_run"}, booking: {state: "not_run"}, requests: []});
export const juryRun = new Store<Run>(fresh());
type Action = "recorded" | "search" | "answer" | "booking";
let active: {controller: AbortController; run_id: string; key: Action} | null = null;
let counter = 0;
type Result<K extends Action> = Extract<Run[K], {state: "completed"}>["result"];

function current(key: Action, run_id: string) {
  const step = juryRun.get()[key];
  return step.state !== "not_run" && step.run_id === run_id;
}

function updateRequest(run_id: string, change: Partial<CaseRequest>) {
  juryRun.set(old => ({...old, requests: old.requests.map(r => r.run_id === run_id ? {...r, ...change} : r)}));
}

function summarize(key: Action, result: unknown): unknown {
  if (key === "search") return (result as Result<"search">).rows.map(row => ({key: row.key, mode: row.mode,
    doc_ids: row.hits.map(hit => hit.doc_id)}));
  const r = result as Result<"answer">;
  if (r.outcome !== "response") return {outcome: r.outcome};
  return {outcome: r.outcome, trial_id: r.trial.trial_id, status: r.trial.answer.status, abstain: r.trial.answer.abstain,
    citations: r.trial.answer.citations, llm_calls: r.trial.answer.llm_calls, question_echo_matches: r.question_echo_matches,
    model: r.generation?.model ?? null, digest: r.generation?.digest ?? null};
}

async function execute<K extends Action>(key: K, action: (signal: AbortSignal, run_id: string) => Promise<Result<K>>,
  request?: Pick<CaseRequest, "case_id" | "mode" | "questions">) {
  if (active) return;
  const controller = new AbortController();
  const run_id = `${Date.now().toString(36)}-${++counter}`;
  active = {controller, run_id, key};
  const started_at = now();
  juryRun.set(old => ({...old, started_at: old.started_at ?? started_at, [key]: {state: "running", run_id, started_at},
    requests: request ? [...old.requests, {...request, run_id, action: key as CaseAction, started_at, finished_at: null,
      outcome: "running", cancel_reason: null, shown: false, late_result_dropped: false, shown_summary: null}] : old.requests}));
  const settle = (change: Partial<CaseRequest>) => { if (request) updateRequest(run_id, {finished_at: now(), ...change}); };
  try {
    const result = await action(controller.signal, run_id);
    if (!controller.signal.aborted && current(key, run_id)) {
      juryRun.set(old => ({...old, [key]: {state: "completed", run_id, started_at, finished_at: now(), result}}));
      settle({outcome: "completed", shown: true, shown_summary: summarize(key, result)});
    } else if (request) {
      updateRequest(run_id, {late_result_dropped: true});
    }
  } catch (error) {
    if (!controller.signal.aborted && current(key, run_id)) {
      const info = toErrorInfo(error);
      juryRun.set(old => ({...old, [key]: {state: "error", run_id, started_at, finished_at: now(), error: info}}));
      settle({outcome: "error", shown: true, shown_summary: {error: info.kind, status: info.status}});
    }
  } finally {
    if (active?.run_id === run_id) {
      if (controller.signal.aborted && current(key, run_id)) {
        juryRun.set(old => ({...old, [key]: {state: "cancelled", run_id, started_at, finished_at: now()}}));
        settle({outcome: "cancelled", cancel_reason: "stopped"});
      }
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

/** Choose another pair. A pending search or answer of the previous pair is cancelled and stays in the log. */
export function changeCase(case_id: string) {
  if (juryRun.get().case_id === case_id) return;
  if (active && (active.key === "search" || active.key === "answer")) {
    const {controller, run_id} = active;
    active = null;
    controller.abort();
    updateRequest(run_id, {outcome: "cancelled", cancel_reason: "case_changed", finished_at: now()});
  }
  juryRun.set(old => ({...old, case_id, variant: null, search_trace: null, search: {state: "not_run"}, answer: {state: "not_run"}}));
}

export function changeVariant(variant: string) {
  if (active) return;
  juryRun.set(old => ({...old, variant, search_trace: null, search: {state: "not_run"},
    // An answer to the previous wording no longer belongs on the screen; it stays in the log.
    answer: old.answer.state === "completed" && old.answer.result.question_source === "clean" ? old.answer : {state: "not_run"}}));
}
export function changeAnswerSource(answer_source: "clean" | "variant") {
  juryRun.set(old => ({...old, answer_source}));
}

/** The wording the jury searches with: the dataset's noisy question until they edit it. */
export function variantOf(pair: Pair) {
  const run = juryRun.get();
  return run.case_id === pair.id ? run.variant ?? pair.noisy.question : pair.noisy.question;
}

function chosenPair(data: Dataset) {
  return data.pairs.find(p => p.id === juryRun.get().case_id);
}

export function checkSearch(data: Dataset) {
  const pair = chosenPair(data);
  if (!pair) return;
  const noisy = variantOf(pair).trim();
  if (active || !noisy || questionLengthError(noisy)) return;
  const source: QuestionSource = noisy === pair.noisy.question ? "dev_noisy" : "jury_input";
  juryRun.set(old => ({...old, search_trace: {case_id: pair.id, clean: pair.clean.question, noisy, health: null, rows: []}}));
  return execute("search", (signal, run_id) => runSearch(data, pair, noisy, signal, run_id), {
    case_id: pair.id, mode: "B,C",
    questions: [{key: "clean", source: "clean", question: pair.clean.question}, {key: "noisy", source, question: noisy}],
  });
}

/** The model is called only from here, by the jury's own click. */
export function checkAnswer(data: Dataset) {
  const pair = chosenPair(data);
  if (!pair || active) return;
  const variant = variantOf(pair).trim();
  const clean = juryRun.get().answer_source === "clean";
  const question = clean ? pair.clean.question : variant;
  if (!question || questionLengthError(question)) return;
  const source: QuestionSource = clean ? "clean" : variant === pair.noisy.question ? "dev_noisy" : "jury_input";
  return execute("answer", signal => runAnswer(pair, question, source, signal), {
    case_id: pair.id, mode: "C", questions: [{key: "answer", source, question}],
  });
}

export function stopJuryRun() { active?.controller.abort(); }
export function resetJuryRun() { if (!active) juryRun.set(old => fresh(old.case_id)); }

export function juryReport() {
  const run = juryRun.get();
  return {format: "dalel-jury-run/1", exported_at: now(), started_at: run.started_at, selected_case: run.case_id,
    recorded: {kind: "archived_model_response", case_id: manifest.case_id, observation: run.recorded},
    search: {kind: "live_local_retrieval", case_id: run.case_id, requested_variant: run.search_trace?.noisy ?? run.variant,
      partial: run.search.state !== "completed" ? run.search_trace : null, observation: run.search},
    answer: {kind: "live_local_C_pipeline", case_id: run.case_id, requested_source: run.answer_source,
      // Only D-057 has a saved model answer; it is the archive above, never this live request.
      saved_answer: run.case_id === manifest.case_id ? {kind: "archived_model_response", source: "d057-abc-01/C.json", see: "recorded"} : null,
      observation: run.answer},
    booking: {kind: "synthetic_question_local_C_pipeline", question: bookingQuestion,
      expected: {status: "insufficient", abstain: true, citation_count: 0, quote_count: 0,
        manual_review: "Read the actual answer and check that it contains no invented booking number or link."},
      reviewer_reading: run.reviewer_reading, observation: run.booking},
    case_requests: run.requests};
}
