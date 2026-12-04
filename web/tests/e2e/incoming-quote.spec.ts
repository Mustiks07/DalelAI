// Interface tests against the API test double (tests/mock-api): synthetic DEMO articles,
// not legal sources. They check "Келтірілген дәйексөзді тексеру" in the article reader.
// The competition article K1500000414:109 is checked against the real index in
// tests/real-api/incoming-quote.spec.ts and against its fixed original in unit tests.
import type { Locator, Page } from "@playwright/test";
import { expect, noHorizontalOverflow, test } from "./fixtures";

const DEMO2 =
  "Мереке күнгі жұмысқа ақы қызметкердің күндік (сағаттық) мөлшерлемесі негізге алына отырып, бір жарым еседен төмен болмайтын мөлшерде төленеді.";
const QUOTE = "қызметкердің күндік (сағаттық) мөлшерлемесі негізге алына отырып, бір жарым еседен төмен болмайтын мөлшерде төленеді.";
const FORGED = QUOTE.replace("бір жарым", "екі");
const SPACED = QUOTE.replace("мөлшерлемесі негізге", "мөлшерлемесі\nнегізге").replace("бір жарым", "бір  жарым");

/** Code point offsets of a substring, the way the server and the reader count. */
function cpRange(text: string, part: string): { start: number; end: number } {
  const at = text.indexOf(part);
  expect(at).toBeGreaterThanOrEqual(0);
  const start = Array.from(text.slice(0, at)).length;
  return { start, end: start + Array.from(part).length };
}

/** What happens on the network and in the address bar while the phrase is checked. */
function watch(page: Page) {
  const posts: string[] = [];
  const urls: string[] = [];
  page.on("request", (r) => {
    urls.push(r.url());
    if (r.method() !== "GET") posts.push(`${r.method()} ${r.url()}`);
  });
  return { posts, urls };
}

/** The reader URL may carry the article id and numeric bounds, never words of the phrase. */
async function urlIsClean(page: Page, words: string[]): Promise<void> {
  const hash = decodeURIComponent(new URL(page.url()).hash);
  for (const w of words) expect(hash).not.toContain(w);
  const params = new URLSearchParams(hash.split("?")[1] ?? "");
  for (const [k, v] of params) {
    expect(["s", "e", "check", "from"]).toContain(k);
    if (k !== "from") expect(v).toMatch(/^\d+$/);
  }
}

async function storageIsClean(page: Page, words: string[]): Promise<void> {
  const stored = await page.evaluate(() => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }));
  for (const w of words) expect(stored).not.toContain(w);
}

async function openCheck(page: Page): Promise<Locator> {
  const action = page.getByRole("button", { name: "Келтірілген дәйексөзді тексеру" });
  await action.click();
  await expect(action).toHaveAttribute("aria-expanded", "true");
  const area = page.getByLabel("Келтірілген мәтін");
  await expect(area).toBeFocused();
  return area;
}

async function verdict(page: Page, title: string): Promise<void> {
  const heading = page.locator(".incoming-result h3");
  await expect(heading).toHaveText(title);
  await expect(heading).toBeFocused();
}

/** Compare the reader's highlight with the expected text character by character. */
async function markedIs(page: Page, expected: string): Promise<void> {
  const mark = page.locator("mark.hl");
  await expect(mark.first()).toBeVisible();
  const text = await mark.evaluateAll((els) => els.map((e) => e.textContent ?? "").join(""));
  expect(Array.from(text)).toEqual(Array.from(expected));
}

function luminance([r, g, b]: number[]): number {
  const c = [r!, g!, b!].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

/** Contrast of a highlight's text against its own background composed over the box behind it. */
async function contrast(mark: Locator): Promise<number> {
  const [fg, bg] = await mark.evaluate((el) => {
    const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    let behind = [255, 255, 255];
    for (let p = el.parentElement; p; p = p.parentElement) {
      const c = parse(getComputedStyle(p).backgroundColor);
      if (c.length === 3 || (c.length === 4 && c[3]! > 0.99)) {
        behind = c.slice(0, 3);
        break;
      }
    }
    const own = parse(getComputedStyle(el).backgroundColor);
    const a = own.length === 4 ? own[3]! : 1;
    const bg = [0, 1, 2].map((i) => own[i]! * a + behind[i]! * (1 - a));
    return [parse(getComputedStyle(el).color).slice(0, 3), bg];
  });
  const [l1, l2] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (l1! + 0.05) / (l2! + 0.05);
}

test("UI test (API double): an incoming quote verbatim, with one word replaced and with spaces only; the link opens the exact range; the phrase stays in the browser", async ({
  page,
}) => {
  const net = watch(page);
  // Open the named article from the catalog, as a resident would.
  await page.goto("./#/catalog");
  const search = page.getByLabel("Акт атауы, бап нөмірі немесе тақырыбы");
  await search.fill("ақы төлеу");
  await search.press("Enter");
  await page.getByRole("link", { name: /Мереке күнгі жұмысқа ақы төлеу/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Мереке күнгі жұмысқа ақы төлеу");
  const historyBefore = await page.evaluate(() => history.length);
  const { start, end } = cpRange(DEMO2, QUOTE);
  const area = await openCheck(page);

  // 1. Verbatim: the original characters, status, corpus version and the exact range.
  await area.fill(QUOTE);
  await page.getByRole("button", { name: "Тексеру", exact: true }).click();
  await verdict(page, "Сөзбе-сөз сәйкес");
  const result = page.locator(".incoming-result");
  await expect(result.locator(".incoming-source blockquote")).toHaveText(QUOTE);
  await expect(result.locator(".incoming-facts")).toContainText(`${start}–${end} (Unicode таңбалары; басы кіреді, соңы кірмейді)`);
  await expect(result.locator(".incoming-facts")).toContainText("Қолданыстағы акт");
  await expect(result.locator(".incoming-facts")).toContainText("436fbad");
  await expect(result.locator(".incoming-facts")).toContainText("DEMO:2");
  await noHorizontalOverflow(page);

  const link = result.getByRole("link", { name: "Түпнұсқадан осы аралықты ашу" });
  const target = await link.getAttribute("href");
  expect(target).toContain(`s=${start}`);
  expect(target).toContain(`e=${end}`);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`s=${start}&e=${end}&check=1`));
  await markedIs(page, QUOTE);
  await expect(page.getByText("Тексеру көрсеткен үзінді")).toBeVisible();
  await expect(page.locator(".incoming-result h3")).toHaveText("Сөзбе-сөз сәйкес"); // the panel and its result stay
  await urlIsClean(page, ["қызметкердің", "жарым"]);

  // 2. One significant word replaced: not verbatim, both expressions shown side by side.
  await area.fill(FORGED);
  await expect(page.getByText("Өріс өзгертілді")).toBeVisible();
  await area.press("Control+Enter");
  await verdict(page, "Ұқсас үзінді бар, бірақ мәтін өзгеше");
  await expect(result.locator("mark.incoming-only-quote").first()).toHaveText("екі");
  await expect(result.locator(".incoming-compare mark.incoming-only-source")).toHaveText(["бір жарым"]);
  await expect(result.locator(".incoming-compare mark.incoming-only-quote")).toHaveText(["екі"]);
  await expect(result.locator(".incoming-compare h4").nth(1)).toHaveText(`Баптағы ең жақын үзінді · ${start}–${end}`);
  const changes = result.locator(".incoming-changes li");
  await expect(changes).toHaveCount(1);
  await expect(changes.first()).toContainText("Бапта: «бір жарым»");
  await expect(changes.first()).toContainText("Келтірілген мәтінде: «екі»");
  await expect(result.getByText("Сөзбе-сөз сәйкес", { exact: true })).toHaveCount(0);
  for (const m of await result.locator(".incoming-compare mark").all()) await expect(m).toBeVisible();
  await noHorizontalOverflow(page);

  // Both sides stay legible in the dark theme.
  await page.getByLabel("Түс тақырыбы").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  for (const m of await result.locator(".incoming-compare mark").all()) {
    await expect(m).toBeVisible();
    expect(await contrast(m)).toBeGreaterThanOrEqual(4.5);
  }
  await page.getByLabel("Түс тақырыбы").selectOption("light");

  // 3. Spaces and a line break changed: marked separately, original coordinates kept.
  await area.fill(SPACED);
  await page.getByRole("button", { name: "Тексеру", exact: true }).click();
  await verdict(page, "Тек бос орындар мен жол ауыстыру ерекшеленеді");
  await expect(result.locator(".incoming-source blockquote")).toHaveText(QUOTE);
  await expect(result.locator(".incoming-facts")).toContainText(`${start}–${end}`);
  await expect(result.getByText("Сөзбе-сөз сәйкес", { exact: true })).toHaveCount(0);
  await result.getByRole("link", { name: "Түпнұсқадан осы аралықты ашу" }).click();
  await markedIs(page, QUOTE);

  // Nothing went to the server or into the URL, storage or history.
  expect(net.posts).toEqual([]);
  for (const u of net.urls) expect(decodeURIComponent(u)).not.toContain("қызметкердің күндік");
  await urlIsClean(page, ["қызметкердің", "жарым", "екі"]);
  await storageIsClean(page, ["қызметкердің", "жарым"]);
  expect(await page.evaluate(() => history.length)).toBe(historyBefore);

  // Leaving and coming back: the article opens normally, the phrase is gone.
  await page.getByRole("button", { name: "Каталогқа оралу" }).click();
  await expect(page.getByLabel("Акт атауы, бап нөмірі немесе тақырыбы")).toHaveValue("ақы төлеу");
  await page.getByRole("link", { name: /Мереке күнгі жұмысқа ақы төлеу/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Мереке күнгі жұмысқа ақы төлеу");
  await expect(page.getByLabel("Келтірілген мәтін")).toHaveCount(0);
  await expect(page.locator("mark.hl")).toHaveCount(0);
  const again = await openCheck(page);
  await expect(again).toHaveValue("");
  await expect(page.locator(".incoming-result")).toHaveCount(0);
  await again.fill(QUOTE);
  await again.press("Control+Enter");
  await verdict(page, "Сөзбе-сөз сәйкес");
  // Closing the panel also drops the phrase.
  await page.locator("#incoming-quote").getByRole("button", { name: "Жабу" }).click();
  await expect(page.getByLabel("Келтірілген мәтін")).toHaveCount(0);
  await openCheck(page);
  await expect(page.getByLabel("Келтірілген мәтін")).toHaveValue("");
  expect(net.posts).toEqual([]);
  await noHorizontalOverflow(page);
});

test("UI test (API double): two identical places to choose from, astral characters before the quote, an unknown phrase", async ({
  page,
}) => {
  const net = watch(page);
  const TWICE = "үш жұмыс күнінен кешіктірілмей төленеді";
  await page.goto("./#/source/DEMO%3A5");
  let area = await openCheck(page);
  await area.fill(TWICE);
  await area.press("Control+Enter");
  await verdict(page, "Сөзбе-сөз сәйкес");
  await expect(page.locator(".incoming-result .banner")).toContainText("Ол бапта 2 жерде кездеседі");
  const places = page.getByRole("radio");
  await expect(places).toHaveCount(2);
  await expect(page.locator(".incoming-places label").nth(0)).toContainText("басталғанға дейін");
  await expect(page.locator(".incoming-places label").nth(1)).toContainText("берілген күннен бастап");
  // Keyboard: arrow to the second place, then follow its link.
  await places.nth(0).focus();
  await page.keyboard.press("ArrowDown");
  await expect(places.nth(1)).toBeChecked();
  const second = (await page.locator(".incoming-places label").nth(1).locator("strong").innerText()).match(/(\d+)–(\d+)/)!;
  const link = page.getByRole("link", { name: "Түпнұсқадан осы аралықты ашу" });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`s=${second[1]}&e=${second[2]}&check=1`));
  await markedIs(page, TWICE);
  const before = await page.locator("mark.hl").first().evaluate((m) => {
    const r = document.createRange();
    r.setStart(m.closest(".law-text")!, 0);
    r.setEndBefore(m);
    return r.toString();
  });
  expect(before.endsWith("берілген күннен бастап ")).toBe(true);
  await noHorizontalOverflow(page);

  // Astral characters precede the quote: code point offsets, exact highlight.
  const ASTRAL_TEXT = "1. Белгі 𝔸 және 😀 таңбалары кодтық нүктелер мен UTF-16 бірліктерінің айырмасын тексереді. 2. Осы тармақтағы дәйексөз дәл белгіленуі тиіс.";
  const TAIL = "Осы тармақтағы дәйексөз дәл белгіленуі тиіс.";
  const { start, end } = cpRange(ASTRAL_TEXT, TAIL);
  expect(start).toBe(ASTRAL_TEXT.indexOf(TAIL) - 2);
  await page.goto("./#/source/DEMO%3A9");
  area = await openCheck(page);
  await area.fill(TAIL);
  await area.press("Control+Enter");
  await verdict(page, "Сөзбе-сөз сәйкес");
  await expect(page.locator(".incoming-facts")).toContainText(`${start}–${end}`);
  await page.getByRole("link", { name: "Түпнұсқадан осы аралықты ашу" }).click();
  await expect(page).toHaveURL(new RegExp(`s=${start}&e=${end}&check=1`));
  await markedIs(page, TAIL);

  // A phrase that is not in this article, nor anything confidently similar.
  await area.fill("Жұмыс беруші қызметкерге жыл сайын сыйлық ретінде қосымша ақша береді.");
  await area.press("Control+Enter");
  await verdict(page, "Бұл бапта ұқсас үзінді табылмады");
  await expect(page.locator(".incoming-result")).toContainText("Дәлел тек осы бапты тексерді");
  await expect(page.locator(".incoming-result a")).toHaveCount(0);
  expect(net.posts).toEqual([]);
  await urlIsClean(page, ["сыйлық", "тармақтағы", "кешіктірілмей"]);
  await noHorizontalOverflow(page);
});

test("UI test (API double): a long article — the changed sentence is found and compared, an equally similar point is ambiguous", async ({
  page,
}) => {
  const net = watch(page);
  const SENTENCE = "өтініш он бес жұмыс күні ішінде қаралады, ал күрделі жағдайда мерзім бір айға дейін ұзартылуы мүмкін.";
  await page.goto("./#/source/DEMO%3A10");
  const area = await openCheck(page);
  await area.fill(SENTENCE.replace("он бес", "отыз"));
  await area.press("Control+Enter");
  await verdict(page, "Ұқсас үзінді бар, бірақ мәтін өзгеше");
  const changes = page.locator(".incoming-changes li");
  await expect(changes).toHaveCount(1);
  await expect(changes.first()).toContainText("Бапта: «он бес»");
  await expect(changes.first()).toContainText("Келтірілген мәтінде: «отыз»");
  await page.getByRole("link", { name: "Түпнұсқадан осы аралықты ашу" }).click();
  await markedIs(page, SENTENCE);
  await expect(page.locator("mark.hl").first()).toBeInViewport();

  await area.fill("Ұзын мәтіннің 9999-тармағы: жергілікті атқарушы орган өтінішті қарап, өтініш берушіге жазбаша жауап жібереді");
  await area.press("Control+Enter");
  await verdict(page, "Сенімді салыстыру мүмкін емес");
  const candidates = page.locator("ol.incoming-places > li");
  expect(await candidates.count()).toBeGreaterThan(1);
  await expect(page.locator(".incoming-compare")).toHaveCount(0); // no detailed comparison for an unsure match
  await candidates.nth(1).getByRole("link").click();
  await expect(page.locator("mark.hl").first()).toContainText("Ұзын мәтіннің");
  expect(net.posts).toEqual([]);
  await urlIsClean(page, ["9999", "отыз"]);
  await noHorizontalOverflow(page);
});
