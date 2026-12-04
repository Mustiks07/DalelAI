// Browser checks against the REAL dalel.server (playwright.real.config.ts).
// Nothing here is mocked: the UI is the built web/dist served by the server,
// articles and passages come from the real index. Generation depends on the
// model behind the server; the specs branch on /api/v1/health.
import { test as base, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Answer, TrialResult } from "../../src/api/types";
import type { SavedReport } from "../../src/state/session";

const HOLIDAY =
  "Мереке күні жұмыс істедім. Оның орнына басқа демалыс күнін таңдай аламын ба? Ақшалай төлемді таңдасам, ең төменгі мөлшері қанша?";
// The longest article of the competition snapshot (124k+ characters).
const LONG_ARTICLE = "K1700000125:278";

const cpSlice = (text: string, start: number, end: number) => [...text].slice(start, end).join("");

interface Health {
  status: string;
  index_ready: boolean;
  model_ready?: boolean;
}

const test = base.extend<{ guard: void }>({
  guard: [
    async ({ page }, use, info) => {
      const foreign: string[] = [];
      const errors: string[] = [];
      const failedRequests: string[] = [];
      page.on("requestfailed", (req) => {
        failedRequests.push(`${req.method()} ${new URL(req.url()).pathname} ${req.failure()?.errorText}`);
      });
      page.on("request", (req) => {
        const url = new URL(req.url());
        if (!["127.0.0.1", "localhost"].includes(url.hostname) && !["data:", "blob:"].includes(url.protocol)) foreign.push(req.url());
      });
      page.on("pageerror", (e) => errors.push(e.message));
      await use();
      if (info.status !== info.expectedStatus && failedRequests.length) {
        await info.attach("failed HTTP requests", { body: failedRequests.join("\n"), contentType: "text/plain" });
      }
      expect(foreign, "no network resources outside the local origin").toEqual([]);
      expect(errors, "no uncaught page errors").toEqual([]);
    },
    { auto: true },
  ],
});

async function health(page: Page): Promise<Health> {
  const r = await page.request.get("api/v1/health");
  expect(r.ok()).toBeTruthy();
  return (await r.json()) as Health;
}

async function article(page: Page, docId: string): Promise<{ text: string; title: string }> {
  const r = await page.request.get(`api/v1/articles/${encodeURIComponent(docId)}`);
  expect(r.ok()).toBeTruthy();
  return r.json();
}

/** A range that crosses numbered points is shown as one mark per display block. */
async function markedText(page: Page): Promise<string> {
  await expect(page.locator("mark.hl").first()).toBeVisible();
  return page.locator("mark.hl").evaluateAll((els) => els.map((e) => e.textContent ?? "").join(""));
}

async function noHorizontalOverflow(page: Page) {
  // clientWidth, not innerWidth: mobile emulation widens innerWidth to fit overflowing content.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "page must not scroll sideways").toBeLessThanOrEqual(0);
}

test("health chip reflects the real server state", async ({ page }) => {
  const h = await health(page);
  expect(h.index_ready).toBe(true);
  await page.goto("./");
  const menu = page.getByRole("button", {name: "Мәзір", exact: true});
  if (await menu.isVisible()) await menu.click();
  const chip = page.getByRole("button", { name: /Жүйе күйі/ });
  await expect(chip).toBeVisible();
  if (h.model_ready === false) await expect(chip).toContainText("Модель қолжетімсіз");
  else await expect(chip).not.toContainText("қолжетімсіз");
});

test("catalog pages through real acts and opens a full article", async ({ page }) => {
  await page.goto("./#/catalog");
  const list = page.getByRole("region", { name: "Каталог нәтижелері" });
  await expect(list.locator(".result")).toHaveCount(20);
  await page.getByRole("button", { name: /Тағы 20 бап көрсету/ }).click();
  await expect(list.locator(".result")).toHaveCount(40);
  const link = list.getByRole("row").nth(1).getByRole("link");
  const title = (await link.innerText()).trim();
  await link.click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
  await expect(page.locator(".law-text")).toBeVisible();
  await noHorizontalOverflow(page);
  await page.goBack();
  await expect(list.locator(".result").first()).toBeVisible();
});

test("catalogue filters count the full matching corpus before pagination", async ({ page }) => {
  const snapshots = await Promise.all(["all", "active", "repealed"].map(async status => {
    const response = await page.request.get("api/v1/catalog", {params:{status, offset:0, limit:1}});
    expect(response.ok()).toBeTruthy();
    return response.json() as Promise<{total:number; acts:number}>;
  }));
  const [all,active,historical] = snapshots as [{total:number; acts:number},{total:number; acts:number},{total:number; acts:number}];
  expect(all.total).toBe(active.total + historical.total);
  expect(historical.total).toBeGreaterThan(40);
  await page.goto("./#/catalog");
  await page.getByRole("button", {name:"Күшін жойған немесе алынған"}).click();
  await expect(page).toHaveURL(/status=repealed/);
  const result=page.getByRole("region", {name:"Каталог нәтижелері"});
  const count=result.getByRole("status");
  await expect(count).toHaveText(new RegExp(String(historical.acts) + " акт"));
  expect((await count.innerText()).replace(/[^0-9]/g,"")).toBe(String(historical.acts)+String(historical.total));
  await expect(result.getByRole("row")).toHaveCount(21);
  await page.getByRole("button", {name:/Тағы 20 бап көрсету/}).click();
  await expect(result.getByRole("row")).toHaveCount(41);
  await expect(result.locator("tbody .sec-pill:not(.muted-pill)")).toHaveCount(0);
});

test("text search over the real index highlights the exact passage in the unchanged article", async ({ page }) => {
  const r = await page.request.post("api/v1/search", { data: { question: HOLIDAY, mode: "C", limit: 20 } });
  expect(r.ok()).toBeTruthy();
  const { items } = (await r.json()) as { items: { doc_id: string; start: number; end: number; text: string }[] };
  expect(items.length).toBeGreaterThan(0);

  await page.goto(`./#/catalog?tab=text&q=${encodeURIComponent(HOLIDAY)}`);
  const results = page.getByRole("region", { name: "Іздеу нәтижелері" }).getByRole("listitem");
  await expect(results.first()).toBeVisible();
  await expect(results).toHaveCount(items.length);
  await results.first().getByRole("link").click();

  const first = items[0]!;
  const full = await article(page, first.doc_id);
  const expected = cpSlice(full.text, first.start, first.end);
  expect(expected).toBe(first.text); // the server's passage is the code point slice
  expect(await markedText(page)).toBe(expected);
  await expect(page.locator("mark.hl").first()).toBeInViewport();
  await expect(page.locator("mark.hl").first()).toBeFocused();
  await noHorizontalOverflow(page);
});

test("long real article: a range near its end is highlighted and scrolled into view", async ({ page }) => {
  const full = await article(page, LONG_ARTICLE);
  const chars = [...full.text];
  expect(chars.length).toBeGreaterThan(100_000);
  // A sentence-sized range close to the end, starting at a word boundary.
  let start = chars.length - 400;
  while (start < chars.length && chars[start] !== " ") start++;
  start++;
  const end = Math.min(chars.length, start + 160);
  await page.goto(`./#/source/${encodeURIComponent(LONG_ARTICLE)}?s=${start}&e=${end}&from=catalog`);
  expect(await markedText(page)).toBe(cpSlice(full.text, start, end));
  await expect(page.locator("mark.hl").first()).toBeInViewport();
  await expect(page.locator("mark.hl").first()).toBeFocused();
  await noHorizontalOverflow(page);
});

test("resident question on the real API: exact quotes, or a technical error with search still working", async ({ page }) => {
  const h = await health(page);
  await page.goto("./");
  await page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз").fill(HOLIDAY);
  const [response] = await Promise.all([
    // The resident route when the server has it; on a server without it the client receives
    // route_not_found (404) there and asks /answers once.
    page.waitForResponse((r) => /\/api\/v1\/(resident\/)?answers$/.test(r.url())
      && !(r.url().endsWith("/resident/answers") && r.status() === 404), { timeout: 600_000 }),
    page.getByRole("button", { name: "Жауап алу" }).click(),
  ]);
  const found = page.getByRole("list", { name: "Табылған үзінділер тізімі" }).locator("li");
  // The found list is open while waiting and folds into its summary once an answer arrives.
  await expect(page.locator("summary", { hasText: /Табылған үзінділер \(\d+\)/ })).toBeVisible();

  if (h.model_ready === false) {
    await expect(found.first()).toBeVisible();
    const err = page.locator('[data-error-kind="model"]');
    await expect(err).toContainText("Техникалық қате");
    await expect(err).toContainText("model_unavailable");
    await expect(page.getByText("Негіз жеткіліксіз")).toHaveCount(0);
    // Found passages open in the reader while the model is down.
    await found.first().locator(".result-title a").click();
    await expect(page.locator("mark.hl").first()).toBeVisible();
    await page.goBack();
    await expect(found.first()).toBeVisible();
    return;
  }

  const claims = page.locator("article.claim");
  expect(response.ok()).toBe(true);
  const answer: Answer = await response.json();
  await expect(claims.first()).toBeVisible({ timeout: 600_000 });
  await expect(claims).toHaveCount(answer.claims.length);
  // Every shown quote was checked against the article text by the UI.
  await expect(page.getByText(/дәйексөз бастапқы мәтіннің көрсетілген аралығымен сәйкес келмейді/)).toHaveCount(0);
  const withEvidence = claims.filter({ has: page.getByRole("link", { name: "Негізін ашу" }) });
  const citedClaims = answer.claims.filter((claim) => claim.evidence.length > 0);
  await expect(withEvidence).toHaveCount(citedClaims.length);
  if (citedClaims.length > 0) {
    const claim = withEvidence.first();
    const quote = (await claim.locator("blockquote").first().innerText()).trim();
    const claimId = await claim.getAttribute("id");
    await claim.getByRole("link", { name: "Негізін ашу" }).first().click();
    expect((await markedText(page)).replace(/\s+/g, " ").trim()).toBe(quote.replace(/\s+/g, " "));
    await expect(page.locator("mark.hl").first()).toBeInViewport();
    await page.getByRole("button", { name: "Тұжырымға оралу" }).click();
    if (claimId) await expect(page.locator(`#${claimId}`)).toBeFocused();
  }
  await noHorizontalOverflow(page);
});

test("C trial on the real API: fixed found list, sent context, exclusion of a used source", async ({ page }) => {
  const h = await health(page);
  await page.goto("./#/lab");
  await page.getByLabel("Сұрақ мәтіні (кез келген)").fill(HOLIDAY);
  await page.getByRole("button", { name: "Іздеуді салыстыру (B/C)" }).click();
  await expect(page.locator("table").nth(1).locator("tbody tr").first()).toBeVisible();
  const [firstResponse] = await Promise.all([
    page.waitForResponse("**/api/v1/trials", { timeout: 600_000 }),
    page.getByRole("button", { name: "C сынағын бастау" }).click(),
  ]);

  if (h.model_ready === false) {
    await expect(page.locator('[data-error-kind="model"]')).toContainText("model_unavailable");
    return;
  }

  await expect(page.getByRole("heading", { name: /Табылғандар \(бекітілген, \d+\)/ })).toBeVisible({ timeout: 600_000 });
  const items = page.locator("fieldset li");
  const notGiven = items.filter({ hasText: "Модельге берілмеді" });
  for (const li of await notGiven.all()) await expect(li.getByRole("checkbox")).toBeDisabled();
  await expect(page.getByText(/Модельге берілген нақты мәтін: \d+ үзінді/).first()).toBeVisible();

  // Exclude the context of the first article the answer used.
  expect(firstResponse.ok()).toBe(true);
  const first: TrialResult = await firstResponse.json();
  if (first.generation?.digest?.startsWith("test-double-")) expect(first.answer.citations.length).toBeGreaterThan(0);
  const docId = first.answer.citations[0];
  if (!docId) return; // A real model may abstain. Missing UI controls cannot satisfy this check.
  await page.getByRole("button", { name: docId, exact: true }).click();
  const [secondResponse] = await Promise.all([
    page.waitForResponse(`**/api/v1/trials/${first.trial_id}/ablate`, { timeout: 600_000 }),
    page.getByRole("button", { name: /Белгіленгендерсіз қайта жауап алу/ }).click(),
  ]);
  expect(secondResponse.ok()).toBe(true);
  const second: TrialResult = await secondResponse.json();
  expect(second.trial_id).toBe(first.trial_id);
  expect(second.found).toEqual(first.found);
  const excluded = first.found.filter((hit) => hit.doc_id === docId && first.answer.retrieved.includes(hit.chunk_id));
  expect(excluded.length).toBeGreaterThan(0);
  for (const hit of excluded) {
    expect(second.answer.retrieved).not.toContain(hit.chunk_id);
    expect(second.answer.claims.flatMap((c) => c.evidence.map((e) => e.chunk_id))).not.toContain(hit.chunk_id);
  }
  const result = page.locator("article", { has: page.getByRole("heading", { name: "Алынғаннан кейінгі жауап" }) }).first();
  const checks = result.getByRole("list", { name: "Тексерістер" });
  await expect(checks).toBeVisible({ timeout: 600_000 });
  await expect(checks.getByText("Иә")).toHaveCount(3);
  await noHorizontalOverflow(page);
});

test("the shipped case and an edited copy are audited against the real corpus", async ({ page }, info) => {
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST") posts.push(r.url()); });
  const response = await page.request.get("./examples/holiday-case.json");
  expect(response.ok()).toBe(true);
  const saved: SavedReport = await response.json();
  await page.goto("./#/lab");
  await page.getByRole("button", { name: "Сақталған жауапты іс ретінде ашу" }).click();

  for (const changed of [false, true]) {
    if (changed) {
      saved.case.versions[0]!.answer.data!.claims[0]!.evidence[0]!.quote += " (QA өзгерісі)";
      await page.goto("./#/session");
      await page.getByTestId("report-file").setInputFiles({
        name: "edited-holiday.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(saved)),
      });
    }
    await page.getByRole("link", { name: "Дәйексөздерді тексеру" }).filter({ visible: true }).first().click();
    await expect(page.getByRole("status").filter({ hasText: changed ? "1 / 2" : "2 / 2" })).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Тексеру нәтижесін сақтау (JSON)" }).click();
    const path = info.outputPath(changed ? "edited-evidence.json" : "archived-evidence.json");
    await (await download).saveAs(path);
    const report = JSON.parse(await readFile(path, "utf8"));
    expect(report.snapshot_check).toBe("match");
    expect(report.claims).toHaveLength(2);
    const checks = changed ? ["mismatch", "match"] : ["match", "match"];
    for (const [i, check] of checks.entries()) {
      const original = saved.case.versions[0]!.answer.data!.claims[i]!.evidence[0]!;
      expect(report.claims[i].evidence).toEqual([expect.objectContaining({
        doc_id: original.doc_id, chunk_id: original.chunk_id, start: original.start, end: original.end,
        quote: original.quote, original_text: check, saved_passage: check,
        archived_metadata: "match", listed_in_answer: true,
      })]);
    }
    await noHorizontalOverflow(page);
  }
  expect(posts).toEqual([]);
});
