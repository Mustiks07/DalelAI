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
    expect(await drawer.locator(".drawer-law").textContent()).toBe(raw.text);
    await drawer.getByRole("button", {name:"Тұтас мәтін"}).click();
    expect(await marked(drawer)).toBe(expected);
    await drawer.getByRole("button", {name:"Тармақтарға бөліп"}).click();
    if (i === 0) await page.screenshot({path: info.outputPath("source.png")});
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
