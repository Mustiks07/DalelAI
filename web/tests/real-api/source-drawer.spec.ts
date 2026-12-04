import { expect, test, type Locator } from "@playwright/test";
import type { Answer, Article } from "../../src/api/types";

const marked = (container: Locator) => container.locator("mark.hl").evaluateAll(nodes => nodes.map(n => n.textContent).join(""));

test("archive evidence opens the exact source, survives round trips and detects a changed quote", async ({ page }, info) => {
  const archive = await (await page.request.get("examples/holiday-case.json")).json();
  const answer: Answer = archive.case.versions[0].answer.data;
  const parts = answer.claims.flatMap(c => c.evidence);
  expect(parts).toHaveLength(2);
  const errors: string[] = [];
  const foreign: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", r => { if (new URL(r.url()).origin !== new URL(info.project.use.baseURL!).origin) foreign.push(r.url()); });

  async function open(saved: unknown) {
    await page.goto("./#/session");
    await page.locator('input[type="file"]').setInputFiles({ name: "holiday.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(saved)) });
    await expect(page.locator(".citation-chip")).toHaveCount(2);
  }
  await open(archive);
  await page.screenshot({path: info.outputPath("answer.png")});
  const chips = page.locator(".citation-chip");
  await chips.first().click();
  const drawer = page.getByRole("dialog", { name: "Тұжырымның дереккөзі" });
  await expect(drawer).toBeVisible();
  const isSheet = (page.viewportSize()?.width ?? 0) <= 700;
  expect(await drawer.evaluate(d => d.matches(":modal"))).toBe(isSheet);
  if (isSheet) expect((await drawer.boundingBox())!.y).toBeGreaterThan(0);
  if (!isSheet) {
    await chips.first().click();
    await expect(drawer).toHaveCount(0);
    await chips.nth(1).click();
    await drawer.getByRole("button", {name:"Алдыңғы дереккөз"}).click();
    await expect(chips.first()).toHaveAttribute("aria-expanded", "true");
  }
  for (const [i, e] of parts.entries()) {
    if (i) await drawer.getByRole("button", {name:"Келесі дереккөз"}).click();
    const raw: Article = await (await page.request.get(`api/v1/articles/${encodeURIComponent(e.doc_id)}`)).json();
    const expected = Array.from(raw.text).slice(e.start, e.end).join("");
    expect(expected).toBe(e.quote);
    await expect(drawer.getByRole("heading", { name: raw.title })).toBeVisible();
    await expect(drawer.getByRole("status")).toContainText("дәл сәйкес");
    await expect.poll(() => marked(drawer)).toBe(expected);
    await expect(drawer.locator("mark.hl").first()).toBeInViewport();
    if (i === 0) {
      const geometry = await drawer.evaluate(el => ({
        top: el.querySelector(".drawer-scroll")!.getBoundingClientRect().top,
        mark: el.querySelector("mark.hl")!.getClientRects()[0]!.top,
      }));
      expect(geometry.mark - geometry.top).toBeGreaterThanOrEqual(0);
      expect(geometry.mark - geometry.top).toBeLessThanOrEqual(80);
      await info.attach("first-line-" + info.project.name, {body: JSON.stringify(geometry), contentType:"application/json"});
    }
    expect(await drawer.locator(".drawer-law").textContent()).toBe(raw.text);
    await drawer.getByRole("button", {name:"Тұтас мәтін"}).click();
    expect(await marked(drawer)).toBe(expected);
    await drawer.getByRole("button", {name:"Тармақтарға бөліп"}).click();
    if (i === 0) {
      await page.screenshot({path: info.outputPath("source.png")});
      const rects = await page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON();
        return {question:rect(".case-question"), article:rect(".claim"), quote:rect(".drawer-law mark"), scroll:rect(".drawer-scroll")};
      });
      await info.attach("source-geometry", {body: JSON.stringify(rects), contentType:"application/json"});
    }
  }
  await drawer.getByRole("link",{name:"Бапты толық ашу"}).click();
  await expect(page.locator(".law-text mark.hl").first()).toBeVisible();
  expect(await marked(page.locator(".law-text"))).toBe(parts[1]!.quote);
  await page.screenshot({path: info.outputPath("reader.png")});
  const editedRoute = new URL(page.url());
  const query = new URLSearchParams(editedRoute.hash.split("?")[1]);
  query.set("s", String(parts[1]!.start + 1));
  editedRoute.hash = editedRoute.hash.split("?")[0] + "?" + query;
  await page.goto(editedRoute.toString());
  await expect(page.getByText(/дәйексөздің құжаты, аралығы немесе мәтіні сәйкес келмейді/)).toBeVisible();
  await page.goBack();
  await page.getByRole("button",{name:"Тұжырымға оралу"}).click();
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("2 / 2");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(chips.nth(1)).toBeFocused();
  if (isSheet) {
    await chips.nth(1).click();
    const handle = (await drawer.locator(".drawer-grip").boundingBox())!;
    const x = handle.x + handle.width / 2, y = handle.y + 2;
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{x, y}] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{x, y:y + 30}] });
    await expect.poll(async () => (await drawer.boundingBox())!.y - (handle.y - 8)).toBeGreaterThan(20);
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(drawer).toBeVisible();
    await expect.poll(async () => Math.abs((await drawer.boundingBox())!.y - (handle.y - 8))).toBeLessThan(2);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{x, y}] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{x, y:y + 88}] });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await client.detach();
    await expect(drawer).toHaveCount(0);
    await expect(chips.nth(1)).toBeFocused();
  }
  await expect(page).toHaveURL(/claim=1/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const cardSource = page.locator("[data-citation-card]").nth(1);
  await cardSource.click();
  await expect(drawer).toContainText("2 / 2");
  await drawer.getByRole("link",{name:"Бапты толық ашу"}).click();
  await page.getByRole("button",{name:"Тұжырымға оралу"}).click();
  await drawer.getByRole("button",{name:"Дереккөзді жабу"}).click();
  await expect(cardSource).toBeFocused();
  await page.getByRole("link", {name:"Дәйексөздерді тексеру"}).click();
  await expect(page.getByRole("status")).toContainText("2 / 2");
  await page.screenshot({path: info.outputPath("audit.png")});
  await page.emulateMedia({colorScheme:"dark"});
  await open(archive);
  await expect(page.locator(".quote mark")).toHaveCount(2);
  await page.screenshot({path: info.outputPath("answer-dark.png")});

  const original = parts[0]!.quote;
  parts[0]!.quote += " Өзгертілді.";
  await open(archive);
  await chips.first().click();
  await expect(drawer.getByRole("status")).toContainText("сәйкес келмейді");
  expect(await marked(drawer)).toBe(original);
  await expect(drawer.locator("mark.hl").first()).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
  await drawer.getByRole("button",{name:"Дереккөзді жабу"}).click();
  await expect(chips.first()).toBeFocused();
  parts[0]!.start = 750000;
  parts[0]!.end = 750010;
  await open(archive);
  await chips.first().click();
  await expect(drawer.getByRole("status")).toContainText("мәтініне сыймайды");
  await expect(drawer.locator("mark.hl")).toHaveCount(0);
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});


test("the first line of a deep canonical quote is visible when its drawer opens", async ({page}) => {
  // Diagnostic case for display geometry. The document and its window boundaries
  // come from the supplied competition index, no generation is involved.
  const { text, ...article }: Article = await (await page.request.get("api/v1/articles/K1700000125%3A278")).json();
  const cp = Array.from(text);
  const chunk_id = article.doc_id + "#176";
  const start = 120458, end = 120922;
  const quote = cp.slice(start, end).join("");
  expect(quote).toMatch(/^Егер шекаралары.+айқындалады\.$/);
  const report = await (await page.request.get("examples/holiday-case.json")).json();
  const version = report.case.versions[0];
  const question = "Ұзын баптағы үзіндіні көрсету сынағы.";
  const evidence = {doc_id: article.doc_id, chunk_id, start, end, quote};
  report.articles = { [article.doc_id]: article };
  version.question = question;
  version.answer.data = {...version.answer.data, question, answer: question, llm_calls: 0, latency_s: 0,
    citations: [article.doc_id], retrieved: [chunk_id],
    claims:[{part: question, text: question, status:"supported", evidence:[evidence]}]};
  version.search = {state:"done",items:[{...article, chunk_id, start:120186, end:121026,
    text:cp.slice(120186,121026).join(""), score:0}]};
  await page.goto("./#/session");
  await page.locator('input[type="file"]').setInputFiles({name:"geometry-check.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(report))});
  await page.locator(".citation-chip").click();
  const pane = page.locator(".drawer-scroll");
  await expect(pane.getByText(quote, {exact:true})).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => pane.evaluate(el => {
    const line = el.querySelector("mark")?.getClientRects()[0];
    const panel = el.getBoundingClientRect();
    return line && line.top >= panel.top - 2 && line.top - panel.top <= 80 && line.bottom <= panel.bottom + 2;
  })).toBe(true);
  expect(await marked(pane)).toBe(quote);
});
