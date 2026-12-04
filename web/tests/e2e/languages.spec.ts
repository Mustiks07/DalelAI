import type { Page } from "@playwright/test";
import { ask, expect, noHorizontalOverflow, QUESTIONS, scenario, test } from "./fixtures";

// Interface language: Kazakh by default, Russian on demand. Runs against the explicit test
// double (tests/mock-api), like every other browser check here; no model is involved.

const RU = {
  heading: "Опишите свою ситуацию своими словами",
  field: "Ваша ситуация или вопрос",
  send: "Получить ответ",
  openBasis: "Открыть основание",
  quoteOk: "Цитата из вывода точно совпадает с этим диапазоном.",
  backToClaim: "Вернуться к выводу",
  kazakhOnly: "Вопрос пишите или диктуйте на казахском языке",
};

async function choose(page: Page, lang: "Қазақша" | "Русский") {
  const button = page.getByRole("group", { name: /Интерфейс тілі|Язык интерфейса/ }).getByRole("button", { name: lang });
  await expect(button).toBeVisible();
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
}

/**
 * Visible interface text in Russian must not contain Kazakh-only letters, except inside data
 * containers (lang="kk" or translate="no") and the brand name. Labels in attributes count too.
 */
async function kazakhOutsideData(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const kazakh = /[әғқңөұүһіӘҒҚҢӨҰҮҺІ]/u;
    const clean = (text: string) => text.replaceAll("Дәлел", "");
    // User input (textarea, input) is the resident's own text and stays as typed.
    const exempt = (el: Element | null) => !el || Boolean(el.closest('[lang="kk"], [translate="no"], textarea, input, script, style, noscript, template'));
    const found = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (exempt(el) || !el!.checkVisibility()) continue;
      const text = clean(node.textContent ?? "").trim();
      if (kazakh.test(text)) found.add(text);
    }
    for (const el of document.body.querySelectorAll("[aria-label], [title], [placeholder]")) {
      if (exempt(el)) continue;
      for (const name of ["aria-label", "title"]) {
        const text = clean(el.getAttribute(name) ?? "");
        if (kazakh.test(text)) found.add(`${name}: ${text}`);
      }
      // The question field's placeholder shows a Kazakh example on purpose and says so in Russian.
      const placeholder = el.getAttribute("placeholder") ?? "";
      if (kazakh.test(clean(placeholder)) && !placeholder.includes("по-казахски")) found.add(`placeholder: ${placeholder}`);
    }
    if (kazakh.test(clean(document.title))) found.add(`title: ${document.title}`);
    return [...found];
  });
}

test("opens in Kazakh, switches to Russian in place and remembers only the language", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("html")).toHaveAttribute("lang", "kk");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Жағдайыңызды өз сөзіңізбен айтыңыз");
  const draft = "Мереке күні жұмыс істедім, бірақ әлі";
  await page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз").fill(draft);

  await choose(page, "Русский");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(RU.heading);
  await expect(page.getByLabel(RU.field)).toHaveValue(draft);
  await expect(page.getByText(RU.kazakhOnly)).toBeVisible();
  await expect(page).toHaveTitle(/Задать вопрос/);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("dalel.language")))).toEqual(["dalel.language"]);
  expect(await page.evaluate(() => localStorage.getItem("dalel.language"))).toBe("ru");
  expect(await kazakhOutsideData(page)).toEqual([]);
  await noHorizontalOverflow(page);

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(RU.heading);

  // Keyboard: the other language is one Enter away.
  await page.getByRole("button", { name: "Қазақша" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("lang", "kk");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Жағдайыңызды өз сөзіңізбен айтыңыз");
});

test("with storage that cannot be written the choice still works for this tab", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = function () { throw new DOMException("blocked", "QuotaExceededError"); };
  });
  await page.goto("./");
  await choose(page, "Русский");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(RU.heading);
  await page.getByLabel(RU.field).fill(QUESTIONS.marriage);
  await page.getByRole("button", { name: RU.send }).click();
  await expect(page.getByText("Полный ответ").first()).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "kk"); // nothing was stored
});

test("switching on an opened source keeps the case, quote and range and asks nothing again", async ({ page }) => {
  let generations = 0;
  page.on("request", (r) => { if (/\/answers(\?|$)/.test(new URL(r.url()).pathname)) generations++; });
  await ask(page, QUESTIONS.holiday);
  const claims = page.locator("article.claim");
  await expect(claims).toHaveCount(2);
  const caseId = /#\/case\/([^/?]+)/.exec(page.url())?.[1];
  expect(caseId).toBeTruthy();
  const quote = (await claims.nth(1).locator("blockquote").innerText()).trim();
  await claims.nth(1).getByRole("link", { name: "Негізін ашу" }).click();
  const mark = page.locator("mark.hl");
  await expect(mark).toHaveText(quote);
  const sourceUrl = page.url();

  await choose(page, "Русский");
  expect(page.url()).toBe(sourceUrl);
  await expect(mark).toHaveText(quote);
  await expect(mark).toBeInViewport();
  await expect(page.getByText(RU.quoteOk)).toBeVisible();
  expect(await kazakhOutsideData(page)).toEqual([]);
  await page.getByRole("button", { name: RU.backToClaim }).click();
  expect(page.url()).toContain(`#/case/${caseId}`);
  await expect(page.locator("#claim-0-1")).toBeFocused();
  await expect(claims).toHaveCount(2);
  await expect(claims.nth(1).locator("blockquote")).toHaveText(quote);
  await expect(claims.nth(0).getByText("Подтверждено")).toBeVisible();
  expect(await kazakhOutsideData(page)).toEqual([]);
  await noHorizontalOverflow(page);

  await choose(page, "Қазақша");
  await expect(claims.nth(0).getByText("Расталды")).toBeVisible();
  expect(generations, "switching language sends no new generation request").toBe(1);
});

test("model failure, timeout and a refusal read in Russian with the original codes", async ({ page }) => {
  await page.goto("./");
  await choose(page, "Русский");
  await scenario(page, { model: "down", answerDelayMs: 50 });
  await page.getByLabel(RU.field).fill(QUESTIONS.marriage);
  await page.getByRole("button", { name: RU.send }).click();
  const down = page.locator('[data-error-kind="model"]');
  await expect(down).toContainText("Техническая ошибка · Языковая модель недоступна");
  await expect(down).toContainText("model_unavailable");
  expect(await kazakhOutsideData(page)).toEqual([]);

  await scenario(page, { model: "up", answerError: "timeout" });
  await page.getByRole("button", { name: /Повторить/ }).first().click();
  await expect(page.locator('[data-error-kind="timeout"]')).toContainText("Время ожидания истекло");

  await scenario(page, { answerError: null });
  await page.goto("./");
  await page.getByLabel(RU.field).fill(QUESTIONS.booking);
  await page.getByRole("button", { name: RU.send }).click();
  await expect(page.getByText("Оснований недостаточно").first()).toBeVisible();
  expect(await kazakhOutsideData(page)).toEqual([]);
});

test.describe("dictation", () => {
  // getUserMedia is replaced below, so no fake media device is needed.
  test("is explained as Kazakh-only and an unavailable microphone keeps the draft", async ({ page }) => {
    await page.route("**/api/v1/voice/status", (route) => route.fulfill({ json: { ready: true, model: "vosk-model-small-kz-0.42", language: "kk", max_seconds: 60, sample_rate_hz: 16000 } }));
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Denied", "NotAllowedError"));
    });
    await page.goto("./");
    await choose(page, "Русский");
    const field = page.getByLabel(RU.field);
    await field.fill(QUESTIONS.marriage);
    await page.getByRole("button", { name: "Надиктовать" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Доступ к микрофону не разрешён" })).toBeVisible();
    await expect(field).toHaveValue(QUESTIONS.marriage);
    expect(await kazakhOutsideData(page)).toEqual([]);
  });
});

test("question → report and letter: controls in Russian, documents stay Kazakh and say so", async ({ page }) => {
  await ask(page, QUESTIONS.holiday);
  await expect(page.locator("article.claim")).toHaveCount(2);
  await choose(page, "Русский");
  await page.getByRole("link", { name: "Открыть справку" }).click();
  await expect(page.getByRole("button", { name: "Печать или PDF (на казахском)" })).toBeVisible();
  await expect(page.locator(".report-sheet")).toHaveAttribute("lang", "kk");
  expect(await kazakhOutsideData(page)).toEqual([]);
  await noHorizontalOverflow(page);

  await page.goBack();
  await page.getByRole("link", { name: "Подготовить проект заявления" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Проект заявления");
  expect(await kazakhOutsideData(page)).toEqual([]);
  await noHorizontalOverflow(page);
});

test("evidence audit and version comparison read in Russian", async ({ page }) => {
  await ask(page, QUESTIONS.vacation);
  await expect(page.locator("article.claim")).toHaveCount(2);
  const caseId = /#\/case\/([^/?]+)/.exec(page.url())?.[1];
  await page.getByLabel("Нақтыланған мән-жай").fill(QUESTIONS.vacation.replace("кесте бойынша", "кестеден тыс"));
  await page.getByRole("button", { name: "Жаңа нұсқаны тексеру" }).click();
  await expect(page.getByRole("button", { name: "2-нұсқа" })).toHaveAttribute("aria-pressed", "true");
  await choose(page, "Русский");
  for (const sub of ["audit", "compare"]) {
    await page.goto(`./#/case/${caseId}/${sub}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await kazakhOutsideData(page), sub).toEqual([]);
    await noHorizontalOverflow(page);
  }
});

test("jury protocol in Russian keeps original codes in the saved JSON", async ({ page }) => {
  await page.goto("./#/lab/jury");
  await choose(page, "Русский");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Контрольный протокол жюри");
  await page.getByRole("button", { name: "Открыть сохранённый ответ C" }).click();
  await expect(page.getByText(/Совпадение SHA-256 файла ответа проверено|Размер и метаданные файла проверены/)).toBeVisible();
  expect(await kazakhOutsideData(page)).toEqual([]);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Сохранить протокол (JSON)" }).click();
  const file = await (await download).path();
  const report = JSON.parse(await import("node:fs/promises").then((fs) => fs.readFile(file!, "utf8")));
  expect(JSON.stringify(report)).toContain('"completed"'); // state codes are not translated
  await noHorizontalOverflow(page);
});

for (const route of ["#/", "#/catalog", "#/session", "#/lab", "#/lab/abc", "#/lab/four-trials", "#/lab/pairs", "#/lab/jury", "#/no-such-page"]) {
  test(`Russian screen ${route} shows no Kazakh interface text outside data`, async ({ page }) => {
    await page.goto("./" + route);
    await choose(page, "Русский");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    // Recorded runs load asynchronously; wait until their status lines are gone.
    await expect(page.getByRole("status").filter({ hasText: /Проверяются|Загружа/ })).toHaveCount(0);
    expect(await kazakhOutsideData(page)).toEqual([]);
    await noHorizontalOverflow(page);
  });
}


test("the pay calculation survives changing language and still shows the cited rule", async ({ page }) => {
  await ask(page, QUESTIONS.holiday);
  await page.getByRole("link", {name: "Өтініш жобасын әзірлеу"}).filter({visible: true}).first().click();
  await page.getByRole("button", {name: "Ақшалай төлем"}).click();
  await page.getByLabel("Жұмыс істеген сағат").fill("8");
  await page.getByLabel("Бір сағаттық мөлшерлеме, ₸").fill("2000");
  const calc = page.locator('[data-pay-state="ready"]');
  const quote = await calc.locator("blockquote").innerText();
  await choose(page, "Русский");
  await expect(calc.getByLabel("Отработанные часы")).toHaveValue("8");
  await expect(calc.locator("[data-pay-formula]")).toHaveText("8 ч × 2 000 ₸ × 1,5 = 24 000 ₸");
  await expect(calc.locator("blockquote")).toHaveText(quote);
  await calc.getByLabel("Отработанные часы").fill("-1");
  await expect(calc).toContainText("Количество часов не может быть отрицательным");
  await expect(calc.locator("[data-pay-total]")).toHaveCount(0);
});

test("changing the reader language preserves the incoming quote and its verified location", async ({ page }) => {
  await page.goto("./#/source/DEMO%3A5");
  await page.getByRole("button", {name: "Келтірілген дәйексөзді тексеру"}).click();
  const phrase = "үш жұмыс күнінен кешіктірілмей төленеді";
  await page.getByLabel("Келтірілген мәтін", {exact: true}).fill(phrase);
  await page.getByRole("button", {name: "Тексеру", exact: true}).click();
  const result = page.locator(".incoming-result");
  const link = await result.locator(".incoming-facts a").getAttribute("href");
  expect(link).toBeTruthy();
  await choose(page, "Русский");
  await expect(page.getByLabel("Присланный текст", {exact: true})).toHaveValue(phrase);
  await expect(result.getByRole("heading", {name: "Дословное совпадение"})).toBeVisible();
  await expect(result.getByRole("link", {name: "Открыть выделенный фрагмент в первоисточнике"})).toHaveAttribute("href", link!);
});
