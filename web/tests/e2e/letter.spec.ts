import fs from "node:fs/promises";
import JSZip from "jszip";
import { ask, expect, noHorizontalOverflow, QUESTIONS, test } from "./fixtures";

test("resident edits a private letter and saves exactly the preview and selected source as Word", async ({ page }, info) => {
  await ask(page, QUESTIONS.holiday);
  await page.getByRole("link", { name: /Анықтаманы қарау/ }).filter({ visible: true }).first().click();
  await page.getByRole("link", { name: "Өтініш жобасын әзірлеу" }).click();
  const preview = page.getByRole("article", { name: "Хатты алдын ала қарау" });
  const save = page.getByRole("button", { name: "Word файлын сақтау (.docx)" });
  await expect(preview).not.toContainText(QUESTIONS.holiday);
  await expect(page.getByLabel("Кімге", { exact: true })).toHaveValue("");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("Негізгі сұрағыңызды");
  await page.getByRole("button", { name: "Бастапқы сұрағымды қолдану" }).click();
  await page.getByLabel("Негізгі сұрағым").fill("Мереке күні істелген жұмыстың ақысын қалай есептейді?");
  await page.getByLabel("Кімге", { exact: true }).fill("Кадр бөліміне");
  await page.getByLabel("Жағдайым", { exact: true }).fill("Мереке күні жұмыс істедім.");
  await page.getByLabel("Ашық қалған сұрағым").fill("Есепті жазбаша қайдан аламын?");
  const choices = page.getByRole("checkbox");
  await expect(choices).toHaveCount(2);
  await choices.nth(0).check();
  await choices.nth(1).check();
  await choices.nth(0).uncheck();
  await expect(preview).toContainText("DEMO:2");
  await expect(preview).not.toContainText("DEMO:1");
  await page.getByRole("link", { name: "Жауапқа оралу" }).click();
  await page.getByRole("link", { name: "Өтініш жобасын әзірлеу" }).filter({ visible: true }).first().click();
  await expect(preview).toContainText("Кадр бөліміне");
  await expect(preview).toContainText("DEMO:2");
  await noHorizontalOverflow(page);
  const paragraphs = await preview.locator("p").allTextContents();
  const sent: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET") sent.push(request.url()); });
  const file = page.waitForEvent("download");
  await save.click();
  const download = await file;
  expect(download.suggestedFilename()).toMatch(/^dalel-otinish-.+\.docx$/);
  const path = info.outputPath("resident-letter.docx");
  await download.saveAs(path);
  const zip = await JSZip.loadAsync(await fs.readFile(path));
  const xml = await zip.file("word/document.xml")!.async("string");
  const actual = await page.evaluate((xml) => {
    const parsed = new DOMParser().parseFromString(xml, "application/xml");
    const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    return [...parsed.getElementsByTagNameNS(ns, "p")].map((p) =>
      [...p.getElementsByTagNameNS(ns, "t")].map((t) => t.textContent).join(""));
  }, xml);
  expect(actual).toEqual(paragraphs);
  expect(sent).toEqual([]);
});

test("an unanswered case can produce a neutral letter without sources", async ({ page }, info) => {
  await ask(page, QUESTIONS.booking);
  await page.getByRole("link", { name: "Өтініш жобасын әзірлеу" }).filter({ visible: true }).first().click();
  await expect(page.getByText("Жауапта дәйексөз жоқ.", { exact: false })).toBeVisible();
  await page.getByLabel("Негізгі сұрағым").fill("Өтінішті қайдан алуға болады?");
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "Word файлын сақтау (.docx)" }).click();
  const path = info.outputPath("no-sources.docx");
  await (await file).saveAs(path);
  const zip = await JSZip.loadAsync(await fs.readFile(path));
  const xml = await zip.file("word/document.xml")!.async("string");
  expect(xml).toContain("Өтінішті қайдан алуға болады?");
  expect(xml).not.toContain("Кімнен:");
  expect(xml).not.toContain("дәйексөздер");
});

test("mismatched original is visibly rejected and excluded from the downloadable choices", async ({ page }) => {
  await page.route("**/api/v1/articles/DEMO%3A2", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ json: { ...(await res.json()), text: "Өзгерген мәтін." } });
  });
  await ask(page, QUESTIONS.holiday);
  await page.getByRole("link", { name: "Өтініш жобасын әзірлеу" }).filter({ visible: true }).first().click();
  await expect(page.getByRole("note")).toContainText("DEMO:2");
  await expect(page.getByRole("note")).toContainText("Үзінді хатқа қосылмайды");
  await expect(page.getByRole("checkbox")).toHaveCount(1);
});

test("two private letter drafts follow their case across reload and are cleared with it", async ({ page }, info) => {
  async function savedCase(question: string) {
    await ask(page, question);
    const link = page.getByRole("link", { name: /Анықтаманы қарау/ }).filter({ visible: true }).first();
    await expect(link).toBeVisible();
    const target = await link.getAttribute("href");
    return target!.match(/#\/case\/([^/]+)/)![1];
  }
  const first = await savedCase(QUESTIONS.holiday);
  await page.goto("./#/session/" + first);
  await page.getByLabel("Кімге", { exact: true }).fill("Құпия мекеме");
  await page.getByRole("checkbox").first().check();
  await page.reload();
  await expect(page.getByLabel("Кімге", { exact: true })).toHaveValue("Құпия мекеме");
  await expect(page.getByRole("checkbox").first()).toBeChecked();
  const second = await savedCase(QUESTIONS.marriage);
  await page.goto("./#/session/" + second);
  await expect(page.getByLabel("Кімге", { exact: true })).toHaveValue("");
  await page.getByLabel("Кімге", { exact: true }).fill("Екінші мекеме");
  await page.goto("./#/session/" + first);
  await expect(page.getByLabel("Кімге", { exact: true })).toHaveValue("Құпия мекеме");
  await page.goto("./#/case/" + first + "/report");
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Файлға сақтау (JSON)" }).click();
  const file = info.outputPath("private-draft-report.json");
  await (await pending).saveAs(file);
  expect(await fs.readFile(file, "utf8")).not.toContain("Құпия мекеме");
  await page.goto("./#/session/" + first);
  await page.getByRole("button", { name: "Өшіру", exact: true }).click();
  await expect(page.getByLabel("Кімге", { exact: true })).toHaveValue("Екінші мекеме");
  expect(await page.evaluate(() => sessionStorage.getItem("dalel.session.v1"))).not.toContain("Құпия мекеме");
  await page.getByRole("button", { name: "Сессияны тазалау" }).click();
  await page.getByRole("button", { name: "Иә, тазалау" }).click();
  await expect(page.getByRole("heading", {name:"Сұрақтар (0)"})).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("dalel.session.v1"))).toBeNull();
});
