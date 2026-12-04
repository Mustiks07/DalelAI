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
  const wanted = part.trim();
  if (wanted) {
    const at = text.indexOf(wanted);
    if (at !== -1) return { start: at, end: at + wanted.length, how: "text" };
  }
  if (typeof section === "number" && Number.isInteger(section) && section >= 1) {
    const block = questionBlocks(text)[section - 1];
    if (block) return { ...block, how: "section" };
  }
  return null;
}
