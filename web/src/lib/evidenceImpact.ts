import type { Answer, Claim, Evidence, Passage, TrialResult } from "../api/types";

const passageFields = ["doc_id", "chunk_id", "start", "end", "text", "title", "act_status",
  "repealed_article", "valid_from", "valid_until", "score"] as const satisfies readonly (keyof Passage)[];

export function trialIntegrity(original: TrialResult, revised: TrialResult, excluded: ReadonlySet<string>) {
  const sameSearch = revised.found.length === original.found.length && revised.found.every(
    (p, i) => passageFields.every((k) => p[k] === original.found[i]![k]),
  );
  const passed = [...revised.answer.retrieved, ...(revised.sent ?? []).map((s) => s.chunk_id)];
  const citations = revised.answer.claims.flatMap((c) => c.evidence.map((e) => e.chunk_id));
  return { sameSearch, leaked: [...new Set(passed.filter((id) => excluded.has(id)))],
    citedExcluded: [...new Set(citations.filter((id) => excluded.has(id)))] };
}

function uniqueEvidence(claims: Claim[]): Evidence[] {
  const found = new Map<string, Evidence>();
  for (const claim of claims) {
    for (const e of claim.evidence) found.set(JSON.stringify([e.doc_id, e.chunk_id, e.start, e.end]), e);
  }
  return [...found.values()];
}

/** Track cited spans for the same question block; older responses retain their own part labels. */
export function groupClaims(original: Answer, revised?: Answer) {
  const blocks = original.question.match(/[^?？]+[?？]*/gu)?.map((q) => q.trim()).filter(Boolean) ?? [];
  const groups = new Map<string, { part: string; before: Claim[]; after: Claim[] }>();
  function group(claim: Claim, side: "before" | "after") {
    const n = claim.section;
    const numbered = typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= blocks.length;
    const key = numbered ? `section:${n}` : `part:${claim.part.trim().toLowerCase()}`;
    const row = groups.get(key) ?? { part: numbered ? blocks[n - 1]! : claim.part, before: [], after: [] };
    row[side].push(claim);
    groups.set(key, row);
  }
  original.claims.forEach((c) => group(c, "before"));
  revised?.claims.forEach((c) => group(c, "after"));
  return [...groups].map(([key, row]) => ({key, ...row}));
}

export function evidenceImpact(original: Answer, excluded: ReadonlySet<string>, revised?: Answer) {
  return groupClaims(original, revised).map(row => {
    const before = uniqueEvidence(row.before);
    const after = uniqueEvidence(row.after);
    const lost = before.filter((e) => excluded.has(e.chunk_id));
    const remaining = before.filter((e) => !excluded.has(e.chunk_id));
    const status = !before.length ? "uncited" : !lost.length ? "kept" : remaining.length ? "mixed" : "removed";
    return { key: row.key, part: row.part, status, remaining, lost, after,
      afterStatuses: [...new Set(row.after.map((c) => c.status))] };
  });
}
