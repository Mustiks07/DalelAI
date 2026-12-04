// "Келтірілген дәйексөзді тексеру" against the REAL dalel.server and its index of the
// pinned competition corpus (playwright.real.config.ts). No model is needed: the check
// runs in the browser on the article text the reader already loaded.
import { test as base, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const ARTICLE = "K1500000414:109";
// The longest article of the competition snapshot (124k+ characters).
const LONG_ARTICLE = "K1700000125:278";

const test = base.extend<{ guard: { posts: string[]; urls: string[] } }>({
  guard: [
    async ({ page }, use) => {
      const posts: string[] = [];
      const urls: string[] = [];
      const errors: string[] = [];
      page.on("request", (r) => {
        urls.push(r.url());
        if (r.method() !== "GET") posts.push(`${r.method()} ${r.url()}`);
        const url = new URL(r.url());
        expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
      });
      page.on("pageerror", (e) => errors.push(e.message));
      await use({ posts, urls });
      expect(errors, "no uncaught page errors").toEqual([]);
    },
    { auto: true },
  ],
});

async function evidenceQuote(): Promise<{ quote: string; start: number; end: number }> {
  const saved = JSON.parse(await readFile(new URL("../../public/examples/holiday-case.json", import.meta.url), "utf8"));
  const ev = saved.case.versions[0].answer.data.claims
    .flatMap((c: { evidence: { doc_id: string }[] }) => c.evidence)
    .find((e: { doc_id: string }) => e.doc_id === ARTICLE);
  return ev;
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "page must not scroll sideways").toBeLessThanOrEqual(0);
}

async function marked(page: Page): Promise<string> {
  await expect(page.locator("mark.hl").first()).toBeVisible();
  return page.locator("mark.hl").evaluateAll((els) => els.map((e) => e.textContent ?? "").join(""));
}

async function check(page: Page, text: string, verdict: string): Promise<void> {
  const area = page.getByLabel("Келтірілген мәтін");
  await area.fill(text);
  await area.press("Control+Enter");
  await expect(page.locator(".incoming-result h3")).toHaveText(verdict);
}

test("real index: the evidence quote of K1500000414:109, the same with «екі» for «бір жарым», and with other spacing", async ({
  page,
  guard,
}) => {
  const ev = await evidenceQuote();
  const article = await (await page.request.get(`api/v1/articles/${encodeURIComponent(ARTICLE)}`)).json();
  expect([...article.text].slice(ev.start, ev.end).join("")).toBe(ev.quote);

  // The resident opens the named article from the catalog.
  await page.goto("./#/catalog");
  const search = page.getByLabel("Акт атауы, бап нөмірі немесе тақырыбы");
  await search.fill("Мереке және демалыс күндеріндегі жұмысқа ақы төлеу");
  await search.press("Enter");
  await page.getByRole("link", { name: "109-бап. Мереке және демалыс күндеріндегі жұмысқа ақы төлеу" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("109-бап. Мереке және демалыс күндеріндегі жұмысқа ақы төлеу");
  const historyBefore = await page.evaluate(() => history.length);
  await page.getByRole("button", { name: "Келтірілген дәйексөзді тексеру" }).click();

  // Original: verbatim at the evidence range; the link highlights exactly the pasted text.
  await check(page, ev.quote, "Сөзбе-сөз сәйкес");
  const facts = page.locator(".incoming-facts");
  await expect(facts).toContainText(`${ev.start}–${ev.end} (Unicode таңбалары`);
  await expect(facts).toContainText("Қолданыстағы акт");
  await expect(facts).toContainText("436fbad");
  await page.getByRole("link", { name: "Түпнұсқадан осы аралықты ашу" }).click();
  await expect(page).toHaveURL(new RegExp(`s=${ev.start}&e=${ev.end}&check=1`));
  expect([...(await marked(page))]).toEqual([...ev.quote]);
  await noHorizontalOverflow(page);

  // Substitution: both expressions in view, never "verbatim".
  await check(page, ev.quote.replace("бір жарым", "екі"), "Ұқсас үзінді бар, бірақ мәтін өзгеше");
  const change = page.locator(".incoming-changes li");
  await expect(change).toHaveCount(1);
  await expect(change).toContainText("Бапта: «бір жарым»");
  await expect(change).toContainText("Келтірілген мәтінде: «екі»");
  await expect(page.locator(".incoming-compare mark.incoming-only-source")).toHaveText(["бір жарым"]);
  await expect(page.locator(".incoming-compare mark.incoming-only-quote")).toHaveText(["екі"]);
  await expect(page.locator(".incoming-compare h4").nth(1)).toHaveText(`Баптағы ең жақын үзінді · ${ev.start}–${ev.end}`);
  await noHorizontalOverflow(page);

  // Only spacing changed: a separate verdict with the original coordinates.
  const spaced = ev.quote.replace("мөлшерде, бірақ", "мөлшерде,\nбірақ").replace("негізге алына", "негізге  алына");
  await check(page, spaced, "Тек бос орындар мен жол ауыстыру ерекшеленеді");
  await expect(page.locator(".incoming-source blockquote")).toHaveText(ev.quote);
  await expect(facts).toContainText(`${ev.start}–${ev.end}`);

  expect(guard.posts).toEqual([]);
  for (const u of guard.urls) expect(decodeURIComponent(u)).not.toContain("жоғарылатылған");
  expect(decodeURIComponent(page.url())).not.toContain("жарым");
  expect(await page.evaluate(() => history.length)).toBe(historyBefore);

  // Out and back in: the phrase is gone.
  await page.getByRole("button", { name: "Каталогқа оралу" }).click();
  await page.getByRole("link", { name: "109-бап. Мереке және демалыс күндеріндегі жұмысқа ақы төлеу" }).click();
  await expect(page.getByLabel("Келтірілген мәтін")).toHaveCount(0);
  await page.getByRole("button", { name: "Келтірілген дәйексөзді тексеру" }).click();
  await expect(page.getByLabel("Келтірілген мәтін")).toHaveValue("");
});

test("real index: one changed letter in a sentence near the end of the longest article", async ({ page, guard }) => {
  const article = await (await page.request.get(`api/v1/articles/${encodeURIComponent(LONG_ARTICLE)}`)).json();
  const text: string = article.text;
  expect(text.length).toBeGreaterThan(100_000);
  // About fifteen words from the last tenth of the article, starting at a word.
  const from = text.indexOf(" ", Math.floor(text.length * 0.9)) + 1;
  const words = text.slice(from).split(" ").slice(0, 15);
  const slice = words.join(" ");
  const victim = words.findIndex((w, i) => i > 3 && /[ауы]/u.test(w) && w.length >= 5);
  expect(victim).toBeGreaterThan(0);
  const altered = words[victim]!.replace(/[ауы]/u, (c) => ({ а: "ә", у: "ұ", ы: "і" })[c as "а" | "у" | "ы"]);
  const forged = [...words.slice(0, victim), altered, ...words.slice(victim + 1)].join(" ");
  const start = [...text.slice(0, from)].length;
  const end = start + [...slice].length;

  await page.goto(`./#/source/${encodeURIComponent(LONG_ARTICLE)}`);
  await expect(page.locator(".law-text")).toBeVisible();
  await page.getByRole("button", { name: "Келтірілген дәйексөзді тексеру" }).click();
  await check(page, slice, "Сөзбе-сөз сәйкес");
  await expect(page.locator(".incoming-facts")).toContainText(`${start}–${end}`);
  await check(page, forged, "Ұқсас үзінді бар, бірақ мәтін өзгеше");
  await expect(page.locator(".incoming-changes li")).toHaveCount(1);
  await expect(page.locator(".incoming-changes li")).toContainText(`Бапта: «${words[victim]}»`);
  await expect(page.locator(".incoming-changes li")).toContainText(`Келтірілген мәтінде: «${altered}»`);
  await page.getByRole("link", { name: "Түпнұсқадан осы аралықты ашу" }).click();
  expect([...(await marked(page))]).toEqual([...slice]);
  await expect(page.locator("mark.hl").first()).toBeInViewport();
  expect(guard.posts).toEqual([]);
  await noHorizontalOverflow(page);
});
