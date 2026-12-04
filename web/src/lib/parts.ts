import type { Claim } from "../api/types";

// Locating a question part of an answer inside the resident's own text, so that the
// refinement form can put the caret there. Indices are UTF-16 (textarea selection).
// Nothing here interprets the law: it only finds text the server echoed back.

export interface TextRange {
  start: number;
  end: number;
}

export interface PartRange extends TextRange {
  /** "text": the part was found verbatim; "section": by the server's 1-based question block. */
  how: "text" | "section";
}

// The block rule of dalel/answer.py blocks(): a block runs up to and including its
// question mark(s); a trailing block may have none. `section` in a claim counts these.
const BLOCK = /[^?？]+[?？]*/gu;

export function questionBlocks(text: string): TextRange[] {
  const blocks: TextRange[] = [];
  for (const m of text.matchAll(BLOCK)) {
    const raw = m[0];
    if (!raw.trim()) continue;
    const start = m.index + (raw.length - raw.trimStart().length);
    const end = m.index + raw.trimEnd().length;
    blocks.push({ start, end });
  }
  return blocks;
}

/**
 * Where `part` sits in `text`: first verbatim, else by the claim's `section`.
 * Returns null when neither works (the model may paraphrase a part).
 */
export function locatePart(text: string, part: string, section?: number | null): PartRange | null {
  const block = typeof section === "number" && Number.isInteger(section) && section >= 1
    ? questionBlocks(text)[section - 1] : undefined;
  const wanted = part.trim();
  if (wanted) {
    const first = text.indexOf(wanted);
    if (first !== -1) {
      const last = text.lastIndexOf(wanted);
      if (first === last) return { start: first, end: first + wanted.length, how: "text" };
      // Repeated wording: only an unambiguous occurrence in the declared block identifies a part.
      if (!block) return null;
      const own = text.slice(block.start, block.end);
      const at = own.indexOf(wanted);
      if (at === -1 || own.lastIndexOf(wanted) !== at) return null;
      return { start: block.start + at, end: block.start + at + wanted.length, how: "text" };
    }
  }
  return block ? { ...block, how: "section" } : null;
}

/** Keep the resident's other text intact when storing a version as a one-part clarification. */
export function staysInPart(original: string, revised: string, range: TextRange): boolean {
  const prefix = original.slice(0, range.start);
  const suffix = original.slice(range.end);
  const end = revised.length - suffix.length;
  return revised.startsWith(prefix) && revised.endsWith(suffix) && end > prefix.length
    && questionBlocks(original).length === questionBlocks(revised).length
    && Boolean(revised.slice(prefix.length, end).trim());
}

/** Several claims may share one section. A claim's position in the list is not its identity. */
export function matchRefinedClaim(before: Claim[] | undefined, after: Claim[], target: {part: string; section: number | null}): number | null {
  const norm = (s: string) => s.trim().replace(/\s+/gu, " ");
  const label = norm(target.part);
  const exact = after.flatMap((c, i) => label && norm(c.part) === label ? [i] : []);
  const repeatedBefore = (before?.filter(c => norm(c.part) === label).length ?? 0) > 1;
  if (!target.section) return !repeatedBefore && exact.length === 1 ? exact[0]! : null;

  const exactInSection = exact.filter(i => after[i]!.section === target.section);
  if (exactInSection.length === 1) return exactInSection[0]!;
  if (exact.length) {
    // Legacy answers can omit sections. An identical label in another known section is a different part.
    return !repeatedBefore && exact.length === 1 && after[exact[0]!]!.section == null ? exact[0]! : null;
  }
  if (before?.filter(c => c.section === target.section).length !== 1) return null;
  const inSection = after.flatMap((c,i) => c.section === target.section ? [i] : []);
  if (inSection.length !== 1) return null;
  const candidate = inSection[0]!;
  const candidateLabel = norm(after[candidate]!.part);
  const belongsElsewhere = before.some(c => c.section !== target.section && norm(c.part) === candidateLabel);
  return belongsElsewhere ? null : candidate;
}
