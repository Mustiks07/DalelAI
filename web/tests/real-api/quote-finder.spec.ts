import { test, expect } from "@playwright/test";

test("a quote without an article number opens the source and exposes a changed multiplier", async ({page,context})=>{
  const article = await (await page.request.get("api/v1/articles/K1500000414:109")).json();
  const posts: string[]=[];
  page.on("request",r=>{if(r.method()==="POST")posts.push(new URL(r.url()).pathname);});
  await page.goto("./#/catalog?tab=quote");
  const field=page.locator("#quote-lookup");
  const submit=page.getByRole("button",{name:"Дереккөзді табу"});
  await field.fill("еңбек шарты");
  await expect(submit).toBeDisabled();
  await field.fill(article.text); await submit.click();
  await expect(page.locator(".finder-count")).toContainText("1");
  await expect(page.locator("[data-verdict=exact]")).toBeVisible();
  const sourceTab = context.waitForEvent("page");
  await page.locator(".incoming-facts a").click();
  const reader=await sourceTab; await reader.waitForLoadState();
  await expect(reader).toHaveURL(/source\/K1500000414(%3A|:)109\?.*s=0/);
  await reader.close();
  await field.fill(article.text.replace("бір жарым","екі")); await submit.click();
  const close=page.locator("[data-verdict=close]");
  await expect(close).toBeVisible();
  await expect(close.locator(".incoming-only-quote").first()).toBeVisible();
  await expect(close).toContainText("бір жарым"); await expect(close).toContainText("екі");
  await expect(page.locator("[data-verdict=exact]")).toHaveCount(0);
  await expect(page).toHaveURL(/tab=quote$/);
  await field.fill("жұлдызаралық бөтен квазимагниттікгалактика"); await submit.click();
  await expect(page.locator(".finder-count")).toContainText("табылмады");
  expect(posts.every(p=>p.endsWith("/quote-sources"))).toBeTruthy();
});

test("archived projector identifies the recorded version and keeps the question selectable", async ({page})=>{
  await page.goto("./#/lab/four-trials?case=holiday");
  const launch=page.getByRole("button",{name:"Проекторға шығару"});
  await launch.click();
  const modal=page.getByRole("dialog");
  await expect(modal).toContainText("Сақталған");
  await expect(modal.locator(".project-side")).toHaveCount(2);
  await modal.getByRole("button",{name:"1-бөлік"}).click();
  await modal.locator(".project-source summary").first().click();
  await expect(modal.locator("blockquote").first()).toBeVisible();
  await expect(modal.locator("details[open] a").first()).toHaveAttribute("href",/source\/.*s=/);
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();await expect(launch).toBeFocused();
});
