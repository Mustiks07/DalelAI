import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import type { Answer, Article } from "../../src/api/types";
import { makeLetterDocx } from "../../src/lib/letterDocx";
import { blankLetter, checkLetterSources, hasHolidayChoice, letterParagraphs } from "../../src/lib/residentLetter";

const quote = "Әр адам өз сұрағын қоя алады.";
const article: Article = {
  text: "😀 " + quote, doc_id: "TEST:7", article: "7", act_id: "TEST", title: "7-бап",
  act_title_ru: "Учебный пример", act_status: "in_force", repealed_article: false, valid_from: null, valid_until: null,
};
const evidence = { quote, doc_id: article.doc_id, chunk_id: "TEST:7#0", start: 2, end: 2 + [...quote].length };
const answer: Answer = {
  mode: "C", status: "complete", question: "Құпия сұрақ", answer: "Модельдің өз қорытындысы",
  claims: [{ part: "Сұрақ", text: "Модельдің өз қорытындысы", status: "supported", evidence: [evidence] }],
  retrieved: [evidence.chunk_id], citations: [article.doc_id], abstain: false, latency_s: 0, llm_calls: 1, snapshot: "test",
};

describe("resident's editable letter", () => {
  it("offers the holiday election only with a relevant question and an active verified choice of both remedies", () => {
    const source = {id:"CASE:9", reference:"", quote:"Мереке күніндегі жұмыс үшін жұмыскердің қалауы бойынша басқа демалыс күні беріледі немесе ақы төленеді."};
    const checked = {key:"unit", docId:source.id, evidence: {...evidence, doc_id: source.id, quote: source.quote}, source, active:true};
    const work = "В выходной я работал. Могу взять отгул?";
    expect(hasHolidayChoice(work,[checked])).toBe(true);
    expect(hasHolidayChoice("Мереке күні жұмыс істедім.",[checked])).toBe(true);
    expect(hasHolidayChoice("Жыл сайынғы демалыс кезінде мереке күндері есептеле ме? Демалыс ақысы қашан төленеді?",[checked])).toBe(false);
    expect(hasHolidayChoice("Некені қалай тіркеймін?",[checked])).toBe(false);
    expect(hasHolidayChoice(work,[{...checked, active:false}])).toBe(false);
    expect(hasHolidayChoice(work,[{...checked,source:{...source,quote:"Мереке күндеріндегі жұмыс үшін ақы төленеді."}}])).toBe(false);
    expect(hasHolidayChoice(work,[])).toBe(false);
  });

  it("checks against the original article using code point offsets and includes the actual identifier", async () => {
    const [entry] = await checkLetterSources(answer, async () => article);
    expect(entry && "source" in entry && entry.source.quote).toBe(quote);
    expect(entry && "source" in entry && entry.source.reference).toContain(article.doc_id);
  });

  it("refuses changed text, failed reads, a different article and material outside the answer context", async () => {
    const reads = [() => Promise.resolve({ ...article, text: "😀 " + quote.toUpperCase() }),
      () => Promise.reject(new Error("offline")), () => Promise.resolve({ ...article, doc_id: "OTHER:1" })];
    for (const read of reads) expect((await checkLetterSources(answer, read))[0]).toHaveProperty("reason");
    const read = vi.fn().mockResolvedValue(article);
    expect((await checkLetterSources({ ...answer, retrieved: [] }, read))[0]).toHaveProperty("reason");
    expect(read).not.toHaveBeenCalled();
  });

  it("exports an editable Word file with chosen text and no autofilled names, identifiers or model conclusions", async () => {
    const text = "Қандай құжат керек? & <өтініш>";
    const fields = { ...blankLetter, question: text };
    const blob = await makeLetterDocx(letterParagraphs(fields, []));
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const doc = await zip.file("word/document.xml")!.async("string");
    expect(doc).toContain("Қандай құжат керек? &amp; &lt;өтініш&gt;");
    for (const omitted of ["Кімнен:", "Кімге:", "TEST:7", answer.answer, answer.question])
      expect(doc).not.toContain(omitted);
    expect(await zip.file("[Content_Types].xml")!.async("string")).toContain("wordprocessingml.document.main+xml");
    expect(await zip.file("docProps/core.xml")!.async("string")).toContain("Дәлел");
  });

  it("keeps model conclusions out, keeps a selected quote verbatim, and exports the unresolved question separately", async () => {
    const [entry] = await checkLetterSources(answer, async () => article);
    if (!entry || !("source" in entry)) throw Error("fixture is not verified");
    const paragraphs = letterParagraphs({ ...blankLetter, question: "Нақты талап қандай?", unresolved: "Қайда жүгінемін?" }, [entry.source]);
    expect(paragraphs).toContainEqual({ role: "quote", text: quote });
    const doc = await JSZip.loadAsync(await (await makeLetterDocx(paragraphs)).arrayBuffer());
    const xml = await doc.file("word/document.xml")!.async("string");
    for (const text of [quote, "TEST:7", "Қосымша нақтылағым келетін мәселе", "Қайда жүгінемін?"]) expect(xml).toContain(text);
    expect(xml).not.toContain(answer.answer);
  });

  it("rejects pasted characters that cannot be represented in Word", async () => {
    await expect(makeLetterDocx([{ role: "body", text: "Қате\u0001мәтін" }])).rejects.toThrow("invalid_document_character");
  });
});
