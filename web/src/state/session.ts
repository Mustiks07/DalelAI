import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { Answer, ArticleSummary, Passage } from "../api/types";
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

export interface CaseVersion {
  index: number;
  question: string;
  basedOn: number | null;
  createdAt: string;
  search: SearchSlot;
  answer: AnswerSlot;
}

export interface CaseRecord {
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

export function addVersion(caseId: string, question: string, basedOn: number): number {
  const c = getCase(caseId);
  if (!c) return -1;
  const index = Math.max(...c.versions.map((v) => v.index)) + 1;
  const version: CaseVersion = {
    index,
    question,
    basedOn,
    createdAt: new Date().toISOString(),
    search: { state: "idle", items: [] },
    answer: { state: "idle" },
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
  api
    .answer(v.question, "C", signal)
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

export function importReport(fileName: string, text: string): { id: string; version: number } {
  let data: SavedReport;
  try {
    data = JSON.parse(text) as SavedReport;
  } catch {
    throw new ReportFileError("json");
  }
  if (!data || data.format !== REPORT_FORMAT || !Array.isArray(data.case?.versions) || !data.case.versions.length) {
    throw new ReportFileError("format");
  }
  for (const v of data.case.versions) {
    const a = v.answer?.data;
    if (typeof v.question !== "string" || !a || !Array.isArray(a.claims) || typeof a.snapshot !== "string") {
      throw new ReportFileError("format");
    }
  }
  const id = newId();
  const record: CaseRecord = {
    id,
    createdAt: data.case.createdAt ?? data.savedAt,
    versions: data.case.versions,
    imported: { fileName, importedAt: new Date().toISOString(), savedAt: data.savedAt },
    articles: data.articles ?? {},
  };
  session.set((s) => ({ cases: [record, ...s.cases] }));
  const version = data.case.versions.some((v) => v.index === data.version) ? data.version : data.case.versions[0]!.index;
  return { id, version };
}
