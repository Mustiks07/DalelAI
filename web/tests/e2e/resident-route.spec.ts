// UI test (API double): the resident screen asks POST /api/v1/resident/answers and falls
// back to /answers only when an older server confirms that route does not exist.
import type { Page } from "@playwright/test";
import { MOCK, QUESTIONS, ask, expect, scenario, test } from "./fixtures";

function answerPosts(page: Page): string[] {
  const posts: string[] = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() === "POST" && /\/api\/v1\/(resident\/)?answers$/.test(path)) posts.push(path.replace(/^.*\/api\/v1/, ""));
  });
  return posts;
}

async function counts(page: Page): Promise<{ resident: number; answers: number }> {
  return (await page.request.get(`${MOCK}/__mock/counts`)).json();
}

test("one question, one request to the resident route", async ({ page }) => {
  const posts = answerPosts(page);
  await ask(page, QUESTIONS.holiday);
  await expect(page.locator("article.claim")).toHaveCount(2);
  expect(posts).toEqual(["/resident/answers"]);
  expect(await counts(page)).toEqual({ resident: 1, answers: 0 });
});

test("an older server without the route: the same question goes once to /answers, later ones directly", async ({ page }) => {
  await scenario(page, { residentRoute: false });
  const posts = answerPosts(page);
  await ask(page, QUESTIONS.holiday);
  await expect(page.locator("article.claim")).toHaveCount(2);
  await expect(page.locator("[data-error-kind]")).toHaveCount(0);
  expect(posts).toEqual(["/resident/answers", "/answers"]);
  // A refinement in the same tab does not ask the missing route again.
  await page.getByLabel("Нақтыланған мән-жай").fill(QUESTIONS.holiday.replace("Мереке күні", "Мереке күні түнгі ауысымда"));
  await page.getByRole("button", { name: "Жаңа нұсқаны тексеру" }).click();
  await expect(page.getByRole("button", { name: "2-нұсқа" })).toBeVisible();
  await expect(page.locator("article.claim")).toHaveCount(2);
  expect(posts).toEqual(["/resident/answers", "/answers", "/answers"]);
});

for (const [name, patch, kind] of [
  ["a generator timeout", { answerError: "timeout" }, "timeout"],
  ["an unavailable model", { model: "down" }, "model"],
  ["invalid generator output", { answerError: "invalid_model" }, "model"],
] as const) {
  test(`${name} is shown as a technical error and never re-sent to /answers`, async ({ page }) => {
    await scenario(page, patch);
    const posts = answerPosts(page);
    await ask(page, QUESTIONS.holiday);
    const error = page.locator("[data-error-kind]").first();
    await expect(error).toBeVisible();
    await expect(error).toHaveAttribute("data-error-kind", kind);
    await page.waitForTimeout(600);
    expect(posts).toEqual(["/resident/answers"]);
    expect(await counts(page)).toEqual({ resident: 1, answers: 0 });
  });
}

test("a personal record without the model: an immediate truthful refusal with no sources and no model call", async ({ page }) => {
  await scenario(page, { model: "down" });
  const posts = answerPosts(page);
  await ask(page, QUESTIONS.booking);
  await expect(page.getByText("Негіз жеткіліксіз").first()).toBeVisible();
  await expect(page.getByText("Бұл — құқықтық нәтиже")).toBeVisible();
  await expect(page.locator("[data-no-model-call]")).toHaveText("Модель шақырылған жоқ: бұл жауапты сервер дереккөзсіз бірден қайтарды.");
  await expect(page.locator("[data-error-kind]")).toHaveCount(0);
  await expect(page.locator(".case-chip-list, .citation-chip")).toHaveCount(0);
  await page.locator(".case-details summary", { hasText: "Техникалық мәліметтер" }).click();
  await expect(page.locator(".case-details dl")).toContainText("Модельге сұрау0");
  expect(posts).toEqual(["/resident/answers"]);
});

test("a personal record together with a legal question still gets the legal part", async ({ page }) => {
  const posts = answerPosts(page);
  await ask(page, `${QUESTIONS.booking} ${QUESTIONS.holiday}`);
  await expect(page.getByText("Расталды").first()).toBeVisible();
  await expect(page.locator("[data-no-model-call]")).toHaveCount(0);
  expect(posts).toEqual(["/resident/answers"]);
});
