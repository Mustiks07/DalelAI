import type { Answer, Claim } from "../api/types";

export type RowKind = "same" | "changed" | "added" | "removed";

export interface CompareRow {
  kind: RowKind;
  before?: Claim;
  after?: Claim;
  beforeIndex?: number;
  afterIndex?: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s.,!?;:«»"'()–—-]+/gu, " ").trim();

function evidenceKey(c: Claim): string {
  return c.evidence.map((e) => `${e.chunk_id}:${e.start}:${e.end}`).sort().join("|");
}

/** Align conclusions of two answer versions by question part, then by position. */
export function compareClaims(a: Answer, b: Answer): CompareRow[] {
  const used = new Set<number>();
  const rows: CompareRow[] = [];
  const byPart = new Map<string, number[]>();
  b.claims.forEach((c, i) => {
    const k = norm(c.part);
    byPart.set(k, [...(byPart.get(k) ?? []), i]);
  });
  const matchOf = (c: Claim, i: number): number | undefined => {
    const candidates = (byPart.get(norm(c.part)) ?? []).filter((j) => !used.has(j));
    if (candidates.length) return candidates[0];
    if (i < b.claims.length && !used.has(i) && !a.claims.some((x) => norm(x.part) === norm(b.claims[i]!.part))) return i;
    return undefined;
  };
  a.claims.forEach((before, i) => {
    const j = matchOf(before, i);
    if (j === undefined) {
      rows.push({ kind: "removed", before, beforeIndex: i });
      return;
    }
    used.add(j);
    const after = b.claims[j]!;
    const same = before.text === after.text && before.status === after.status && evidenceKey(before) === evidenceKey(after);
    rows.push({ kind: same ? "same" : "changed", before, after, beforeIndex: i, afterIndex: j });
  });
  b.claims.forEach((after, j) => {
    if (!used.has(j)) rows.push({ kind: "added", after, afterIndex: j });
  });
  return rows;
}

export function setDiff(a: readonly string[], b: readonly string[]): { added: string[]; removed: string[]; kept: string[] } {
  const A = new Set(a);
  const B = new Set(b);
  return {
    added: [...B].filter((x) => !A.has(x)),
    removed: [...A].filter((x) => !B.has(x)),
    kept: [...A].filter((x) => B.has(x)),
  };
}
