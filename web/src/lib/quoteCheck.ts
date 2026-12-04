// Checking a quotation received from outside (an employer's letter, a reply that says
// "from the law") against the full text of the one article open in the reader. It runs
// in the browser on text that is already loaded: the pasted phrase is never sent to the
// server, put in a URL or stored. It compares characters and says nothing about the law.
//
// Order of decisions:
//   1. verbatim: the phrase occurs in the original text exactly as pasted (outer
//      whitespace aside); decided on the original strings, before any normalisation;
//   2. spacing: equal once spaces, line breaks and invisible soft hyphens or zero-width
//      spaces are left out (a space between two digits counts); ranges stay those of
//      the original text;
//   3. similar: a bounded set of candidate windows is picked by word overlap first, and
//      only those are aligned word by word and then, inside short changes, by character.

import { utf16ToCp } from "./codepoints";

/** A place in the article, with its original characters and some context around it. */
export interface Located {
  /** Half-open range in Unicode code points, like the server's evidence offsets. */
  start: number;
  end: number;
  /** The same range in UTF-16 units of the article text. */
  from: number;
  to: number;
  /** The article's characters in the range, unchanged. */
  text: string;
  before: string;
  after: string;
  beforeCut: boolean;
  afterCut: boolean;
  /** Whole words of the article when the range starts or ends inside a word. */
  startWord: string | null;
  endWord: string | null;
}

export interface Segment {
  text: string;
  changed: boolean;
}

export interface Change {
  /** Words of the article missing from the pasted phrase ("" when none). */
  source: string;
  /** Words of the pasted phrase missing from the article ("" when none). */
  quote: string;
  /** Character-level detail for a short, mostly similar pair (one letter, one digit). */
  sourceParts?: Segment[];
  quoteParts?: Segment[];
}

export interface Comparison {
  source: Segment[];
  quote: Segment[];
  changes: Change[];
}

export type QuoteCheck =
  | { kind: "empty" }
  | { kind: "exact"; quote: string; found: Located[]; total: number }
  | { kind: "spacing"; quote: string; found: Located[]; total: number }
  | { kind: "close"; quote: string; found: Located[]; comparison: Comparison; matchedWords: number; quoteWords: number }
  | { kind: "ambiguous"; quote: string; candidates: Located[] }
  | { kind: "none"; quote: string; short: boolean };

export const LIMITS = {
  /** Longest phrase accepted, in UTF-16 units (a paragraph of a letter). */
  quote: 3000,
  /** Places listed for one result. */
  listed: 20,
  /** Candidate windows aligned in detail. */
  candidates: 6,
  /** Fewer words than this are only checked verbatim or for spacing. */
  minWords: 3,
  context: 70,
};

// ---------------------------------------------------------------------------

export function checkQuote(text: string, pasted: string): QuoteCheck {
  const quote = pasted.trim();
  if (!quote) return { kind: "empty" };

  const exact = occurrences(text, quote);
  if (exact.length > 0) {
    return { kind: "exact", quote, found: locate(text, exact.slice(0, LIMITS.listed)), total: exact.length };
  }

  const spaced = spacingOccurrences(text, quote);
  if (spaced.length > 0) {
    return { kind: "spacing", quote, found: locate(text, spaced.slice(0, LIMITS.listed)), total: spaced.length };
  }

  const qWords = words(quote);
  if (qWords.length < LIMITS.minWords) return { kind: "none", quote, short: true };
  const near = nearest(text, quote, qWords);
  if (near.length === 0) return { kind: "none", quote, short: false };

  const best = near[0]!;
  const tied = near.filter((c) => c.score >= best.score - 0.03);
  const sameText = tied.every((c) => text.slice(c.from, c.to) === text.slice(best.from, best.to));
  if (!sameText) {
    return { kind: "ambiguous", quote, candidates: locate(text, tied.slice(0, 5).sort((a, b) => a.from - b.from)) };
  }
  const found = locate(text, tied.sort((a, b) => a.from - b.from));
  return {
    kind: "close",
    quote,
    found,
    comparison: compareWords(found[0]!.text, quote),
    matchedWords: best.matched,
    quoteWords: qWords.length,
  };
}

// ---------------------------------------------------------------------------
// Verbatim and spacing occurrences, as UTF-16 ranges of the original text.

interface Span {
  from: number;
  to: number;
}

function splitsPair(text: string, at: number): boolean {
  if (at <= 0 || at >= text.length) return false;
  const hi = text.charCodeAt(at - 1);
  const lo = text.charCodeAt(at);
  return hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff;
}

function occurrences(text: string, needle: string): Span[] {
  const out: Span[] = [];
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
    const to = at + needle.length;
    if (!splitsPair(text, at) && !splitsPair(text, to)) out.push({ from: at, to });
  }
  return out;
}

// Invisible characters that copying from PDFs or web pages inserts or drops.
const INVISIBLE = new Set([0x00ad, 0x200b, 0x2060, 0xfeff]);
const SPACE = /\s/u;
const DIGIT = /\p{Nd}/u;

interface Normalised {
  text: string;
  /** For each kept unit, where it begins and ends in the original. */
  start: Int32Array;
  end: Int32Array;
}

/**
 * The text without spaces, line breaks and invisible characters, so that a phrase
 * copied with other line breaks, doubled spaces or a lost space still lines up. One
 * exception: whitespace between two digits stays (as one space), because "1 500" and
 * "1500", or "2 3" and "23", can be different numbers.
 */
export function withoutSpacing(original: string): Normalised {
  const start = new Int32Array(original.length + 1);
  const end = new Int32Array(original.length + 1);
  const out: string[] = [];
  let gapFrom = -1;
  let lastDigit = false;
  for (let i = 0; i < original.length; i++) {
    const ch = original[i]!;
    if (INVISIBLE.has(original.charCodeAt(i)) || SPACE.test(ch)) {
      if (gapFrom < 0) gapFrom = i;
      continue;
    }
    const digit = DIGIT.test(ch);
    if (gapFrom >= 0 && lastDigit && digit) {
      start[out.length] = gapFrom;
      end[out.length] = i;
      out.push(" ");
    }
    gapFrom = -1;
    lastDigit = digit;
    start[out.length] = i;
    end[out.length] = i + 1;
    out.push(ch);
  }
  return { text: out.join(""), start: start.subarray(0, out.length), end: end.subarray(0, out.length) };
}

function spacingOccurrences(text: string, quote: string): Span[] {
  const q = withoutSpacing(quote).text;
  if (!q) return [];
  const t = withoutSpacing(text);
  const out: Span[] = [];
  for (let at = t.text.indexOf(q); at !== -1; at = t.text.indexOf(q, at + 1)) {
    const from = t.start[at]!;
    const to = t.end[at + q.length - 1]!;
    if (!splitsPair(text, from) && !splitsPair(text, to)) out.push({ from, to });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Similar fragments: bounded candidates first, detailed alignment only for them.

interface Word {
  key: string;
  from: number;
  to: number;
}

const WORD = /[\p{L}\p{N}\p{M}]+/gu;

function words(text: string): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(WORD)) out.push({ key: m[0].toLowerCase(), from: m.index, to: m.index + m[0].length });
  return out;
}

interface Candidate extends Span {
  score: number;
  matched: number;
}

function nearest(text: string, quote: string, qWords: Word[]): Candidate[] {
  const aWords = words(text);
  const m = qWords.length;
  const n = aWords.length;
  if (n === 0) return [];

  // Word ids: only words of the phrase matter for the overlap count.
  const ids = new Map<string, number>();
  for (const w of qWords) if (!ids.has(w.key)) ids.set(w.key, ids.size);
  const need = new Int32Array(ids.size);
  for (const w of qWords) need[ids.get(w.key)!]!++;
  const aIds = Int32Array.from(aWords, (w) => ids.get(w.key) ?? -1);

  // Sliding window of the phrase's length: multiset overlap, O(n).
  const width = Math.min(m, n);
  const have = new Int32Array(ids.size);
  let overlap = 0;
  const add = (id: number) => {
    if (id < 0) return;
    if (have[id]! < need[id]!) overlap++;
    have[id]!++;
  };
  const drop = (id: number) => {
    if (id < 0) return;
    have[id]!--;
    if (have[id]! < need[id]!) overlap--;
  };
  const windows = new Int32Array(n - width + 1);
  for (let i = 0; i < width; i++) add(aIds[i]!);
  windows[0] = overlap;
  for (let i = 1; i + width <= n; i++) {
    drop(aIds[i - 1]!);
    add(aIds[i + width - 1]!);
    windows[i] = overlap;
  }

  const floor = Math.max(2, Math.ceil(m * 0.4));
  const order = [...windows.keys()].filter((i) => windows[i]! >= floor).sort((a, b) => windows[b]! - windows[a]! || a - b);
  const picked: number[] = [];
  for (const i of order) {
    if (picked.length >= LIMITS.candidates) break;
    if (picked.every((j) => Math.abs(i - j) >= Math.max(1, Math.ceil(width / 2)))) picked.push(i);
  }

  const pad = Math.max(3, Math.ceil(m / 2));
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const i of picked) {
    const lo = Math.max(0, i - pad);
    const hi = Math.min(n, i + width + pad);
    const fit = fitWords(qWords, aWords, lo, hi);
    if (!fit) continue;
    const span = edges(text, quote, qWords, aWords, fit);
    const key = `${span.from}:${span.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const spanWords = fit.last - fit.first + 1;
    const score = (2 * fit.matched) / (m + spanWords);
    const confident = fit.matched >= LIMITS.minWords && fit.matched / m >= 0.5 && score >= 0.6;
    if (confident) out.push({ ...span, score, matched: fit.matched });
  }
  return out.sort((a, b) => b.score - a.score || a.from - b.from);
}

interface Fit {
  /** Indices into the article's words of the first and last matched word. */
  first: number;
  last: number;
  /** Indices into the phrase's words of its first and last matched word. */
  qFirst: number;
  qLast: number;
  matched: number;
}

/**
 * Fitting alignment: the whole phrase against any stretch of article words in
 * [lo, hi). Match +2, substitution or gap -1. O(m × (hi - lo)), only for candidates.
 */
function fitWords(q: Word[], a: Word[], lo: number, hi: number): Fit | null {
  const m = q.length;
  const L = hi - lo;
  const w = L + 1;
  const score = new Int32Array((m + 1) * w);
  const step = new Uint8Array((m + 1) * w); // 1 diagonal, 2 up (phrase word unmatched), 3 left (article word skipped)
  for (let i = 1; i <= m; i++) {
    score[i * w] = -i;
    step[i * w] = 2;
  }
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= L; j++) {
      const same = q[i - 1]!.key === a[lo + j - 1]!.key;
      const diag = score[(i - 1) * w + j - 1]! + (same ? 2 : -1);
      const up = score[(i - 1) * w + j]! - 1;
      const left = score[i * w + j - 1]! - 1;
      let best = diag;
      let s = 1;
      if (up > best) {
        best = up;
        s = 2;
      }
      if (left > best) {
        best = left;
        s = 3;
      }
      score[i * w + j] = best;
      step[i * w + j] = s;
    }
  }
  let j = 0;
  for (let k = 1; k <= L; k++) if (score[m * w + k]! > score[m * w + j]!) j = k;
  let i = m;
  let matched = 0;
  let first = -1;
  let last = -1;
  let qFirst = -1;
  let qLast = -1;
  while (i > 0 && j > 0) {
    const s = step[i * w + j]!;
    if (s === 1) {
      if (q[i - 1]!.key === a[lo + j - 1]!.key) {
        matched++;
        if (last < 0) {
          last = lo + j - 1;
          qLast = i - 1;
        }
        first = lo + j - 1;
        qFirst = i - 1;
      }
      i--;
      j--;
    } else if (s === 2) i--;
    else j--;
  }
  return matched > 0 ? { first, last, qFirst, qLast, matched } : null;
}

const CLAUSE_END = /[.;:!?,]/u;

/**
 * The article stretch the phrase stands for. The alignment ends at the first and last
 * matched words; when the phrase starts or ends with words the article does not have
 * ("екі" for "бір жарым"), the neighbouring unmatched article words of the same clause
 * are taken in, within a length comparable to the phrase's own unmatched edge. When the
 * phrase's edge words do match, edge punctuation it shares with the article is taken in.
 */
function edges(text: string, quote: string, qWords: Word[], aWords: Word[], fit: Fit): Span {
  let first = fit.first;
  let last = fit.last;
  const m = qWords.length;
  if (fit.qFirst > 0) {
    const want = qWords[fit.qFirst - 1]!.to - qWords[0]!.from;
    let taken = 0;
    for (let count = 0; first > 0 && count < fit.qFirst + 2; count++) {
      const prev = aWords[first - 1]!;
      if (CLAUSE_END.test(text.slice(prev.to, aWords[first]!.from))) break;
      const add = aWords[first]!.from - prev.from;
      if (taken + add > 2 * want + 6) break;
      taken += add;
      first--;
    }
  }
  if (fit.qLast < m - 1) {
    const want = qWords[m - 1]!.to - qWords[fit.qLast + 1]!.from;
    let taken = 0;
    for (let count = 0; last + 1 < aWords.length && count < m - 1 - fit.qLast + 2; count++) {
      const next = aWords[last + 1]!;
      if (CLAUSE_END.test(text.slice(aWords[last]!.to, next.from))) break;
      const add = next.to - aWords[last]!.to;
      if (taken + add > 2 * want + 6) break;
      taken += add;
      last++;
    }
  }
  let from = aWords[first]!.from;
  let to = aWords[last]!.to;
  if (fit.qFirst === 0) {
    const head = quote.slice(0, qWords[0]!.from);
    let k = head.length;
    while (k > 0 && from > 0 && head[k - 1] === text[from - 1] && !SPACE.test(head[k - 1]!)) {
      k--;
      from--;
    }
  }
  if (fit.qLast === m - 1) {
    const tail = quote.slice(qWords[m - 1]!.to);
    let k = 0;
    while (k < tail.length && to < text.length && tail[k] === text[to] && !SPACE.test(tail[k]!)) {
      k++;
      to++;
    }
  }
  return { from, to };
}

// ---------------------------------------------------------------------------
// Detailed comparison of one fragment with the phrase.

interface Token {
  text: string;
  from: number;
  to: number;
}

function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(/\S+/gu)) out.push({ text: m[0], from: m.index, to: m.index + m[0].length });
  return out;
}

/** LCS over whitespace-separated tokens; true where the token is kept on both sides. */
function lcsKeep(a: string[], b: string[]): { keepA: boolean[]; keepB: boolean[]; pairs: [number, number][] } {
  const n = a.length;
  const m = b.length;
  const keepA = new Array<boolean>(n).fill(false);
  const keepB = new Array<boolean>(m).fill(false);
  const pairs: [number, number][] = [];
  if (n * m > 4_000_000) return { keepA, keepB, pairs };
  const w = m + 1;
  const t = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      keepA[i] = true;
      keepB[j] = true;
      pairs.push([i, j]);
      i++;
      j++;
    } else if (t[(i + 1) * w + j]! >= t[i * w + j + 1]!) i++;
    else j++;
  }
  return { keepA, keepB, pairs };
}

function segmentsOf(text: string, toks: Token[], keep: boolean[]): Segment[] {
  const out: Segment[] = [];
  const push = (s: string, changed: boolean) => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last && last.changed === changed) last.text += s;
    else out.push({ text: s, changed });
  };
  let at = 0;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k]!;
    // Whitespace between two changed tokens belongs to the change, so "бір жарым" reads as one.
    const gapChanged = k > 0 && !keep[k - 1] && !keep[k];
    push(text.slice(at, t.from), gapChanged);
    push(t.text, !keep[k]);
    at = t.to;
  }
  push(text.slice(at), false);
  return out;
}

export function compareWords(source: string, quote: string): Comparison {
  const a = tokens(source);
  const b = tokens(quote);
  const { keepA, keepB, pairs } = lcsKeep(
    a.map((t) => t.text),
    b.map((t) => t.text),
  );
  const changes: Change[] = [];
  // Walk the gaps between kept pairs; each gap with something on either side is one change.
  const bounds: [number, number][] = [[-1, -1], ...pairs, [a.length, b.length]];
  for (let k = 0; k + 1 < bounds.length; k++) {
    const [ia, ib] = bounds[k]!;
    const [ja, jb] = bounds[k + 1]!;
    const src = ja - ia > 1 ? source.slice(a[ia + 1]!.from, a[ja - 1]!.to) : "";
    const qt = jb - ib > 1 ? quote.slice(b[ib + 1]!.from, b[jb - 1]!.to) : "";
    if (!src && !qt) continue;
    const change: Change = { source: src, quote: qt };
    const detail = src && qt ? charDetail(src, qt) : null;
    if (detail) {
      change.sourceParts = detail.source;
      change.quoteParts = detail.quote;
    }
    changes.push(change);
  }
  return { source: segmentsOf(source, a, keepA), quote: segmentsOf(quote, b, keepB), changes };
}

/** Code point LCS for short pairs that share most characters: shows the one letter that differs. */
export function charDetail(a: string, b: string): { source: Segment[]; quote: Segment[] } | null {
  const x = Array.from(a);
  const y = Array.from(b);
  if (x.length > 60 || y.length > 60) return null;
  const { keepA, keepB, pairs } = lcsKeep(x, y);
  if (pairs.length / Math.max(x.length, y.length) < 0.5) return null;
  const join = (chars: string[], keep: boolean[]) => {
    const out: Segment[] = [];
    chars.forEach((c, i) => {
      const last = out[out.length - 1];
      if (last && last.changed === !keep[i]) last.text += c;
      else out.push({ text: c, changed: !keep[i] });
    });
    return out;
  };
  return { source: join(x, keepA), quote: join(y, keepB) };
}

// ---------------------------------------------------------------------------
// Ranges with code points, context and the words at cut edges.

const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;

function charBefore(text: string, at: number): string {
  if (at <= 0) return "";
  const c = text.charCodeAt(at - 1);
  return c >= 0xdc00 && c <= 0xdfff && at >= 2 ? text.slice(at - 2, at) : text[at - 1]!;
}

function charAt(text: string, at: number): string {
  if (at >= text.length) return "";
  const cp = text.codePointAt(at)!;
  return String.fromCodePoint(cp);
}

function wordAround(text: string, at: number): string {
  let a = at;
  let b = at;
  while (a > 0 && WORD_CHAR.test(charBefore(text, a))) a -= charBefore(text, a).length;
  while (b < text.length && WORD_CHAR.test(charAt(text, b))) b += charAt(text, b).length;
  return text.slice(a, b);
}

function safeCut(text: string, at: number): number {
  return splitsPair(text, at) ? at - 1 : at;
}

function locate(text: string, spans: Span[]): Located[] {
  const cps = utf16ToCp(
    text,
    spans.flatMap((s) => [s.from, s.to]),
  );
  return spans.map((s, k) => {
    let b = safeCut(text, Math.max(0, s.from - LIMITS.context));
    if (b > 0) {
      const space = text.slice(b, s.from).search(/\s/u);
      if (space >= 0 && space < 20) b += space + 1;
    }
    let e = safeCut(text, Math.min(text.length, s.to + LIMITS.context));
    if (e < text.length) {
      const tail = text.slice(s.to, e);
      const space = tail.lastIndexOf(" ");
      if (space >= 0 && tail.length - space < 20) e = s.to + space;
    }
    const startInside = WORD_CHAR.test(charBefore(text, s.from)) && WORD_CHAR.test(charAt(text, s.from));
    const endInside = WORD_CHAR.test(charBefore(text, s.to)) && WORD_CHAR.test(charAt(text, s.to));
    return {
      start: cps[2 * k]!,
      end: cps[2 * k + 1]!,
      from: s.from,
      to: s.to,
      text: text.slice(s.from, s.to),
      before: text.slice(b, s.from),
      after: text.slice(s.to, e),
      beforeCut: b > 0,
      afterCut: e < text.length,
      startWord: startInside ? wordAround(text, s.from) : null,
      endWord: endInside ? wordAround(text, s.to) : null,
    };
  });
}
