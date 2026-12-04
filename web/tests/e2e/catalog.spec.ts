import { expect, noHorizontalOverflow, test } from "./fixtures";

test("catalog search, metadata in words, unknown dates and back navigation", async ({ page }) => {
  await page.goto("./#/catalog");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Заңдар каталогы");
  await expect(page.locator(".result").first()).toBeVisible();
  await expect(page.getByText("тізім соңы")).toBeVisible(); // last incomplete page ends the listing

  const search = page.getByLabel("Акт атауы, бап нөмірі немесе тақырыбы");
  await search.fill("неке");
  await search.press("Enter");
  await expect(page).toHaveURL(/q=%D0%BD%D0%B5%D0%BA%D0%B5|q=неке/);
  await expect(page.locator(".result")).toHaveCount(1);
  await page.getByRole("link", { name: /Некені тіркеу тәртібі/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Некені тіркеу тәртібі");
  await page.getByText("Дереккөз туралы толық мәлімет").click();
  await expect(page.locator("dl.meta")).toContainText("белгісіз"); // valid_from is null
  await expect(page.locator(".law-block")).toHaveCount(2); // numbered points shown as blocks
  await noHorizontalOverflow(page);
  await page.getByRole("button", { name: "Каталогқа оралу" }).click();
  await expect(page.getByLabel("Акт атауы, бап нөмірі немесе тақырыбы")).toHaveValue("неке");
});

test("repealed act, excluded article, empty text and unknown ID", async ({ page }) => {
  await page.goto("./#/source/DEMO-OLD%3A7");
  await expect(page.getByText("Күшін жойған акт").first()).toBeVisible();
  await expect(page.getByText("Бап алып тасталған").first()).toBeVisible();
  await page.goto("./#/source/DEMO%3A8");
  await expect(page.getByText("Бұл жазбаның мәтіні корпуста бос.")).toBeVisible();
  await page.goto("./#/source/NOPE%3A1");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Бап табылмады");
  await page.goto("./#/source/DEMO%3A2?s=5&e=99999");
  await expect(page.getByText("Аралық мәтіннен тыс")).toBeVisible();
  await expect(page.locator("mark.hl")).toHaveCount(0);
});

test("passage search works without generating an answer", async ({ page }) => {
  await page.goto("./#/catalog?tab=text&q=" + encodeURIComponent("мереке күнгі жұмысқа ақы"));
  const list = page.locator("ol.result-list > li");
  await expect(list.first()).toBeVisible();
  await list.first().getByRole("link").click();
  await expect(page.locator("mark.hl")).toBeVisible();
  await page.getByRole("button", { name: "Іздеу нәтижесіне оралу" }).click();
  await expect(page.getByRole("tab", { name: "Мәтін ішінен іздеу" })).toHaveAttribute("aria-selected", "true");
});
