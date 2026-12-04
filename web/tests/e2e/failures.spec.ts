import { ask, expect, QUESTIONS, scenario, test } from "./fixtures";

test("model unavailable: catalog and found passages still work, retry succeeds", async ({ page }) => {
  await scenario(page, { model: "down", answerDelayMs: 50 });
  await page.goto("./");
  await expect(page.getByText("Тіл моделі қолжетімсіз").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Жүйе күйі: Модель қолжетімсіз/ })).toBeVisible();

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

test("server unreachable is shown as such", async ({ page }) => {
  await scenario(page, { serverDown: true });
  await page.goto("./");
  await expect(page.getByText("Жергілікті Дәлел сервері жауап бермейді.")).toBeVisible();
  await page.goto("./#/catalog");
  await expect(page.locator('[data-error-kind="network"]')).toBeVisible();
  await scenario(page, { serverDown: false });
  await page.getByRole("button", { name: "Қайталау" }).click();
  await expect(page.locator(".result").first()).toBeVisible();
});

test("health without an explicit model flag still separates a degraded model", async ({ page }) => {
  await scenario(page, { model: "down", healthShape: "status" });
  await page.goto("./");
  await expect(page.getByRole("button", { name: /Модель қолжетімсіз/ })).toBeVisible();
});
