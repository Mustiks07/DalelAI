import { AlignmentType, Document, Packer, Paragraph, TextRun } from "docx";
import { letterTitle, type LetterParagraph } from "./residentLetter";

function wordParagraph({ role, text }: LetterParagraph): Paragraph {
  // OOXML cannot represent control characters pasted from another application.
  if (!/^[\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]*$/u.test(text)) {
    throw new Error("invalid_document_character");
  }
  const runs = text.split(/\r\n|\r|\n/).map((line, i) => new TextRun({
    text: line, break: i ? 1 : undefined, bold: role === "title" || role === "heading",
    size: role === "title" ? 34 : role === "reference" ? 20 : 24,
    italics: role === "quote", color: role === "reference" ? "424B53" : "18212A",
  }));
  return new Paragraph({
    children: runs, alignment: role === "address" ? AlignmentType.RIGHT : AlignmentType.LEFT,
    keepNext: ["title", "heading", "reference"].includes(role),
    indent: role === "quote" ? { left: 360 } : undefined,
    spacing: { before: role === "title" ? 240 : role === "heading" ? 160 : 0, after: 90, line: 282 },
  });
}

export async function makeLetterDocx(paragraphs: LetterParagraph[]): Promise<Blob> {
  const document = new Document({
    creator: "Дәлел", lastModifiedBy: "Дәлел", title: letterTitle,
    styles: { default: { document: { run: { font: "Times New Roman", size: 24, language: { value: "kk-KZ" } } } } },
    sections: [{ properties: { page: {
      size: { width: 11906, height: 16838 },
      margin: { top: 1134, right: 1134, bottom: 1134, left: 1417 },
    } }, children: paragraphs.map(wordParagraph) }],
  });
  return Packer.toBlob(document);
}
