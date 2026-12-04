import type { Answer, Article, ArticleSummary, Evidence, Passage } from "../api/types";
import { t } from "../i18n";
import { sliceCodePoints } from "./codepoints";
import { docIdOf } from "./labels";

export type Check = "match" | "mismatch" | "unknown";

export function quoteMatches(text: string, e: Evidence, origin = 0): boolean {
  return e.quote.trim().length > 0 && Number.isInteger(e.start) && Number.isInteger(e.end) &&
    e.start >= origin && e.end > e.start && sliceCodePoints(text, e.start - origin, e.end - origin) === e.quote;
}

export function eventWindow(day: string, meta: ArticleSummary): string {
  if (!day) return "";
  const { valid_from: first, valid_until: last } = meta;
  if (first && day < first) return t("audit.window.before");
  if (last && day > last) return t("audit.window.after");
  if (day === last || day === first) return t("audit.window.boundary");
  if (!first && !last) return t("audit.window.noDates");
  if (!first) return t("audit.window.noStart");
  if (!last) return t("audit.window.noEnd");
  return t("audit.window.inside");
}

export async function auditEvidence(answer: Answer, found: Passage[] | null, saved: Record<string, ArticleSummary>,
  read: (id: string) => Promise<Article>) {
  const articles = new Map<string, Article | null>();
  const ids = new Set(answer.claims.flatMap(c => c.evidence.map(e => e.doc_id)));
  await Promise.all([...ids].map(async id => {
    try { articles.set(id, await read(id)); } catch { articles.set(id, null); }
  }));
  return answer.claims.map(claim => ({
    claim,
    rows: claim.evidence.map(e => {
      const article = articles.get(e.doc_id);
      const original = saved[e.doc_id];
      const text: Check = !article ? "unknown" : article.doc_id === e.doc_id && quoteMatches(article.text, e) ? "match" : "mismatch";
      const cited = answer.citations.includes(e.doc_id) && answer.retrieved.includes(e.chunk_id) && docIdOf(e.chunk_id) === e.doc_id;
      const passage: Check = found === null ? "unknown" : found.some(p => p.chunk_id === e.chunk_id && p.doc_id === e.doc_id &&
        p.start <= e.start && p.end >= e.end && quoteMatches(p.text, e, p.start)) ? "match" : "mismatch";
      const metadata: Check = !article || !original ? "unknown" :
        (["doc_id", "act_status", "repealed_article", "valid_from", "valid_until"] as const)
          .every(k => article[k] === original[k]) ? "match" : "mismatch";
      return { e, article: article ?? null, text, cited, passage, metadata };
    }),
  }));
}
