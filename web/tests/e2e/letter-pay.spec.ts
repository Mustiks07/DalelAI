// UI tests (API double): the optional minimum-pay calculation of the resident's letter.
// DEMO articles are synthetic; the competition article K1500000414:109 is checked with the
// real index in tests/real-api/letter-pay.spec.ts and with its original text in unit tests.
import fs from "node:fs/promises";
import JSZip from "jszip";
import type { Page, TestInfo } from "@playwright/test";
import { ask, expect, noHorizontalOverflow, QUESTIONS, test } from "./fixtures";

const nb = (s: string) => s.replace(/ /gu, " ");
const FORMULA_8 = `${nb("8 сағ")} × ${nb("2 000 ₸")} × 1,5 = ${nb("24 000 ₸")}`;
const TOTAL_LINE_8 = `Көрсетілген сағаттар үшін мысал шарттарындағы ең төменгі жалпы сома: ${nb("24 000 ₸")}.`;

async function openLetter(page: Page, question = QUESTIONS.holiday): Promise<string> {
  await ask(page, question);
  const link = page.getByRole("link", { name: "Өтініш жобасын әзірлеу" }).filter({ visible: true }).first();
  await expect(link).toBeVisible();
  const id = (await link.getAttribute("href"))!.match(/#\/case\/([^/]+)/)![1]!;
  await link.click();
  await expect(page.getByRole("heading", { name: "Өтініш жобасы" })).toBeVisible();
  return id;
}

const preview = (page: Page) => page.getByRole("article", { name: "Хатты алдын ала қарау" });

async function docxParagraphs(page: Page, info: TestInfo, name: string): Promise<string[]> {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Word файлын сақтау (.docx)" }).click();
  const file = info.outputPath(name + ".docx");
  await (await pending).saveAs(file);
  const xml = await (await JSZip.loadAsync(await fs.readFile(file))).file("word/document.xml")!.async("string");
  return page.evaluate((content) => {
    const doc = new DOMParser().parseFromString(content, "application/xml");
    return Array.from(doc.getElementsByTagNameNS("*", "p"), (p) => p.textContent ?? "");
  }, xml);
}

test("pay chosen: the checked quote gives 1,5; 8 h × 2 000 ₸ is 24 000 ₸ on screen, in the preview and in Word", async ({ page }, info) => {
  await openLetter(page);
  const calc = page.locator("[data-pay-state]");
  await expect(calc).toHaveAttribute("data-pay-state", "choose");
  await page.getByLabel("Кімге", { exact: true }).fill("Кадр бөліміне");
  await page.getByRole("group", { name: "Не сұраймын" }).getByRole("button", { name: "Ақшалай төлем" }).click();
  const section = page.getByRole("region", { name: /Ақшалай төлемнің ең төменгі есебі/ });
  await expect(section).toBeVisible();
  await expect(section.locator("blockquote mark")).toHaveText("бір жарым еседен төмен болмайтын");
  await expect(section.locator("figcaption")).toContainText("DEMO:2");
  await expect(section.locator("figcaption")).toContainText("Расталды");
  await section.getByLabel("Жұмыс істеген сағат").fill("8");
  await section.getByLabel("Бір сағаттық мөлшерлеме, ₸").fill("2000");
  await expect(section.locator("[data-pay-formula]")).toHaveText(FORMULA_8);
  await expect(section.locator("[data-pay-total]")).toHaveText(nb("24 000 ₸"));
  // Nothing goes into the letter until the resident attaches it.
  await expect(preview(page)).not.toContainText("24");
  await section.getByRole("checkbox", { name: "Есепті өтінішке қосу" }).check();
  const shown = await preview(page).locator("p").allTextContents();
  expect(shown).toContain(`Есептеу: ${FORMULA_8}`);
  expect(shown).toContain(TOTAL_LINE_8);
  expect(shown).toContain("Ең төменгі еселік: 1,5 (баптағы «бір жарым еседен төмен болмайтын»)");
  expect(shown.some((p) => p.startsWith("Есептің негізі: ") && p.includes("DEMO:2"))).toBe(true);
  await noHorizontalOverflow(page);
  expect(await docxParagraphs(page, info, "pay-8h")).toEqual(shown);

  // Decimal comma, then a decimal point: 1,5 h → 4 500 ₸.
  await section.getByLabel("Жұмыс істеген сағат").fill("1,5");
  await expect(section.locator("[data-pay-total]")).toHaveText(nb("4 500 ₸"));
  await section.getByLabel("Жұмыс істеген сағат").fill("1.5");
  await expect(section.locator("[data-pay-total]")).toHaveText(nb("4 500 ₸"));
  const changed = await docxParagraphs(page, info, "pay-1-5h");
  expect(changed).toContain(`${"Көрсетілген сағаттар үшін мысал шарттарындағы ең төменгі жалпы сома"}: ${nb("4 500 ₸")}.`);
  expect(changed.join("\n")).not.toContain("24 000");
});

test("invalid hours or rate show a message and keep any amount out of the letter", async ({ page }, info) => {
  await openLetter(page);
  await page.getByRole("group", { name: "Не сұраймын" }).getByRole("button", { name: "Ақшалай төлем" }).click();
  const section = page.getByRole("region", { name: /Ақшалай төлемнің ең төменгі есебі/ });
  const hours = section.getByLabel("Жұмыс істеген сағат");
  const rate = section.getByLabel("Бір сағаттық мөлшерлеме, ₸");
  await section.getByRole("checkbox", { name: "Есепті өтінішке қосу" }).check();
  await expect(section.getByText("Жұмыс істеген сағат санын жазыңыз.")).toBeVisible();
  await expect(section.getByText("Есеп хатқа әзірге кірмейді")).toBeVisible();
  for (const [h, r, message] of [
    ["-8", "2000", "Сағат саны теріс бола алмайды."],
    ["сегіз", "2000", "Мұнда тек сағат санын жазыңыз."],
    ["0", "2000", "Сағат саны нөлден үлкен болуы керек."],
    ["8", "2.000", "Тиынды ең көбі екі цифрмен жазыңыз."],
    ["8", "", "Бір сағаттық мөлшерлемені теңгемен жазыңыз."],
  ]) {
    await hours.fill(h!);
    await rate.fill(r!);
    await expect(section.getByText(message!)).toBeVisible();
    await expect(hours.or(rate).and(page.locator("[aria-invalid=true]"))).toHaveCount(1);
    await expect(preview(page)).not.toContainText("Ақшалай төлемнің ең төменгі есебі");
  }
  const paragraphs = await docxParagraphs(page, info, "pay-invalid");
  expect(paragraphs.join("\n")).not.toContain("Есептеу:");
});

test("choosing a day off removes the amount from the letter and keeps everything the resident wrote", async ({ page }, info) => {
  const id = await openLetter(page);
  const choice = page.getByRole("group", { name: "Не сұраймын" });
  await choice.getByRole("button", { name: "Ақшалай төлем" }).click();
  const section = page.getByRole("region", { name: /Ақшалай төлемнің ең төменгі есебі/ });
  await section.getByLabel("Жұмыс істеген сағат").fill("8");
  await section.getByLabel("Бір сағаттық мөлшерлеме, ₸").fill("2000");
  await section.getByRole("checkbox", { name: "Есепті өтінішке қосу" }).check();
  await page.getByLabel("Кімге", { exact: true }).fill("Кадр бөліміне");
  await page.getByLabel("Жағдайым", { exact: true }).fill("Мереке күні 8 сағат жұмыс істедім.");
  await expect(preview(page)).toContainText(TOTAL_LINE_8);

  await choice.getByRole("button", { name: "Демалыс күні" }).click();
  await expect(page.locator("[data-pay-state]")).toHaveAttribute("data-pay-state", "day_off");
  await expect(page.locator("[data-pay-state]")).toContainText("Бұрын қосылған есеп хаттан алынды.");
  await expect(preview(page)).not.toContainText("Есептеу:");
  await expect(preview(page)).not.toContainText("24 000");
  await expect(preview(page)).toContainText("Кадр бөліміне");
  await expect(preview(page)).toContainText("Мереке күні 8 сағат жұмыс істедім.");
  const dayOff = await docxParagraphs(page, info, "day-off");
  expect(dayOff.join("\n")).not.toContain("24 000");
  expect(dayOff.join("\n")).not.toContain("Есептеу:");

  // Back to pay after a reload: inputs were kept, the amount is computed again from them.
  await page.reload();
  await choice.getByRole("button", { name: "Ақшалай төлем" }).click();
  await expect(section.getByLabel("Жұмыс істеген сағат")).toHaveValue("8");
  await expect(preview(page)).toContainText(TOTAL_LINE_8);
  // The stored draft holds what was typed, never a computed sum.
  const stored = await page.evaluate(() => sessionStorage.getItem("dalel.session.v1") ?? "");
  const draft = JSON.parse(stored).cases.find((c: { id: string }) => c.id === id).letterDrafts;
  expect(JSON.stringify(draft)).toContain('"calculation":{"hours":"8","rate":"2000","attached":true}');
  expect(stored).not.toContain("24 000");
  expect(stored).not.toContain("24 000");
});

test("the source of the calculation opens at the same range in the reader and returns to the letter", async ({ page }) => {
  await openLetter(page);
  await page.getByRole("group", { name: "Не сұраймын" }).getByRole("button", { name: "Ақшалай төлем" }).click();
  const section = page.getByRole("region", { name: /Ақшалай төлемнің ең төменгі есебі/ });
  const link = section.getByRole("link", { name: "Түпнұсқадан осы аралықты ашу" });
  const target = new URLSearchParams((await link.getAttribute("href"))!.split("?")[1]);
  await link.click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("2-бап");
  expect(new URLSearchParams(new URL(page.url()).hash.split("?")[1]).get("s")).toBe(target.get("s"));
  await expect(page.locator("mark.hl").first()).toBeVisible();
  const marked = await page.locator("mark.hl").evaluateAll((els) => els.map((e) => e.textContent).join(""));
  expect(marked).toBe("Мереке күнгі жұмысқа ақы қызметкердің күндік (сағаттық) мөлшерлемесі негізге алына отырып, бір жарым еседен төмен болмайтын мөлшерде төленеді.");
  await page.getByRole("button", { name: "Өтінішке оралу" }).click();
  await expect(page.getByRole("heading", { name: "Өтініш жобасы" })).toBeVisible();
  await expect(section).toBeVisible();
});

test("a partial answer without the pay basis offers no calculation", async ({ page }) => {
  // The double has no basis for "қосымша қанша" until money is named in the question.
  await openLetter(page, "Мереке күні жұмыс істедім. Оның орнына басқа демалыс күнін таңдай аламын ба? Маған қосымша қанша төленеді?");
  await page.getByRole("group", { name: "Не сұраймын" }).getByRole("button", { name: "Ақшалай төлем" }).click();
  const note = page.locator("[data-pay-state]");
  await expect(note).toHaveAttribute("data-pay-state", "unavailable");
  await expect(note).toContainText("тексерілген дәйексөз жоқ");
  await expect(page.getByLabel("Жұмыс істеген сағат")).toHaveCount(0);
  await expect(preview(page)).not.toContainText("Есептеу:");
});

test("a repealed article or a quote that no longer matches its range is never used", async ({ page }) => {
  await page.route("**/api/v1/articles/DEMO%3A2", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ json: { ...(await res.json()), act_status: "repealed" } });
  });
  await openLetter(page);
  await page.getByRole("group", { name: "Не сұраймын" }).getByRole("button", { name: "Ақшалай төлем" }).click();
  await expect(page.locator("[data-pay-state]")).toHaveAttribute("data-pay-state", "unavailable");
  await expect(page.locator("[data-pay-state]")).toContainText("қолданыста емес");

  await page.unroute("**/api/v1/articles/DEMO%3A2");
  await page.route("**/api/v1/articles/DEMO%3A2", async (route) => {
    const res = await route.fetch();
    const article = await res.json();
    // One character inserted before the quote: the cited range now points at other text.
    await route.fulfill({ json: { ...article, text: "Ж" + article.text } });
  });
  await openLetter(page);
  await page.getByRole("group", { name: "Не сұраймын" }).getByRole("button", { name: "Ақшалай төлем" }).click();
  await expect(page.locator("[data-pay-state]")).toHaveAttribute("data-pay-state", "unavailable");
  await expect(page.getByRole("note").filter({ hasText: "DEMO:2" })).toContainText("дәл сәйкес келмейді");
  await expect(page.getByLabel("Жұмыс істеген сағат")).toHaveCount(0);
});

test("questions outside holiday pay show nothing, and drafts saved before the calculation still open", async ({ page }) => {
  await openLetter(page, QUESTIONS.marriage);
  await expect(page.locator("[data-pay-state]")).toHaveCount(0);
  const id = await openLetter(page);
  // A draft written by the earlier version of the letter: no calculation field. It is put
  // in place before the app starts, after the page being left has saved its own state.
  await page.addInitScript((caseId) => {
    if (sessionStorage.getItem("test.old-draft")) return;
    sessionStorage.setItem("test.old-draft", "1");
    const raw = JSON.parse(sessionStorage.getItem("dalel.session.v1")!);
    const c = raw.cases.find((x: { id: string }) => x.id === caseId);
    c.letterDrafts = { 0: { fields: { recipient: "Ескі жоба", sender: "", circumstances: "", question: "Ескі сұрақ", unresolved: "", holidayChoice: "pay" }, selected: [] } };
    sessionStorage.setItem("dalel.session.v1", JSON.stringify(raw));
  }, id);
  await page.reload();
  await expect(page.getByLabel("Кімге", { exact: true })).toHaveValue("Ескі жоба");
  const section = page.getByRole("region", { name: /Ақшалай төлемнің ең төменгі есебі/ });
  await expect(section.getByRole("checkbox", { name: "Есепті өтінішке қосу" })).not.toBeChecked();
  await expect(section.getByLabel("Жұмыс істеген сағат")).toHaveValue("");
  await expect(preview(page)).toContainText("Ескі сұрақ");
  await expect(preview(page)).not.toContainText("Есептеу:");
});
