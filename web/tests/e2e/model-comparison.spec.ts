import { createHash } from "node:crypto";
import { expect, noHorizontalOverflow, test } from "./fixtures";

test("one archival series keeps review, method, and original mode outputs together", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/answers")) requests.push(r.url()); });
  await page.goto("./#/lab");
  await page.getByRole("link", { name: /A\/B\/C тәжірибесін ашу/ }).click();
  await expect(page.getByRole("heading", { name: "Бір сұрақ, үш жауап" })).toBeVisible();
  const saved = page.getByRole("article", { name: "B жазбасының деректері" });
  await expect(saved.getByText(/339-баптың дәйексөзінде/)).toBeVisible();
  await saved.getByText("Тұжырымдар мен дәйексөздерді тексеру").click();
  await expect(saved.getByText(/егер заңдарда немесе шартта өзгеше көзделмесе/)).toBeVisible();
  await expect(saved.getByRole("link", { name: "339-баптағы дәйексөзді ашу" }).first()).toHaveAttribute("href", /s=294&e=433/);
  await page.getByText("Іске қосу шарттары және бастапқы файлдар").click();
  await expect(page.getByText("Үш жауап файлының SHA-256 хеші хаттамаға сәйкес.")).toBeVisible();
  await expect(page.getByRole("link", { name: "C.json" })).toHaveAttribute("download", "C.json");
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "C.json" }).click();
  const original = await downloading;
  const stream = await original.createReadStream();
  const digest = createHash("sha256");
  for await (const bytes of stream!) digest.update(bytes);
  const expectedHash = await page.locator(".series-files li", { has: page.getByRole("link", { name: "C.json" }) }).locator("code").innerText();
  expect(digest.digest("hex")).toEqual(expectedHash);
  await noHorizontalOverflow(page);
  await page.getByRole("button", { name: /A Іздеусіз/ }).click();
  const a = page.getByRole("article", { name: "A жазбасының деректері" });
  await expect(a.getByText("Іздеу қолданылмады.")).toBeVisible();
  await expect(a.getByText(/жазбаша келісімі міндетті/)).toBeVisible();
  await page.getByRole("button", { name: /C Өзгертілген іздеу/ }).click();
  const c = page.getByRole("article", { name: "C жазбасының деректері" });
  await expect(c.getByText(/үшінші жақтың міндеттемені орындауы/i)).toBeVisible();
  await c.getByText("Тұжырымдар мен дәйексөздерді тексеру").click();
  await expect(c.getByRole("link", { name: "276-баптағы дәйексөзді ашу" })).toHaveCount(2);
  await expect(page).toHaveURL(/mode=C/);
  expect(requests).toEqual([]);
});

test("live mode is an explicit same-question request and stays distinct from the recording", async ({ page }) => {
  await page.goto("./#/lab/abc?mode=A");
  const expected = await page.locator(".series-question p").innerText();
  const post = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/v1/answers"));
  await page.getByRole("button", { name: "A режимін қазір іске қосу" }).click();
  expect((await post).postDataJSON()).toEqual({ question: expected, mode: "A" });
  await expect(page.getByRole("article", { name: "Жаңа есептеу нәтижесі" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "A режимінің сақталған жауабы" })).toBeVisible();
  await noHorizontalOverflow(page);
});

test("changed response bytes block the archive and allow retry", async ({ page }) => {
  const target = /\/assets\/C-[^/]+\.json$/;
  await page.route(target, async route => {
    const response = await route.fetch();
    const data = await response.body();
    data[1] = 32;
    await route.fulfill({ response, body: data });
  });
  await page.goto("./#/lab/abc");
  await expect(page.getByRole("alert").filter({ hasText: /C.json SHA-256/ })).toBeVisible();
  await expect(page.getByRole("article", { name: "B жазбасының деректері" })).toHaveCount(0);
  await page.unroute(target);
  await page.getByRole("button", { name: "Қайта ашу" }).click();
  await expect(page.getByRole("article", { name: "B жазбасының деректері" })).toBeVisible();
});
