import { expect, QUESTIONS, test } from "./fixtures";

test("keyboard only: skip link, Ctrl+Enter, open source, dialog with Esc", async ({ page }) => {
  await page.goto("./");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Негізгі мазмұнға өту" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();

  // Tab to the question field and type.
  const field = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  for (let i = 0; i < 6 && !(await field.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(field).toBeFocused();
  await page.keyboard.type(QUESTIONS.marriage);
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("Толық жауап").first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  // Reach "Негізін ашу" with Tab and open it with Enter.
  const open = page.getByRole("link", { name: "Негізін ашу" }).first();
  for (let i = 0; i < 40 && !(await open.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(open).toBeFocused();
  const focusRing = await open.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(focusRing).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(page.locator("mark.hl")).toBeFocused();
  await page.getByRole("button", { name: "Тұжырымға оралу" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#claim-0-0")).toBeFocused();

  // Feedback dialog: opens with Enter, Esc closes it and focus returns.
  const fb = page.locator("#claim-0-0").getByRole("button", { name: "Қате туралы хабарлау" });
  await fb.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(fb).toBeFocused();
});

test("theme choice: dark, then system", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Түс тақырыбы").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe("rgb(15, 20, 26)");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByLabel("Түс тақырыбы").selectOption("system");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
});

test("browser back from a source returns to the same conclusion", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз").fill(QUESTIONS.holiday);
  await page.getByRole("button", { name: "Жауап алу" }).click();
  await page.locator("#claim-0-1").getByRole("link", { name: "Негізін ашу" }).click();
  await expect(page.locator("mark.hl")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#claim-0-1")).toBeFocused();
  await expect(page.locator("#claim-0-1")).toBeInViewport();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Жағдайыңызды өз сөзіңізбен сипаттаңыз");
});
