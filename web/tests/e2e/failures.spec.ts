import { ask, expect, QUESTIONS, scenario, test } from "./fixtures";

test("model unavailable: catalog and found passages still work, retry succeeds", async ({ page }) => {
  await scenario(page, { model: "down", answerDelayMs: 50 });
  await page.goto("./");
  await expect(page.getByText("Тіл моделі қолжетімсіз").first()).toBeVisible();
  const menu = page.getByRole("button", {name: "Мәзір", exact: true});
  if (await menu.isVisible()) await menu.click();
  await expect(page.getByRole("button", { name: /Жүйе күйі: Модель қолжетімсіз/ })).toBeVisible();
  if (await page.getByRole("dialog").isVisible()) await page.keyboard.press("Escape");

  await ask(page, QUESTIONS.marriage);
  const err = page.locator('[data-error-kind="model"]');
  await expect(err).toContainText("Техникалық қате · Тіл моделі қолжетімсіз");
  await expect(err).toContainText("model_unavailable");
  await expect(page.getByText("Толық жауап")).toHaveCount(0);
  const found = page.getByRole("list", { name: "Табылған үзінділер тізімі" });
  await expect(found.getByRole("listitem").first()).toBeVisible();

  // A found passage opens in the reader without the model.
  await found.getByRole("link").first().click();
  await expect(page.locator("mark.hl")).toBeVisible();
  await page.getByRole("button", { name: "Жауапқа оралу" }).click();

  await scenario(page, { model: "up" });
  await page.getByRole("button", { name: "Жауапты қайталау" }).click();
  await expect(page.getByText("Толық жауап").first()).toBeVisible();
  await expect(page.locator("article.claim")).toHaveCount(2);

  await page.goto("./#/catalog?q=неке");
  await expect(page.locator(".result").first()).toBeVisible();
});

test("cancel while waiting, then send again", async ({ page }) => {
  await scenario(page, { answerDelayMs: 8000 });
  await ask(page, QUESTIONS.holiday);
  await expect(page.getByText("Жауап дайындалуда")).toBeVisible();
  await page.getByRole("button", { name: "Тоқтату" }).click();
  await expect(page.getByText("Сұрау тоқтатылды").first()).toBeVisible();
  for (const panel of await page.locator('[data-error-kind="aborted"]').all()) await expect(panel).not.toContainText("Техникалық қате");
  await scenario(page, { answerDelayMs: 100 });
  await page.getByRole("button", { name: "Қайта жіберу" }).click();
  await expect(page.getByText("Толық жауап").first()).toBeVisible();
});

test("timeout and malformed answers are technical errors", async ({ page }) => {
  await scenario(page, { answerError: "timeout", answerDelayMs: 50 });
  await ask(page, QUESTIONS.holiday);
  await expect(page.locator('[data-error-kind="timeout"]')).toContainText("Техникалық қате · Күту уақыты бітті");
  await scenario(page, { answerError: "bad_json" });
  await page.getByRole("button", { name: "Жауапты қайталау" }).click();
  await expect(page.locator('[data-error-kind="server"]')).toContainText("bad_json");
});

test("busy model, unverifiable model output and context overflow are technical errors", async ({ page }) => {
  await scenario(page, { answerError: "busy", answerDelayMs: 50 });
  await ask(page, QUESTIONS.holiday);
  const err = page.locator('[data-error-kind="model"]');
  await expect(err).toContainText("Техникалық қате · Модель бос емес");
  await expect(err).toContainText("HTTP 429");
  // Found passages stay available while generation fails.
  await expect(page.getByRole("list", { name: "Табылған үзінділер тізімі" }).locator("li").first()).toBeVisible();
  await scenario(page, { answerError: "invalid_model" });
  await page.getByRole("button", { name: "Жауапты қайталау" }).click();
  await expect(err).toContainText("Модель жауабы тексеруден өтпеді");
  await expect(page.getByText("Негіз жеткіліксіз")).toHaveCount(0); // never shown as a legal outcome
  await scenario(page, { answerError: "overflow" });
  await page.getByRole("button", { name: "Жауапты қайталау" }).click();
  await expect(err).toContainText("Үзінділер модельге сыймады");
  await scenario(page, { answerError: null });
  await page.getByRole("button", { name: "Жауапты қайталау" }).click();
  await expect(page.getByText("Толық жауап").first()).toBeVisible();
});

test("keeps overlength drafts and rejects submission using Unicode code points", async ({ page }) => {
  await page.goto("./");
  const area = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  const draft = "😀".repeat(1801);
  await area.fill(draft);
  await area.press("Control+Enter");
  await expect(area).toHaveValue(draft);
  await expect(page.getByRole("alert")).toContainText("1801 таңба");
  await expect(area).toBeFocused();
});

test("server unreachable is shown as such", async ({ page }) => {
  await scenario(page, { serverDown: true });
  await page.goto("./");
  await expect(page.getByText("Жергілікті Дәлел сервері жауап бермейді.")).toBeVisible();
  await page.goto("./#/catalog");
  await expect(page.locator('[data-error-kind="network"]')).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "127.0.0.1:8070" })).toHaveCount(0);
  await scenario(page, { serverDown: false });
  await page.getByRole("button", { name: "Қайталау" }).click();
  await expect(page.locator(".result").first()).toBeVisible();
});

test("health without an explicit model flag still separates a degraded model", async ({ page }) => {
  await scenario(page, { model: "down", healthShape: "status" });
  await page.goto("./");
  const menu = page.getByRole("button", {name: "Мәзір", exact: true});
  if (await menu.isVisible()) await menu.click();
  await expect(page.getByRole("button", { name: /Модель қолжетімсіз/ })).toBeVisible();
  if (await page.getByRole("dialog").isVisible()) await page.keyboard.press("Escape");
});
