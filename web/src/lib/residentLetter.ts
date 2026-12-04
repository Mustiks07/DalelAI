import type { Answer, Article, Evidence } from "../api/types";
import { sliceCodePoints } from "./codepoints";
import { actStatus, docIdOf } from "./labels";

export interface LetterFields {
  recipient: string;
  sender: string;
  circumstances: string;
  question: string;
  unresolved: string;
}

export const blankLetter: LetterFields = {
  recipient: "", sender: "", circumstances: "", question: "", unresolved: "",
};

export const letterTitle = "Түсіндірме беру туралы өтініш";

export interface LetterSource {
  id: string;
  reference: string;
  quote: string;
}

type SourceCheck =
  | { key: string; docId: string; source: LetterSource }
  | { key: string; docId: string; reason: string };

export async function checkLetterSources(
  answer: Answer,
  read: (id: string) => Promise<Article>,
): Promise<SourceCheck[]> {
  const evidence = new Map<string, Evidence>();
  for (const claim of answer.claims) {
    for (const e of claim.evidence) {
      const key = JSON.stringify([e.doc_id, e.chunk_id, e.start, e.end, e.quote]);
      evidence.set(key, e);
    }
  }
  return Promise.all([...evidence].map(async ([key, e]): Promise<SourceCheck> => {
    const base = { key, docId: e.doc_id };
    if (!answer.citations.includes(e.doc_id) || !answer.retrieved.includes(e.chunk_id) || docIdOf(e.chunk_id) !== e.doc_id) {
      return { ...base, reason: "Үзінді жауапқа берілген немесе сілтеме жасалған дереккөздермен сәйкес келмейді." };
    }
    try {
      const article = await read(e.doc_id);
      if (article.doc_id !== e.doc_id || !e.quote.trim() || !Number.isInteger(e.start) ||
          !Number.isInteger(e.end) || sliceCodePoints(article.text, e.start, e.end) !== e.quote) {
        return { ...base, reason: "Дәйексөз баптың көрсетілген жеріндегі мәтінмен дәл сәйкес келмейді." };
      }
      const status = actStatus(article.act_status) + (article.repealed_article ? ", бап алып тасталған" : "");
      return { ...base, source: {
        id: article.doc_id,
        reference: [article.act_title_ru, article.title, article.doc_id, status].filter(Boolean).join(" · "),
        quote: e.quote,
      } };
    } catch {
      return { ...base, reason: "Баптың толық мәтінін ашып, дәйексөзді тексеру мүмкін болмады." };
    }
  }));
}

export interface LetterParagraph {
  role: "address" | "title" | "heading" | "body" | "reference" | "quote";
  text: string;
}

/** The on-screen preview and Word document use exactly the same paragraphs. */
export function letterParagraphs(fields: LetterFields, sources: LetterSource[]): LetterParagraph[] {
  const out: LetterParagraph[] = [];
  const section = (label: string, value: string) => {
    if (!value.trim()) return;
    out.push({ role: "heading", text: label });
    for (const line of value.trim().split(/\r\n|\r|\n/)) out.push({ role: "body", text: line });
  };
  if (fields.recipient.trim()) out.push({ role: "address", text: "Кімге: " + fields.recipient.trim() });
  if (fields.sender.trim()) out.push({ role: "address", text: "Кімнен: " + fields.sender.trim() });
  out.push({ role: "title", text: letterTitle }, { role: "body", text: "Төмендегі сұрағым бойынша жазбаша түсіндірме беруіңізді сұраймын." });
  section("Жағдайым", fields.circumstances);
  section("Сұрағым", fields.question);
  section("Қосымша нақтылағым келетін мәселе", fields.unresolved);
  if (sources.length) {
    out.push({ role: "heading", text: "Өтінішке қоса берілген дәйексөздер" });
    for (const s of sources) {
      out.push({ role: "reference", text: s.reference }, { role: "quote", text: s.quote });
    }
  }
  return out;
}
