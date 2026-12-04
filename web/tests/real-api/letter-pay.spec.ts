/// <reference types="vite/client" />
// The letter's minimum-pay calculation on the REAL server and index, from the archived card of
// a real C answer (public/examples/holiday-case.json) that cites K1500000414:109. No model call:
// the card is opened from the archive and the quote is checked against the article in force.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";

const nb = (s: string) => s.replace(/ /gu, " ");
const FORMULA = `${nb("8 сағ")} × ${nb("2 000 ₸")} × 1,5 = ${nb("24 000 ₸")}`;

async function docxParagraphs(page: Page, info: TestInfo, name: string): Promise<string[]> {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Word файлын сақтау (.docx)" }).click();
  const file = info.outputPath(name + ".docx");
  await (await pending).saveAs(file);
  const xml = await (await JSZip.loadAsync(await readFile(file))).file("word/document.xml")!.async("string");
  return page.evaluate((content) => {
    const doc = new DOMParser().parseFromString(content, "application/xml");
    return Array.from(doc.getElementsByTagNameNS("*", "p"), (p) => p.textContent ?? "");
  }, xml);
}

test("archived K1500000414:109 card → letter → 8 h × 2 000 ₸ × 1,5 = 24 000 ₸ in the preview and in Word", async ({ page }, info) => {
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST") posts.push(new URL(r.url()).pathname); });
  const archive = await (await page.request.get("examples/holiday-case.json")).json();
  const cited = archive.case.versions[0].answer.data.claims[1].evidence[0];
  expect(cited.doc_id).toBe("K1500000414:109");

  await page.goto("./#/lab");
  await page.getByRole("button", { name: "Сақталған жауапты іс ретінде ашу" }).click();
  await page.getByRole("link", { name: "Өтініш жобасын әзірлеу" }).filter({ visible: true }).first().click();
  await expect(page.getByRole("heading", { name: "Өтініш жобасы" })).toBeVisible();
  await page.getByLabel("Кімге", { exact: true }).fill("Кадр бөліміне");
  await page.getByRole("group", { name: "Не сұраймын" }).getByRole("button", { name: "Ақшалай төлем" }).click();
  const section = page.getByRole("region", { name: /Ақшалай төлемнің ең төменгі есебі/ });
  await expect(section.locator("figcaption")).toContainText("109");
  await expect(section.locator("blockquote")).toHaveText(cited.quote);
  await expect(section.locator("blockquote mark")).toHaveText("бір жарым еседен төмен болмайтын");
  await section.getByLabel("Жұмыс істеген сағат").fill("8");
  await section.getByLabel("Бір сағаттық мөлшерлеме, ₸").fill("2 000");
  await expect(section.locator("[data-pay-formula]")).toHaveText(FORMULA);
  await section.getByRole("checkbox", { name: "Есепті өтінішке қосу" }).check();
  await section.screenshot({ path: info.outputPath("pay-section.png") });
  const preview = page.getByRole("article", { name: "Хатты алдын ала қарау" });
  const shown = await preview.locator("p").allTextContents();
  expect(shown).toContain(`Есептеу: ${FORMULA}`);
  expect(shown).toContain(`Көрсетілген сағаттар үшін мысал шарттарындағы ең төменгі жалпы сома: ${nb("24 000 ₸")}.`);
  expect(shown).toContain(cited.quote);
  expect(shown.some((p) => p.startsWith("Есептің негізі: ") && p.includes("109"))).toBe(true);
  expect(await docxParagraphs(page, info, "real-pay-8h")).toEqual(shown);

  await section.getByLabel("Жұмыс істеген сағат").fill("1,5");
  await expect(section.locator("[data-pay-total]")).toHaveText(nb("4 500 ₸"));
  expect((await docxParagraphs(page, info, "real-pay-1-5h")).join("\n")).toContain(nb("4 500 ₸"));

  // The basis opens at the cited range of the article in force, and the reader returns to the letter.
  await section.getByRole("link", { name: "Түпнұсқадан осы аралықты ашу" }).click();
  await expect(page.locator("mark.hl").first()).toBeVisible();
  expect(await page.locator("mark.hl").evaluateAll((m) => m.map((e) => e.textContent).join(""))).toBe(cited.quote);
  await page.getByRole("button", { name: "Өтінішке оралу" }).click();
  await expect(section.locator("[data-pay-total]")).toHaveText(nb("4 500 ₸"));

  // A day off instead of pay: the amount leaves the letter, the typed letter data stays.
  await page.getByRole("group", { name: "Не сұраймын" }).getByRole("button", { name: "Демалыс күні" }).click();
  await expect(page.locator('[data-pay-state="day_off"]')).toBeVisible();
  const dayOff = (await docxParagraphs(page, info, "real-day-off")).join("\n");
  expect(dayOff).not.toContain("Есептеу:");
  expect(dayOff).not.toContain(nb("4 500 ₸"));
  await expect(page.getByLabel("Кімге", { exact: true })).toHaveValue("Кадр бөліміне");
  expect(posts).toEqual([]);
});
