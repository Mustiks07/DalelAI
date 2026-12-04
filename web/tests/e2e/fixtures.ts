import { test as base, expect, type Page } from "@playwright/test";

export const MOCK = `http://127.0.0.1:${process.env.DALEL_TEST_API_PORT ?? 8079}`;

export const QUESTIONS = {
  holiday:
    "Мереке күні жұмыс істедім. Оның орнына басқа демалыс күнін таңдай аламын ба? Ақшалай төлемді таңдасам, ең төменгі мөлшері қанша?",
  marriage: "Некені тіркеуге екеуміз де келуіміз керек пе? Әрқайсымыз өз тегімізді сақтай аламыз ба?",
  vacation:
    "Жыл сайынғы ақылы демалысым кесте бойынша берілді. Демалысқа тура келген мереке күндері демалыс күндеріне есептеле ме? Демалыс ақысы қашан төленуі керек?",
  astral: "Дәйексөз тармақтағы кодтық белгі қайда?",
  long: "Өтініш қанша уақытта қаралады? Ұзын баптағы мерзім қандай?",
  booking: "Менің бронь нөмірім қандай?",
};

export async function scenario(page: Page, patch: Record<string, unknown>): Promise<void> {
  const r = await page.request.post(`${MOCK}/__mock/scenario`, { data: patch });
  expect(r.ok()).toBeTruthy();
}

export async function ask(page: Page, question: string): Promise<void> {
  await page.goto("./");
  await page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз").fill(question);
  await page.getByRole("button", { name: "Жауап алу" }).click();
}

export async function noHorizontalOverflow(page: Page): Promise<void> {
  // clientWidth, not innerWidth: mobile emulation widens innerWidth to fit overflowing content.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "page must not scroll sideways").toBeLessThanOrEqual(0);
}

/** Every test: fresh scenario, and the built UI may only reach its own origin. */
export const test = base.extend<{ offlineGuard: void }>({
  offlineGuard: [
    async ({ page }, use) => {
      await page.request.post(`${MOCK}/__mock/reset`);
      const foreign: string[] = [];
      const errors: string[] = [];
      page.on("request", (req) => {
        const url = new URL(req.url());
        if (!["127.0.0.1", "localhost"].includes(url.hostname) && !["data:", "blob:"].includes(url.protocol)) foreign.push(req.url());
      });
      page.on("pageerror", (e) => errors.push(e.message));
      await use();
      expect(foreign, "no network resources outside the local origin").toEqual([]);
      expect(errors, "no uncaught page errors").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
