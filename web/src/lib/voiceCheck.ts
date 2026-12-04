// After dictation: the fragments a recogniser most often gets wrong and that matter most
// in a legal question: numbers, dates, amounts and their units. They are only pointed
// out for the resident to check; nothing is converted or rewritten.

const NUMBER_STEMS = [
  "нөл", "бір", "екі", "үш", "төрт", "бес", "алты", "жеті", "сегіз", "тоғыз", "он", "жиырма", "отыз",
  "қырық", "елу", "алпыс", "жетпіс", "сексен", "тоқсан", "жүз", "мың", "миллион", "миллиард", "жарым",
];
// Ordinal and case endings that can follow a number word ("бесінші", "сегізге", "мыңнан").
const NUMBER_ENDINGS = new RegExp(
  "^(?:|інші|ыншы|нші|ншы|сыншы|і|ы|сі|сы|еу|ау|ге|ке|ға|қа|а|е|ден|тен|нен|дан|тан|нан|де|те|да|та|ның|нің|дың|дің|тың|тің|ды|ді|ты|ті|ны|ні|мен|бен|пен|ер|ар|дап|деп|теп|тап)$",
  "u",
);
// "он" also starts ordinary words ("оны", "оның", "онда"): it needs one of these endings or none.
const SHORT_ENDINGS = /^(?:|ыншы|нан|ға|ның|мен|дап)$/u;
// Everyday words that begin like a number word.
const NOT_NUMBERS = new Set(["бірге", "бірден", "біреу", "біреудің", "біреуге", "біреуі"]);
const MONTHS = /^(?:қаңтар|ақпан|наурыз|сәуір|мамыр|маусым|шілде|тамыз|қыркүйек|қазан|қараша|желтоқсан)\p{L}*$/u;
// Units only count next to a number: "мереке күні" alone is not a quantity.
const UNITS = /^(?:теңге\p{L}*|тг|₸|сағат\p{L}*|сағ|минут\p{L}*|күн\p{L}*|апта\p{L}*|ай\p{L}{0,4}|жыл\p{L}*|пайыз\p{L}*|%|есе\p{L}*|рет\p{L}*|тиын\p{L}*|метр\p{L}*|шақырым\p{L}*)$/u;

function isNumberWord(word: string): boolean {
  if (/\d/u.test(word)) return true;
  if (NOT_NUMBERS.has(word)) return false;
  for (const stem of NUMBER_STEMS) {
    if (!word.startsWith(stem)) continue;
    const ending = word.slice(stem.length);
    if (stem === "он" ? SHORT_ENDINGS.test(ending) : NUMBER_ENDINGS.test(ending)) return true;
  }
  return false;
}

interface Token {
  text: string;
  from: number;
  to: number;
  kind: "number" | "unit" | "month" | "other";
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}₸%]+(?:[.,:/][\p{N}]+|-[\p{L}\p{N}]+)*/gu)) {
    const word = m[0].toLocaleLowerCase("kk");
    const kind = isNumberWord(word) ? "number" : MONTHS.test(word) ? "month" : UNITS.test(word) ? "unit" : "other";
    out.push({ text: m[0], from: m.index!, to: m.index! + m[0].length, kind });
  }
  return out;
}

export interface Fragment {
  text: string;
  from: number;
  to: number;
}

/**
 * Number, date and amount fragments in recognised text, in order. A fragment is a run of
 * number words or digits together with the units and month names right next to it.
 * Fragments repeat as they occur; the caller decides how to show them.
 */
export function importantFragments(text: string): Fragment[] {
  const tokens = tokenize(text);
  const fragments: Fragment[] = [];
  let i = 0;
  while (i < tokens.length) {
    if (tokens[i]!.kind !== "number") {
      i++;
      continue;
    }
    let start = i;
    let end = i;
    // Backwards only over a month ("наурыздың сегізі"): a unit belongs to the number before it.
    while (start > 0 && tokens[start - 1]!.kind === "month" && adjacent(text, tokens[start - 1]!, tokens[start]!)) start--;
    while (end + 1 < tokens.length && tokens[end + 1]!.kind !== "other" && adjacent(text, tokens[end]!, tokens[end + 1]!)) end++;
    const from = tokens[start]!.from;
    const to = tokens[end]!.to;
    fragments.push({ text: text.slice(from, to), from, to });
    i = end + 1;
  }
  return fragments;
}

/** Only whitespace (no sentence punctuation) between two tokens. */
function adjacent(text: string, a: Token, b: Token): boolean {
  return /^\s+$/u.test(text.slice(a.to, b.from));
}
