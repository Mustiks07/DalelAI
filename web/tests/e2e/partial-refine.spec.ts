// Interface tests against the API test double (tests/mock-api): the answers are
// scripted, not legal output. They check the case screen's "Осы бөлікті нақтылау".
import fs from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { ask, expect, noHorizontalOverflow, QUESTIONS, test } from "./fixtures";

const QUESTION =
  "Мереке күні жұмыс істедім. Оның орнына басқа демалыс күнін таңдай аламын ба? Маған қосымша қанша төленеді?";
const PART = "Маған қосымша қанша төленеді?";
const FACT = "Мен ақшалай төлемді таңдадым. ";
const REFINED = QUESTION.replace(PART, FACT + PART);

const status = (claim: Locator) => claim.locator(".claim-head .badge");

async function markedText(page: Page): Promise<string> {
  await expect(page.locator("mark.hl").first()).toBeVisible();
  return page.locator("mark.hl").evaluateAll((els) => els.map((e) => e.textContent ?? "").join(""));
}

test("UI test (API double): clarify exactly one part, compare, reopen the first version and its quote, import the JSON", async ({
  page,
}, info) => {
  // Ordinary question input on the unchanged home page.
  await ask(page, QUESTION);
  await expect(page.getByText("Ішінара жауап").first()).toBeVisible();
  const claims = page.locator("article.claim");
  await expect(claims).toHaveCount(2);

  // Which part is answered with a quote and which needs a fact: in words, not only colour.
  await expect(status(claims.nth(0))).toHaveText("Расталды");
  await expect(claims.nth(0).locator("blockquote")).toHaveCount(1);
  await expect(status(claims.nth(1))).toHaveText("Дерек жетіспейді");
  await expect(claims.nth(1).locator("blockquote")).toHaveCount(0);
  await expect(claims.nth(0).getByRole("button", { name: "Осы бөлікті нақтылау" })).toHaveCount(0);
  const action = claims.nth(1).getByRole("button", { name: "Осы бөлікті нақтылау" });
  await expect(action).toBeVisible();
  const firstQuote = (await claims.nth(0).locator("blockquote").innerText()).trim();
  await noHorizontalOverflow(page);

  // Keyboard only: from the claim, Tab to the action and press Enter.
  await claims.nth(1).focus();
  for (let i = 0; i < 12 && !(await action.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(action).toBeFocused();
  await page.keyboard.press("Enter");

  // The existing form is prepared: whole question kept, caret before the chosen part.
  const area = page.getByLabel("Нақтыланған мән-жай");
  await expect(area).toBeFocused();
  await expect(area).toHaveValue(QUESTION);
  const caret = QUESTION.indexOf(PART);
  expect(await area.evaluate((el) => [(el as HTMLTextAreaElement).selectionStart, (el as HTMLTextAreaElement).selectionEnd])).toEqual([
    caret,
    caret,
  ]);
  const focus = page.locator(".part-focus");
  await expect(focus).toContainText("Нақтыланатын бөлік");
  await expect(focus).toContainText(PART);
  await expect(focus).toContainText("Курсор мәтіндегі осы бөліктің алдына қойылды");
  const parts = focus.locator(".part-map li");
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0)).toContainText("Расталды");
  await expect(parts.nth(0)).toContainText("Дәйексөзбен жауап берілген (1)");
  await expect(parts.nth(1)).toContainText("Дерек жетіспейді");
  await expect(parts.nth(1)).toContainText("Осы бөлік нақтыланады");
  await expect(claims.nth(1).getByText("Нақтылауға таңдалды")).toBeVisible();
  await noHorizontalOverflow(page);

  // Typing at the caret adds the fact to that part only; Ctrl+Enter submits.
  await page.keyboard.type(FACT);
  await expect(area).toHaveValue(REFINED);
  await expect(page.locator(".panel ins.diff-add")).toContainText("ақшалай");
  await page.keyboard.press("Control+Enter");

  // A new version names the clarified part, with the status before and after in words.
  await expect(page.getByRole("button", { name: "2-нұсқа" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Толық жауап").first()).toBeVisible();
  const banner = page.locator(".refined-part");
  await expect(banner).toContainText("2-бөлік");
  await expect(banner).toContainText(PART);
  await expect(banner.locator(".badge").nth(0)).toHaveText("Дерек жетіспейді");
  await expect(banner.locator(".badge").nth(1)).toHaveText("Расталды");
  await expect(status(claims.nth(1))).toHaveText("Расталды");
  await expect(claims.nth(1).getByText("Осы нұсқада нақтыланған бөлік")).toBeVisible();
  await expect(claims.nth(0).locator("blockquote")).toHaveText(firstQuote);
  // The stored question of version 2 is the first question plus the fact, nothing else.
  const questions = await page.evaluate(() =>
    (JSON.parse(sessionStorage.getItem("dalel.session.v1") ?? "{}").cases?.[0]?.versions ?? []).map(
      (v: { question: string }) => v.question,
    ),
  );
  expect(questions).toEqual([QUESTION, REFINED]);
  const situation = page.locator(".situation").first();
  await expect(situation.locator("ins")).toContainText("ақшалай");
  await expect(situation.locator("del")).toHaveCount(0); // nothing else was changed
  await noHorizontalOverflow(page);

  // Comparison with the first version still works.
  await page.getByRole("link", { name: "Нұсқаларды салыстыру" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Өзгерген бөлік" })).toContainText("Өзгерген бөлік: 1 · сақталған: 1");
  await noHorizontalOverflow(page);
  await page.goBack();

  // Back to the original question, and to the earlier quote in the reader.
  await page.locator(".refined-part").getByRole("link", { name: "Бастапқы сұраққа оралу" }).click();
  await expect(page.getByRole("button", { name: "Бастапқы мән-жай" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".situation").first()).toHaveText(QUESTION); // the first version shows no diff
  await expect(status(claims.nth(1))).toHaveText("Дерек жетіспейді");
  await claims.nth(0).getByRole("link", { name: "Негізін ашу" }).click();
  expect(await markedText(page)).toBe(firstQuote);
  await page.getByRole("button", { name: "Тұжырымға оралу" }).click();
  await expect(page.locator("#claim-0-0")).toBeFocused();

  // Save version 2 as JSON, clear the session and reopen it: read-only, same parts.
  await page.getByRole("button", { name: "2-нұсқа" }).click();
  await page.getByRole("link", { name: /Анықтаманы қарау/ }).filter({ visible: true }).first().click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Файлға сақтау (JSON)" }).click();
  const path = info.outputPath("refined-report.json");
  await (await download).saveAs(path);
  const saved = JSON.parse(fs.readFileSync(path, "utf8"));
  expect(saved.case.versions).toHaveLength(2);
  expect(saved.case.versions[1].refined).toEqual({ claim: 1, part: PART, section: 2, status: "missing" });

  await page.goto("./#/session");
  await page.getByRole("button", { name: "Сессияны тазалау" }).click();
  await page.getByRole("button", { name: "Иә, тазалау" }).click();
  await expect(page.getByText("Сессия тазаланды")).toBeVisible();
  const posted: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posted.push(r.url());
  });
  await page.getByTestId("report-file").setInputFiles(path);
  await expect(page.getByText("Сақталған анықтама", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "2-нұсқа" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".refined-part")).toContainText(PART);
  await expect(page.getByRole("button", { name: "Осы бөлікті нақтылау" })).toHaveCount(0);
  await expect(page.getByLabel("Нақтыланған мән-жай")).toHaveCount(0);
  await page.locator(".refined-part").getByRole("link", { name: "Бастапқы сұраққа оралу" }).click();
  await expect(page.getByRole("button", { name: "Бастапқы мән-жай" })).toHaveAttribute("aria-pressed", "true");
  await expect(status(claims.nth(1))).toHaveText("Дерек жетіспейді");
  await expect(page.getByRole("button", { name: "Осы бөлікті нақтылау" })).toHaveCount(0);
  await claims.nth(0).getByRole("link", { name: "Негізін ашу" }).click();
  expect(await markedText(page)).toBe(firstQuote);
  expect(posted).toEqual([]);
  await noHorizontalOverflow(page);
});

test("UI test (API double): the part action appears only where a part needs a fact", async ({ page }) => {
  // Every part supported: nothing to clarify part by part.
  await ask(page, QUESTIONS.holiday);
  await expect(page.getByText("Толық жауап").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Осы бөлікті нақтылау" })).toHaveCount(0);

  // A conditional part can be clarified; cancelling restores the question and returns to the part.
  await ask(page, QUESTIONS.vacation);
  const claims = page.locator("article.claim");
  await expect(status(claims.nth(1))).toHaveText("Шартқа байланысты");
  await expect(claims.nth(0).getByRole("button", { name: "Осы бөлікті нақтылау" })).toHaveCount(0);
  await claims.nth(1).getByRole("button", { name: "Осы бөлікті нақтылау" }).click();
  const area = page.getByLabel("Нақтыланған мән-жай");
  await expect(area).toBeFocused();
  await area.pressSequentially("Кестеден тыс берілді. ");
  await page.getByRole("button", { name: "Нақтылаудан бас тарту" }).click();
  await expect(area).toHaveValue(QUESTIONS.vacation);
  await expect(page.locator(".part-focus")).toHaveCount(0);
  await expect(claims.nth(1)).toBeFocused();
  await expect(claims.nth(1).getByText("Нақтылауға таңдалды")).toHaveCount(0);
});

test("an edit outside the selected part remains a whole-question change", async ({page}) => {
  await ask(page, QUESTION);
  await page.getByRole("button", {name:"Осы бөлікті нақтылау"}).click();
  const area=page.getByLabel("Нақтыланған мән-жай");
  const edited=QUESTION.replace("Мереке күні","Дүйсенбі күні");
  await area.fill(edited);
  await expect(page.getByRole("button", {name:"Жаңа нұсқаны тексеру"})).toBeDisabled();
  await area.press("Control+Enter");
  await expect(page.getByRole("button",{name:"2-нұсқа"})).toHaveCount(0);
  await page.getByRole("button", {name:"Толық сұрақты нақтылау"}).click();
  await expect(area).toHaveValue(edited);
  await page.getByRole("button",{name:"Жаңа нұсқаны тексеру"}).click();
  await expect(page.getByRole("button",{name:"2-нұсқа"})).toHaveAttribute("aria-pressed","true");
  await expect(page.locator(".refined-part")).toHaveCount(0);
});

test("a revised answer omitting the selected section cannot borrow the next claim's status", async ({page}) => {
  // The resident screen asks the resident route.
  await page.route("**/api/v1/resident/answers",async route => {
    if (route.request().postDataJSON().question !== REFINED) return route.continue();
    const response=await route.fetch();
    const answer=await response.json();
    answer.claims[1]={...answer.claims[0], section:3, part:"Мүлде басқа сұрақ"};
    await route.fulfill({response,json:answer});
  });
  await ask(page,QUESTION);
  await page.getByRole("button",{name:"Осы бөлікті нақтылау"}).click();
  const area=page.getByLabel("Нақтыланған мән-жай");
  await area.fill(REFINED);
  await page.getByRole("button",{name:"Жаңа нұсқаны тексеру"}).click();
  const banner=page.locator(".refined-part");
  await expect(banner).toContainText("Жауапта бұл бөлік бөлек көрсетілмеген");
  await expect(banner.getByRole("button",{name:"Осы бөліктің тұжырымына өту"})).toHaveCount(0);
  await expect(page.getByText("Осы нұсқада нақтыланған бөлік")).toHaveCount(0);
  await expect(page.locator("article.claim").first().getByText("Расталды")).toBeVisible();
});
