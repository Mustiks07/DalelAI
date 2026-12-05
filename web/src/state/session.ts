import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { Answer, ArticleSummary, ClaimStatus, Passage } from "../api/types";
import type { LetterFields } from "../lib/residentLetter";
import { Store, useStore } from "./store";

// Everything a resident types stays in this tab (sessionStorage) unless they
// explicitly download a file. Clearing the session removes it.

export const SESSION_KEY = "dalel.session.v1";
export const SEARCH_LIMIT = 10;

export type RunState = "idle" | "pending" | "done" | "error";

export interface SearchSlot {
  state: RunState;
  items: Passage[];
  error?: ApiErrorInfo;
}

export interface AnswerSlot {
  state: RunState;
  data?: Answer;
  error?: ApiErrorInfo;
  startedAt?: number;
  finishedAt?: number;
}

/** The question part a version was created to clarify, as the earlier answer stated it. */
export interface RefinedPart {
  /** Index of the claim in the answer of the `basedOn` version. */
  claim: number;
  part: string;
  section: number | null;
  /** The server's status of that claim before the clarification. */
  status: ClaimStatus;
}

export interface CaseVersion {
  index: number;
  question: string;
  basedOn: number | null;
  createdAt: string;
  search: SearchSlot;
  answer: AnswerSlot;
  /** Set when the resident clarified one part ("Осы бөлікті нақтылау"). */
  refined?: RefinedPart;
}

export interface CaseRecord {
  /** Private drafts stay with the case in this tab and are omitted from exported reports. */
  letterDrafts?: Record<number, {fields: LetterFields; selected: string[]}>;
  id: string;
  createdAt: string;
  versions: CaseVersion[];
  /** Present when the case was reopened from a saved file: evidence is kept as saved. */
  imported?: { fileName: string; importedAt: string; savedAt: string };
  /** Article metadata saved with a report, so a reopened report keeps its original sources. */
  articles?: Record<string, ArticleSummary>;
}

interface SessionState {
  cases: CaseRecord[];
}

function revive(raw: unknown): SessionState | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as SessionState).cases)) return null;
  const state = raw as SessionState;
  // A reload interrupts requests in flight: show them as interrupted, never as answered.
  for (const c of state.cases) {
    for (const v of c.versions) {
      if (v.search.state === "pending") v.search = { state: "error", items: [], error: interrupted() };
      if (v.answer.state === "pending") v.answer = { state: "error", error: interrupted() };
    }
  }
  return state;
}

function interrupted(): ApiErrorInfo {
  return { kind: "aborted", code: "interrupted", message: "", status: 0 };
}

export const session = new Store<SessionState>({ cases: [] }, SESSION_KEY, revive);

const controllers = new Map<string, AbortController>();
const key = (caseId: string, index: number) => `${caseId}:${index}`;

function newId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function patchVersion(caseId: string, index: number, patch: (v: CaseVersion) => CaseVersion): void {
  session.set((s) => ({
    cases: s.cases.map((c) =>
      c.id !== caseId ? c : { ...c, versions: c.versions.map((v) => (v.index === index ? patch(v) : v)) },
    ),
  }));
}

export function getCase(caseId: string): CaseRecord | undefined {
  return session.get().cases.find((c) => c.id === caseId);
}

export function useCases(): CaseRecord[] {
  return useStore(session, (s) => s.cases);
}

export function useCase(caseId: string | undefined): CaseRecord | undefined {
  return useStore(session, (s) => s.cases.find((c) => c.id === caseId));
}

export function createCase(question: string): string {
  const id = newId();
  const version: CaseVersion = {
    index: 0,
    question,
    basedOn: null,
    createdAt: new Date().toISOString(),
    search: { state: "idle", items: [] },
    answer: { state: "idle" },
  };
  session.set((s) => ({ cases: [{ id, createdAt: version.createdAt, versions: [version] }, ...s.cases] }));
  run(id, 0);
  return id;
}

export function addVersion(caseId: string, question: string, basedOn: number, refined?: RefinedPart): number {
  const c = getCase(caseId);
  if (!c || c.imported) return -1;
  const index = Math.max(...c.versions.map((v) => v.index)) + 1;
  const version: CaseVersion = {
    index,
    question,
    basedOn,
    createdAt: new Date().toISOString(),
    search: { state: "idle", items: [] },
    answer: { state: "idle" },
    ...(refined ? { refined } : {}),
  };
  session.set((s) => ({
    cases: s.cases.map((x) => (x.id === caseId ? { ...x, versions: [...x.versions, version] } : x)),
  }));
  run(caseId, index);
  return index;
}

/** Search (fast, works without the model) and answer run in parallel. */
export function run(caseId: string, index: number, options: { answerOnly?: boolean } = {}): void {
  const c = getCase(caseId);
  const v = c?.versions.find((x) => x.index === index);
  if (!c || !v || c.imported) return;
  controllers.get(key(caseId, index))?.abort();
  const controller = new AbortController();
  controllers.set(key(caseId, index), controller);
  const { signal } = controller;
  const k = key(caseId, index);
  // A newer run of the same version replaced this one: ignore late results of the old run.
  const stale = () => controllers.has(k) && controllers.get(k) !== controller;
  const patch = (fn: (v: CaseVersion) => CaseVersion) => {
    if (!stale()) patchVersion(caseId, index, fn);
  };

  const needSearch = !options.answerOnly || v.search.state !== "done";
  if (needSearch) {
    patch((x) => ({ ...x, search: { state: "pending", items: [] } }));
    api
      .search(v.question, "C", SEARCH_LIMIT, signal)
      .then((r) => patch((x) => ({ ...x, search: { state: "done", items: r.items ?? [] } })))
      .catch((e) => patch((x) => ({ ...x, search: { state: "error", items: [], error: toErrorInfo(e) } })));
  }

  const startedAt = Date.now();
  patch((x) => ({ ...x, answer: { state: "pending", startedAt } }));
  // The resident screen uses its own route (quick refusal for a personal record); see api/client.ts.
  api
    .residentAnswer(v.question, signal)
    .then((data) => patch((x) => ({ ...x, answer: { state: "done", data, startedAt, finishedAt: Date.now() } })))
    .catch((e) =>
      patch((x) => ({ ...x, answer: { state: "error", error: toErrorInfo(e), startedAt, finishedAt: Date.now() } })),
    )
    .finally(() => {
      if (controllers.get(k) === controller) controllers.delete(k);
    });
}

export function cancel(caseId: string, index: number): void {
  controllers.get(key(caseId, index))?.abort();
  controllers.delete(key(caseId, index));
}

export function saveLetterDraft(caseId: string, version: number, fields: LetterFields, selected: string[]): void {
  session.set(s => ({cases: s.cases.map(c => c.id !== caseId ? c : {
    ...c, letterDrafts: {...c.letterDrafts, [version]: {fields, selected}},
  })}));
}

export function deleteCase(caseId: string): void {
  for (const k of [...controllers.keys()]) if (k.startsWith(`${caseId}:`)) cancel(caseId, Number(k.split(":")[1]));
  session.set((s) => ({ cases: s.cases.filter((c) => c.id !== caseId) }));
}

export function clearSession(): void {
  for (const c of controllers.values()) c.abort();
  controllers.clear();
  session.set({ cases: [] });
  session.forget();
}

// ---------------------------------------------------------------------------
// Saved reports: an explicit file the resident downloads and may reopen later.

export const REPORT_FORMAT = "dalel-report/1";

export interface SavedReport {
  format: typeof REPORT_FORMAT;
  savedAt: string;
  version: number;
  case: Pick<CaseRecord, "versions" | "createdAt">;
  articles: Record<string, ArticleSummary>;
}

export function buildReportFile(c: CaseRecord, version: number, articles: Record<string, ArticleSummary>): SavedReport {
  return {
    format: REPORT_FORMAT,
    savedAt: new Date().toISOString(),
    version,
    case: {
      createdAt: c.createdAt,
      versions: c.versions
        .filter((v) => v.answer.state === "done")
        .map((v) => ({ ...v, search: { state: v.search.state === "done" ? "done" : "idle", items: v.search.items } })),
    },
    articles,
  };
}

export class ReportFileError extends Error {}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringFields(value: JsonObject, ...keys: string[]): boolean {
  return keys.every((key) => typeof value[key] === "string");
}

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function stringList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function sourceMetadata(value: JsonObject): boolean {
  return typeof value.act_status === "string" && typeof value.repealed_article === "boolean"
    && (value.valid_from === null || typeof value.valid_from === "string")
    && (value.valid_until === null || typeof value.valid_until === "string");
}

function isArticleSummary(value: unknown): value is ArticleSummary {
  return isObject(value) && stringFields(value, "doc_id", "act_id", "act_title_ru", "article", "title")
    && sourceMetadata(value);
}

function isSpan(value: JsonObject): boolean {
  return stringFields(value, "doc_id", "chunk_id") && nonnegativeInteger(value.start)
    && nonnegativeInteger(value.end) && value.end > value.start;
}

function isPassage(value: unknown): boolean {
  return isObject(value) && isSpan(value) && stringFields(value, "text", "title")
    && sourceMetadata(value) && Number.isFinite(value.score);
}

function isClaim(value: unknown): boolean {
  // Import checks structure. The reader compares the saved quote and offsets with the corpus.
  return isObject(value) && stringFields(value, "part", "text")
    && ["supported", "missing", "conditional", "conflict", "unverified"].some((s) => s === value.status)
    && (value.section == null || nonnegativeInteger(value.section))
    && Array.isArray(value.evidence)
    && value.evidence.every((ev) => isObject(ev) && isSpan(ev) && typeof ev.quote === "string");
}

function isSavedAnswer(value: unknown): boolean {
  return isObject(value) && stringFields(value, "question", "answer", "snapshot")
    && ["A", "B", "C"].some((mode) => mode === value.mode)
    && ["complete", "partial", "insufficient", "unverified"].some((s) => s === value.status)
    && typeof value.abstain === "boolean" && Number.isFinite(value.latency_s) && nonnegativeInteger(value.llm_calls)
    && stringList(value.retrieved) && stringList(value.citations)
    && Array.isArray(value.claims) && value.claims.every(isClaim);
}

const CLAIM_STATUSES = ["supported", "missing", "conditional", "conflict", "unverified"];

function optionalRefinedPart(value: unknown): boolean {
  return value === undefined || (isObject(value) && nonnegativeInteger(value.claim) && typeof value.part === "string"
    && (value.section === null || nonnegativeInteger(value.section))
    && CLAIM_STATUSES.some((s) => s === value.status));
}

function optionalSlotError(value: unknown): boolean {
  return value === undefined || (isObject(value) && stringFields(value, "code", "message")
    && nonnegativeInteger(value.status)
    && ["network", "aborted", "not_found", "model", "timeout", "expired", "invalid", "server"].some((k) => k === value.kind));
}

function isSavedVersion(value: unknown): value is CaseVersion {
  if (!isObject(value) || !nonnegativeInteger(value.index) || !stringFields(value, "question", "createdAt")
      || !(value.basedOn === null || nonnegativeInteger(value.basedOn))) return false;
  if (!optionalRefinedPart(value.refined)) return false;
  const { search, answer } = value;
  // Export writes only completed answers, and reduces unfinished searches to an idle slot.
  return isObject(search) && (search.state === "done" || search.state === "idle")
    && Array.isArray(search.items) && search.items.every(isPassage) && optionalSlotError(search.error)
    && isObject(answer) && answer.state === "done" && isSavedAnswer(answer.data) && optionalSlotError(answer.error)
    && (answer.startedAt === undefined || Number.isFinite(answer.startedAt))
    && (answer.finishedAt === undefined || Number.isFinite(answer.finishedAt));
}

export function importReport(fileName: string, text: string, exampleId?: "holiday-demo"): { id: string; version: number } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ReportFileError("json");
  }
  if (!isObject(data) || data.format !== REPORT_FORMAT || typeof data.savedAt !== "string"
      || !(data.version == null || nonnegativeInteger(data.version))
      || !isObject(data.case) || !(data.case.createdAt == null || typeof data.case.createdAt === "string")
      || !Array.isArray(data.case.versions) || !data.case.versions.length || !data.case.versions.every(isSavedVersion)) {
    throw new ReportFileError("format");
  }
  const versions = data.case.versions;
  const articles: Record<string, ArticleSummary> = Object.create(null);
  if (data.articles != null) {
    if (!isObject(data.articles)) throw new ReportFileError("format");
    for (const [docId, meta] of Object.entries(data.articles)) {
      if (!isArticleSummary(meta) || meta.doc_id !== docId) throw new ReportFileError("format");
      articles[docId] = meta;
    }
  }
  if (new Set(versions.map((v) => v.index)).size !== versions.length) throw new ReportFileError("format");
  const id = exampleId ?? newId();
  if (exampleId) {
    const existing = getCase(exampleId);
    if (existing) return {id, version: existing.versions[0]!.index};
  }
  const record: CaseRecord = {
    id,
    createdAt: data.case.createdAt ?? data.savedAt,
    versions,
    imported: { fileName, importedAt: new Date().toISOString(), savedAt: data.savedAt },
    articles,
  };
  session.set((s) => ({ cases: [record, ...s.cases] }));
  const version = versions.find((v) => v.index === data.version)?.index ?? versions[0]!.index;
  return { id, version };
}
