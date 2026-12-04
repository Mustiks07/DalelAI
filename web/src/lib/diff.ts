// Word-level difference between two short texts (situation versions, conclusions).

export interface DiffToken {
  text: string;
  op: "same" | "add" | "del";
}

// A word keeps its trailing whitespace, so consecutive changed words form one
// readable run ("кесте бойынша" → "кестеден тыс") instead of interleaving.
function tokenize(text: string): string[] {
  return text.match(/^\s+|\S+\s*/gu) ?? [];
}

export function wordDiff(before: string, after: string): DiffToken[] {
  const a = tokenize(before);
  const b = tokenize(after);
  const ka = a.map((t) => t.trim());
  const kb = b.map((t) => t.trim());
  const n = a.length;
  const m = b.length;
  if (n * m > 4_000_000) {
    return [
      { text: before, op: "del" },
      { text: after, op: "add" },
    ];
  }
  // LCS table, row-major with (n+1)*(m+1) cells.
  const w = m + 1;
  const table = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * w + j] =
        ka[i] === kb[j] ? table[(i + 1) * w + j + 1]! + 1 : Math.max(table[(i + 1) * w + j]!, table[i * w + j + 1]!);
    }
  }
  const out: DiffToken[] = [];
  const push = (text: string, op: DiffToken["op"]) => {
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += text;
    else out.push({ text, op });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ka[i] === kb[j]) {
      push(b[j]!, "same");
      i++;
      j++;
    } else if (table[(i + 1) * w + j]! >= table[i * w + j + 1]!) {
      push(a[i]!, "del");
      i++;
    } else {
      push(b[j]!, "add");
      j++;
    }
  }
  while (i < n) push(a[i++]!, "del");
  while (j < m) push(b[j++]!, "add");
  // Whitespace-only changes are not meaningful to a reader.
  return out
    .filter((t) => !(t.op === "del" && !t.text.trim()))
    .map((t) => (t.op === "add" && !t.text.trim() ? { ...t, op: "same" as const } : t));
}

export function hasChanges(tokens: DiffToken[]): boolean {
  return tokens.some((t) => t.op !== "same");
}
