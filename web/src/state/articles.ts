import { useEffect, useState } from "react";
import { api, toErrorInfo, type ApiErrorInfo } from "../api/client";
import type { Article } from "../api/types";

// Corpus articles are public, immutable for one snapshot: cache them in memory only.
const cache = new Map<string, Promise<Article>>();

export function loadArticle(docId: string): Promise<Article> {
  let p = cache.get(docId);
  if (!p) {
    p = api.article(docId);
    cache.set(docId, p);
    p.catch(() => cache.delete(docId));
  }
  return p;
}

export type ArticleState =
  | { state: "loading" }
  | { state: "done"; article: Article }
  | { state: "error"; error: ApiErrorInfo };

export function useArticle(docId: string | undefined, attempt = 0): ArticleState {
  const [value, setValue] = useState<ArticleState>({ state: "loading" });
  useEffect(() => {
    if (!docId) return;
    let alive = true;
    setValue({ state: "loading" });
    loadArticle(docId).then(
      (article) => alive && setValue({ state: "done", article }),
      (e) => alive && setValue({ state: "error", error: toErrorInfo(e) }),
    );
    return () => {
      alive = false;
    };
  }, [docId, attempt]);
  return value;
}
