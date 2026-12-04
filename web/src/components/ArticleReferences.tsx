import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../api/client";
import type { Article, ArticleReference } from "../api/types";
import { cpToUtf16 } from "../lib/codepoints";
import { href } from "../lib/router";

interface LinkRange {
  from: number;
  to: number;
  ref: ArticleReference;
}

export function useArticleLinks(article: Article) {
  const [result, setResult] = useState<{ docId: string; items: ArticleReference[]; failed: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    api.references(article.doc_id, ctrl.signal).then(
      (r) => {
        if (!ctrl.signal.aborted && r.doc_id === article.doc_id) setResult({ docId: r.doc_id, items: r.items, failed: false });
      },
      () => {
        if (!ctrl.signal.aborted) setResult({ docId: article.doc_id, items: [], failed: true });
      },
    );
    return () => ctrl.abort();
  }, [article.doc_id, attempt]);

  const links = useMemo(() => {
    if (result?.docId !== article.doc_id) return [];
    const offsets = cpToUtf16(article.text, result.items.flatMap((r) => [r.source_start, r.source_end]));
    const ranges: LinkRange[] = [];
    for (const [i, ref] of result.items.entries()) {
      const from = offsets[i * 2]!, to = offsets[i * 2 + 1]!;
      if (from >= (ranges.at(-1)?.to ?? 0) && to > from && article.text.slice(from, to) === ref.mention) {
        ranges.push({ from, to, ref });
      }
    }
    return ranges;
  }, [article, result]);
  return { links, failed: result?.docId === article.doc_id && result.failed, retry: () => setAttempt((n) => n + 1) };
}

/** Display the exact source text inside each existing highlight and paragraph. */
export function linkedArticleText(article: Article, links: LinkRange[]) {
  let first = 0;
  return (start: number, end: number): ReactNode => {
    while (first < links.length && links[first]!.to <= start) first++;
    if (first === links.length || links[first]!.from >= end) return article.text.slice(start, end);
    const nodes: ReactNode[] = [];
    let pos = start;
    for (let i = first; i < links.length && links[i]!.from < end; i++) {
      const { from, to, ref } = links[i]!;
      const lo = Math.max(start, from), hi = Math.min(end, to);
      if (pos < lo) nodes.push(article.text.slice(pos, lo));
      nodes.push(
        <a key={lo} className="statute-ref" href={href(`/source/${ref.target_doc_id}`, {
          from: "reference", parent: article.doc_id, ps: ref.source_start, pe: ref.source_end,
        })} title={ref.target_title} aria-label={`${ref.mention} — ${ref.target_title}`}>
          {article.text.slice(lo, hi)}
        </a>,
      );
      pos = hi;
    }
    if (pos < end) nodes.push(article.text.slice(pos, end));
    return nodes;
  };
}
