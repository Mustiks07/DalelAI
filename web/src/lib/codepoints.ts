// Server offsets are Unicode code point indices; JavaScript strings index UTF-16
// code units. Every conversion between the two goes through this module.

export function codePointLength(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}

/** Map sorted or unsorted code point offsets to UTF-16 indices in one pass. Out-of-range → -1. */
export function cpToUtf16(text: string, offsets: readonly number[]): number[] {
  const order = offsets.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const result = new Array<number>(offsets.length).fill(-1);
  let cp = 0;
  let unit = 0;
  let k = 0;
  while (k < order.length && order[k]!.value < 0) k++;
  while (k < order.length) {
    const target = order[k]!.value;
    while (cp < target && unit < text.length) {
      const c = text.charCodeAt(unit);
      unit += c >= 0xd800 && c <= 0xdbff && unit + 1 < text.length && isLow(text.charCodeAt(unit + 1)) ? 2 : 1;
      cp++;
    }
    if (cp !== target) break; // beyond the end of the text
    result[order[k]!.index] = unit;
    k++;
  }
  return result;
}

function isLow(c: number): boolean {
  return c >= 0xdc00 && c <= 0xdfff;
}

/**
 * Map UTF-16 indices to code point offsets in one pass. An index that falls between
 * the two halves of a surrogate pair, or outside the text, maps to -1.
 */
export function utf16ToCp(text: string, indices: readonly number[]): number[] {
  const order = indices.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const result = new Array<number>(indices.length).fill(-1);
  let cp = 0;
  let unit = 0;
  for (const { value, index } of order) {
    if (!Number.isInteger(value) || value < 0 || value > text.length) continue;
    while (unit < value) {
      const c = text.charCodeAt(unit);
      unit += c >= 0xd800 && c <= 0xdbff && unit + 1 < text.length && isLow(text.charCodeAt(unit + 1)) ? 2 : 1;
      cp++;
    }
    if (unit === value) result[index] = cp;
  }
  return result;
}

export function sliceCodePoints(text: string, start: number, end: number): string | null {
  const [a, b] = cpToUtf16(text, [start, end]);
  if (a === undefined || b === undefined || a < 0 || b < 0 || a > b) return null;
  return text.slice(a, b);
}

export interface CpRange {
  start: number;
  end: number;
}

export interface Utf16Range {
  from: number;
  to: number;
}

/** Validate a half-open code point range against a text and convert it. */
export function toUtf16Range(text: string, range: CpRange): Utf16Range | null {
  if (!Number.isInteger(range.start) || !Number.isInteger(range.end)) return null;
  if (range.start < 0 || range.end <= range.start) return null;
  const [from, to] = cpToUtf16(text, [range.start, range.end]);
  if (from === undefined || to === undefined || from < 0 || to < 0) return null;
  return { from, to };
}

// ---------------------------------------------------------------------------
// Display blocks. The corpus stores each article as one line ("1. ... 2. ...").
// For reading we start numbered points and sub-points on a new visual line.
// Boundaries only split the original string; no character is added or removed.

const POINT = /(?<=[.;:!?»")]\s{1,3})(?=\d{1,3}(?:-\d{1,3})?\.\s+[^\s\d])/gu;
const SUBPOINT = /(?<=[:;]\s{1,3})(?=\d{1,3}(?:-\d{1,3})?\)\s)/gu;

export interface Block {
  from: number;
  to: number;
  kind: "point" | "sub" | "plain";
}

export function displayBlocks(text: string): Block[] {
  const starts = new Map<number, Block["kind"]>();
  for (const m of text.matchAll(POINT)) starts.set(m.index!, "point");
  for (const m of text.matchAll(SUBPOINT)) if (!starts.has(m.index!)) starts.set(m.index!, "sub");
  const positions = [...starts.keys()].filter((p) => p > 0).sort((a, b) => a - b);
  const firstKind: Block["kind"] = /^\d{1,3}(?:-\d{1,3})?\.\s/u.test(text) ? "point" : "plain";
  const blocks: Block[] = [];
  let prev = 0;
  let kind: Block["kind"] = firstKind;
  for (const p of positions) {
    blocks.push({ from: prev, to: p, kind });
    prev = p;
    kind = starts.get(p)!;
  }
  blocks.push({ from: prev, to: text.length, kind });
  return blocks.filter((b) => b.to > b.from);
}

export interface Piece {
  from: number;
  to: number;
  mark: boolean;
  context: boolean;
}

/** Cut [from,to) into pieces whose highlight/context membership is constant. */
export function pieces(from: number, to: number, mark: Utf16Range | null, context: Utf16Range | null): Piece[] {
  const cuts = new Set<number>([from, to]);
  for (const r of [mark, context]) {
    if (!r) continue;
    if (r.from > from && r.from < to) cuts.add(r.from);
    if (r.to > from && r.to < to) cuts.add(r.to);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const out: Piece[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    out.push({
      from: a,
      to: b,
      mark: !!mark && a >= mark.from && b <= mark.to,
      context: !!context && a >= context.from && b <= context.to,
    });
  }
  return out;
}
