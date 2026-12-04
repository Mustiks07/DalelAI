// Wire types of the DalelAI HTTP API v1 (docs/DEVELOPMENT.md, dalel/contracts.py).
// Offsets (start/end) are Unicode code point indices, start inclusive, end exclusive.

export type Mode = "A" | "B" | "C";
export type AnswerStatus = "complete" | "partial" | "insufficient" | "unverified";
export type ClaimStatus = "supported" | "missing" | "conditional" | "conflict" | "unverified";

export interface ArticleSummary {
  doc_id: string;
  act_id: string;
  act_title_ru: string;
  article: string;
  title: string;
  act_status: string;
  repealed_article: boolean;
  valid_from: string | null;
  valid_until: string | null;
}

export interface Article extends ArticleSummary {
  text: string;
}

export interface Passage {
  doc_id: string;
  chunk_id: string;
  start: number;
  end: number;
  text: string;
  title: string;
  act_status: string;
  repealed_article: boolean;
  valid_from: string | null;
  valid_until: string | null;
  score: number;
}

export interface Evidence {
  doc_id: string;
  chunk_id: string;
  start: number;
  end: number;
  quote: string;
}

export interface Claim {
  section?: number | null;
  part: string;
  text: string;
  status: ClaimStatus;
  evidence: Evidence[];
}

export interface ArticleReference {
  source_start: number;
  source_end: number;
  mention: string;
  target_doc_id: string;
  target_title: string;
  target_act_status: string;
  target_repealed_article: boolean;
}

export interface Answer {
  question: string;
  mode: Mode;
  status: AnswerStatus;
  answer: string;
  claims: Claim[];
  retrieved: string[];
  citations: string[];
  abstain: boolean;
  latency_s: number;
  llm_calls: number;
  snapshot: string;
}

export interface Health {
  status: string;
  index_ready: boolean;
  model: unknown;
  snapshot: string;
  [extra: string]: unknown;
}

export interface CatalogPage {
  total?: number;
  acts?: number;
  items: ArticleSummary[];
  offset: number;
  limit: number;
}

export interface SearchResult {
  mode: Mode;
  items: Passage[];
}

/** One context source exactly as it was given to the generator in a trial. */
export interface SentSource {
  chunk_id: string;
  /** Whether the model was allowed to cite this source. */
  citable: boolean;
  /** The verbatim units (sentences / points) of the chunk that fitted the context. */
  units: Evidence[];
}

export interface TrialResult {
  trial_id: string;
  found: Passage[];
  answer: Answer;
  /** Added by dalel/server.py: the units actually sent. Optional in the contract. */
  sent?: SentSource[];
  generation?: { model: string; digest: string | null; options: Record<string, number> } | null;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
