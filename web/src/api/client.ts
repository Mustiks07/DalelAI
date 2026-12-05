import type {
  Answer,
  ApiErrorBody,
  Article,
  ArticleReference,
  CatalogPage,
  Health,
  Mode,
  SearchResult,
  TrialResult,
} from "./types";

// Relative URL: works under `vite` (proxied to 127.0.0.1:8070) and when the
// Python server serves web/dist from any mount point.
export const API_BASE = "api/v1";

export type ErrorKind =
  | "network" // server unreachable, proxy failure
  | "aborted" // cancelled by the user
  | "not_found" // 404 for a concrete resource
  | "model" // model unavailable or failed — technical, not legal
  | "timeout"
  | "expired" // trial lifetime ended
  | "invalid" // bad request / validation (e.g. unknown chunk id)
  | "server"; // any other technical failure

export class ApiError extends Error {
  readonly kind: ErrorKind;
  readonly code: string;
  readonly status: number;

  constructor(kind: ErrorKind, code: string, message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.code = code;
    this.status = status;
  }
}

export interface ApiErrorInfo {
  kind: ErrorKind;
  code: string;
  message: string;
  status: number;
}

export function toErrorInfo(error: unknown): ApiErrorInfo {
  if (error instanceof ApiError) {
    return { kind: error.kind, code: error.code, message: error.message, status: error.status };
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return { kind: "aborted", code: "aborted", message: "", status: 0 };
  }
  return { kind: "server", code: "client_error", message: error instanceof Error ? error.message : String(error), status: 0 };
}

export function classify(status: number, code: string): ErrorKind {
  const c = code.toLowerCase();
  if (c.includes("expired") || status === 410) return "expired";
  if (c.includes("trial") && status === 404) return "expired";
  if (c === "demo_offline") return "network";
  if (c.includes("timeout") || status === 504 || status === 408) return "timeout";
  if (
    c.includes("model") ||
    c.includes("ollama") ||
    c.includes("inference") ||
    c.includes("generation") ||
    c === "context_overflow" ||
    status === 429
  )
    return "model";
  if (status === 404) return "not_found";
  if (status === 400 || status === 409 || status === 422) return "invalid";
  return "server";
}

async function parseError(response: Response): Promise<ApiError> {
  let code = `http_${response.status}`;
  let message = response.statusText;
  let structured = false;
  try {
    const body = (await response.json()) as Partial<ApiErrorBody>;
    if (body && typeof body === "object" && body.error) {
      code = String(body.error.code ?? code);
      message = String(body.error.message ?? message);
      structured = true;
    }
  } catch {
    // Non-JSON error page.
  }
  if (!structured && response.status >= 500) {
    // The dev proxy answers 5xx without the API error body when 127.0.0.1:8070 is down.
    return new ApiError("network", "server_unreachable", message, response.status);
  }
  return new ApiError(classify(response.status, code), code, message, response.status);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json; charset=utf-8" } : {}),
        ...init.headers,
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "network", String(error), 0);
  }
  if (!response.ok) throw await parseError(response);
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError("server", "bad_json", "error.badJson", response.status); // dictionary key, shown via tKnown
  }
}

const post = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: "POST",
  body: JSON.stringify(body),
  signal,
});

// Shared contract with the server branch: POST /resident/answers {question, mode: "C"}
// returns the usual Answer. For an unambiguous request about a personal record the server
// answers at once (abstain, empty sources, llm_calls 0); other questions go through the
// same service.answer as /answers. A server built before the route answers
// 404 route_not_found without doing anything: only then is the question sent to /answers.
// A timeout, a model error or any other failure is shown as is and never re-sent.
export const RESIDENT_ANSWER_PATH = "/resident/answers";
let residentRoute: "unknown" | "present" | "absent" = "unknown";

/** What this page has learned about the resident route; `reset` is for tests. */
export function residentRouteState(reset = false): typeof residentRoute {
  if (reset) residentRoute = "unknown";
  return residentRoute;
}

export function isMissingRoute(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && error.code === "route_not_found";
}

async function residentAnswer(question: string, signal?: AbortSignal): Promise<Answer> {
  const body = { question, mode: "C" as const };
  if (residentRoute !== "absent") {
    try {
      const answer = await request<Answer>(RESIDENT_ANSWER_PATH, post(body, signal));
      residentRoute = "present";
      return answer;
    } catch (error) {
      if (!isMissingRoute(error)) throw error;
      residentRoute = "absent";
    }
  }
  return request<Answer>("/answers", post(body, signal));
}

export const api = {
  health: (signal?: AbortSignal) => request<Health>("/health", { signal }),
  voiceStatus: (signal?: AbortSignal) => request<{
    ready: boolean; language: string; model: string; max_seconds: number; sample_rate_hz: number
  }>("/voice/status", { signal }),
  transcribe: (wav: Blob, signal?: AbortSignal) => request<{text: string; language: string; model: string}>(
    "/voice/transcribe", {method: "POST", headers: {"Content-Type": "audio/wav"}, body: wav, signal},
  ),

  catalog: (q: string, offset: number, limit: number, signal?: AbortSignal, status?: "all" | "active" | "repealed") =>
    request<CatalogPage>(
      `/catalog?${new URLSearchParams({ q, offset: String(offset), limit: String(limit), ...(status ? {status} : {}) })}`,
      { signal },
    ),

  quoteSources: (quote: string, offset: number, signal?: AbortSignal) =>
    request<{doc_ids: string[]; total_exact: number; snapshot: string}>(
      "/quote-sources", post({quote, offset}, signal)),

  article: (docId: string, signal?: AbortSignal) =>
    request<Article>(`/articles/${encodeURIComponent(docId)}`, { signal }),

  references: (docId: string, signal?: AbortSignal) =>
    request<{ doc_id: string; items: ArticleReference[] }>(
      `/articles/${encodeURIComponent(docId)}/references`, { signal },
    ),

  search: (question: string, mode: Mode, limit: number, signal?: AbortSignal) =>
    request<SearchResult>("/search", post({ question, mode, limit }, signal)),

  answer: (question: string, mode: Mode, signal?: AbortSignal) =>
    request<Answer>("/answers", post({ question, mode }, signal)),

  /** The resident screen only. Lab, trials and experiments keep `answer` and its route. */
  residentAnswer: (question: string, signal?: AbortSignal) => residentAnswer(question, signal),

  trial: (question: string, signal?: AbortSignal) =>
    request<TrialResult>("/trials", post({ question }, signal)),

  ablate: (trialId: string, excludeChunkIds: string[], signal?: AbortSignal) =>
    request<TrialResult>(
      `/trials/${encodeURIComponent(trialId)}/ablate`,
      post({ exclude_chunk_ids: excludeChunkIds }, signal),
    ),
};
