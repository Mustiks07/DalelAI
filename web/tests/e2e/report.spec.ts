import fs from "node:fs";
import { ask, expect, noHorizontalOverflow, QUESTIONS, test } from "./fixtures";

test("report preview, print media, PDF, save and reopen after clearing the session", async ({ page }, info) => {
  await ask(page, QUESTIONS.holiday);
  await expect(page.getByText("Толық жауап").first()).toBeVisible();
  await page.getByRole("link", { name: /Анықтаманы қарау/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Анықтама");
  const sheet = page.locator(".report-sheet");
  await expect(sheet).toContainText("Құқықтық анықтама");
  await expect(sheet).toContainText(QUESTIONS.holiday);
  await expect(sheet).toContainText("DEMO:1#1");
  await expect(sheet).toContainText("436fbad5fac76f5d98225e4ad676bdb8029cb935");
  await expect(sheet.locator("blockquote")).toHaveCount(2);
  await noHorizontalOverflow(page);

  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".site-header")).toBeHidden();
  await expect(page.getByRole("button", { name: "Басып шығару немесе PDF" })).toBeHidden();
  await expect(sheet).toBeVisible();
  if (info.project.name === "desktop-1280") {
    const pdf = await page.pdf({ format: "A4", printBackground: true });
    expect(pdf.byteLength).toBeGreaterThan(20_000);
    fs.writeFileSync(info.outputPath("anyqtama.pdf"), pdf);
  }
  await page.emulateMedia({ media: "screen" });

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Файлға сақтау (JSON)" }).click();
  const file = await download;
  const path = info.outputPath("report.json");
  await file.saveAs(path);
  const saved = JSON.parse(fs.readFileSync(path, "utf8"));
  expect(saved.format).toBe("dalel-report/1");
  expect(saved.articles["DEMO:2"].title).toContain("2-бап");

  // Clear the session: everything typed disappears from this tab.
  await page.goto("./#/session");
  await page.getByRole("button", { name: "Сессияны тазалау" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Иә, тазалау" }).click();
  await expect(page.getByText("Сессия тазаланды")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Сұрақтар (0)" })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("dalel.session.v1"))).toBeNull();

  // Reopen the saved report: original quotes, no new request to either answer route.
  let answered = false;
  page.on("request", (r) => {
    if (/\/api\/v1\/(resident\/)?answers/.test(r.url())) answered = true;
  });
  await page.getByTestId("report-file").setInputFiles(path);
  await expect(page.getByText("Сақталған анықтама", { exact: true })).toBeVisible();
  await expect(page.locator("article.claim")).toHaveCount(2);
  await expect(page.locator("article.claim blockquote").first()).toHaveText(saved.case.versions[0].answer.data.claims[0].evidence[0].quote);
  expect(answered).toBe(false);
});

test("feedback is a local file with the question excluded by default", async ({ page }, info) => {
  await ask(page, QUESTIONS.marriage);
  await page.locator("article.claim").first().getByRole("button", { name: "Қате туралы хабарлау" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const preview = dialog.locator("pre.preview");
  await expect(preview).not.toContainText("Некені тіркеуге екеуміз");
  await dialog.getByLabel("Сұрағымның мәтінін қосу").check();
  await expect(preview).toContainText("Некені тіркеуге екеуміз");
  await dialog.getByLabel("Сұрағымның мәтінін қосу").uncheck();
  await dialog.getByText("Дәйексөз тұжырымды растамайды").click();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Файлды жүктеу" }).click();
  const file = await download;
  const path = info.outputPath("feedback.json");
  await file.saveAs(path);
  const body = JSON.parse(fs.readFileSync(path, "utf8"));
  expect(body.reason).toBe("quote_not_supporting");
  expect(body.question).toBeNull();
  expect(body.claim.part).toBeUndefined();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
