import { expect, noHorizontalOverflow, QUESTIONS, test } from "./fixtures";

test("desktop navigation can be resized, collapsed, reopened and restored after reload", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop separator");
  await page.goto("./");
  const sidebar = page.getByLabel("Бүйір панель", { exact: true });
  const separator = page.getByRole("separator", { name: "Бүйір панель ені" });
  await expect(separator).toHaveAttribute("aria-valuenow", "264");
  await page.mouse.move(264, 240);
  await page.mouse.down();
  await page.mouse.move(330, 240, { steps: 10 });
  await page.mouse.up();
  await expect(separator).toHaveAttribute("aria-valuenow", "330");
  await separator.focus(); await page.keyboard.press("ArrowLeft");
  await expect(separator).toHaveAttribute("aria-valuenow", "314");
  await page.reload();
  await expect(separator).toHaveAttribute("aria-valuenow", "314");
  await sidebar.getByRole("button", {name: "Мәзірді жабу"}).click();
  await expect(sidebar).toBeHidden();
  await page.reload();
  const reopen = page.getByRole("button", {name: "Мәзір", exact: true});
  await expect(reopen).toBeVisible(); await reopen.click();
  await expect(separator).toHaveAttribute("aria-valuenow", "314");
  await noHorizontalOverflow(page);
});

test("mobile navigation closes on Escape, backdrop and route selection", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Mobile drawer");
  await page.goto("./");
  const trigger = page.getByRole("button", { name: "Мәзір", exact: true });
  const panel = page.getByRole("dialog", { name: "Бүйір панель" });
  await trigger.click();
  await expect(panel.getByRole("button", { name: "Мәзірді жабу" })).toBeFocused();
  await panel.getByRole("link", {name: "Дәлел — басты бет"}).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(panel.getByRole("link", {name: "Зертхана", exact: true})).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.locator(".ws-scrim").click({ position: { x: 345, y: 130 } });
  await expect(panel).toHaveCount(0);
  await trigger.click();
  await panel.getByRole("link", { name: "Каталог" }).click();
  await expect(page).toHaveURL(/#\/catalog/);
  await expect(panel).toHaveCount(0);
  await noHorizontalOverflow(page);
});

test("examples remain editable and the new-question command clears the composer", async ({ page }) => {
  await page.goto("./");
  const input = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  const send = page.getByRole("button", {name: "Жауап алу"});
  await expect(send).toBeDisabled();
  await page.getByRole("button", {name: /Некені тіркеу/}).click();
  await expect(input).toHaveValue(QUESTIONS.marriage);
  await expect(send).toBeEnabled();
  await page.keyboard.press("Control+k");
  await expect(input).toBeEmpty();
  await expect(input).toBeFocused();
});
