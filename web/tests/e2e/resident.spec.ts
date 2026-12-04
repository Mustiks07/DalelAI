import { ask, expect, noHorizontalOverflow, QUESTIONS, test } from "./fixtures";

test("Kazakh letters render with the bundled fonts", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Жағдайыңызды өз сөзіңізбен айтыңыз");
  await page.evaluate(() => document.fonts.ready);
  const ok = await page.evaluate(async () => {
    const letters = "ӘәҒғҚқҢңӨөҰұҮүҺһІі";
    await Promise.all([document.fonts.load(`16px "Golos Text"`, letters), document.fonts.load(`18px "Literata"`, letters)]);
    return document.fonts.check(`16px "Golos Text"`, letters) && document.fonts.check(`18px "Literata"`, letters);
  });
  expect(ok).toBe(true);
  await noHorizontalOverflow(page);
});

test("two-part question: wait, claims, exact quote in the reader and back to the claim", async ({ page }) => {
  await ask(page, QUESTIONS.holiday);
  await expect(page.getByRole("status").filter({ hasText: "Жауап дайындалуда" })).toBeVisible();
  await expect(page.getByText("Толық жауап").first()).toBeVisible();
  const claims = page.locator("article.claim");
  await expect(claims).toHaveCount(2);
  await expect(claims.nth(0).getByText("Расталды")).toBeVisible();
  await expect(claims.nth(1)).toContainText("бір жарым");
  await expect(page.getByText("Дәйексөз бастапқы мәтінмен дәл сәйкес")).toHaveCount(2);

  const quote = (await claims.nth(1).locator("blockquote").innerText()).trim();
  await claims.nth(1).getByRole("link", { name: "Негізін ашу" }).click();
  const mark = page.locator("mark.hl");
  await expect(mark).toHaveText(quote);
  await expect(mark).toBeInViewport();
  await expect(mark).toBeFocused();
  await expect(page.getByText("Тұжырымдағы дәйексөз осы аралықпен дәл сәйкес келеді.")).toBeVisible();
  await noHorizontalOverflow(page);

  await page.getByRole("button", { name: "Тұжырымға оралу" }).click();
  await expect(page.locator("#claim-0-1")).toBeFocused();
  await expect(page.locator("#claim-0-1")).toBeInViewport();
});

test("highlight uses code points when astral characters precede the quote", async ({ page }) => {
  await ask(page, QUESTIONS.astral);
  await page.getByRole("link", { name: "Негізін ашу" }).first().click();
  await expect(page.locator("mark.hl")).toHaveText("Осы тармақтағы дәйексөз дәл белгіленуі тиіс.");
});

test("long article: the highlight deep inside 100k+ characters is scrolled into view", async ({ page }) => {
  await ask(page, QUESTIONS.long);
  await page.getByRole("link", { name: "Негізін ашу" }).first().click();
  const mark = page.locator("mark.hl");
  await expect(mark).toContainText("601. Ұзын баптағы іздеген сөйлем");
  await expect(mark).toBeInViewport();
  const len = await page.locator(".law-text").evaluate((el) => (el.textContent ?? "").length);
  expect(len).toBeGreaterThan(100_000);
  // The unmodified text: the display split must not add or drop a character.
  await page.getByRole("button", { name: "Бір жолмен, корпустағыдай" }).click();
  const raw = await page.locator(".law-text").evaluate((el) => (el.textContent ?? "").length);
  expect(raw).toBe(len);
  await noHorizontalOverflow(page);
});

test("refined circumstance: new version, changed part marked, versions compared", async ({ page }) => {
  await ask(page, QUESTIONS.vacation);
  await expect(page.getByText("Шартқа байланысты").first()).toBeVisible();
  const refine = page.getByLabel("Нақтыланған мән-жай");
  await refine.fill(QUESTIONS.vacation.replace("кесте бойынша", "кестеден тыс"));
  await expect(page.locator(".panel ins.diff-add")).toContainText("кестеден тыс");
  await page.getByRole("button", { name: "Жаңа нұсқаны тексеру" }).click();
  await expect(page.getByRole("button", { name: "2-нұсқа" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("article.claim")).toHaveCount(2);
  await expect(page.locator("article.claim").nth(1)).toContainText("берілген күннен бастап");
  await page.getByRole("link", { name: "Нұсқаларды салыстыру" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Нұсқаларды салыстыру");
  await expect(page.getByRole("status").filter({ hasText: "Өзгерген бөлік" })).toContainText("Өзгерген бөлік: 1 · сақталған: 1");
  await expect(page.locator("del.diff-del").first()).toContainText("кесте бойынша");
  await noHorizontalOverflow(page);
  // The earlier version is still in the session.
  await page.getByRole("link", { name: "Жауапқа оралу" }).click();
  await page.getByRole("button", { name: "Бастапқы мән-жай" }).click();
  await expect(page.locator("article.claim").nth(1)).toContainText("басталғанға дейін");
});

test("no legal basis is a legal outcome, not a technical error", async ({ page }) => {
  await ask(page, QUESTIONS.booking);
  await expect(page.getByText("Негіз жеткіліксіз").first()).toBeVisible();
  await expect(page.getByText("Бұл — құқықтық нәтиже")).toBeVisible();
  await expect(page.locator("[data-error-kind]")).toHaveCount(0);
  await expect(page.getByText("Дерек жетіспейді").first()).toBeVisible();
});

test("long Kazakh question keeps the layout intact", async ({ page }) => {
  const word = "мемлекеттіктіркеуденөткізілмегенқұжаттардыңкүшін";
  const long = `${QUESTIONS.holiday} ${Array.from({ length: 20 }, (_, i) => `${i + 1}) ${word} және ұзақ сипаттама.`).join(" ")}`;
  await ask(page, long);
  await expect(page.locator("article.claim").first()).toBeVisible();
  await noHorizontalOverflow(page);
  await expect(page.locator(".situation").first()).toContainText(word);
});

test("oversized questions stay editable and count Unicode code points before sending", async ({ page }) => {
  await page.goto("./");
  const input = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  const long = "қ".repeat(1799) + "😀қ";
  await input.fill(long);
  await expect(page.getByRole("button", { name: "Жауап алу" })).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("1801");
  await expect(input).toHaveValue(long);
});
