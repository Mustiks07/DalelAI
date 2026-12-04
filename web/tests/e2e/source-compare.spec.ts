import { expect, noHorizontalOverflow, test } from "./fixtures";

test("choose a comparison from the reader, inspect both originals, and return to the same passage", async ({ page }, info) => {
  await page.goto("./#/source/DEMO%3A1?s=3&e=9&from=search");
  await page.getByRole("link", { name: "Басқа баппен салыстыру" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Екі бапты салыстыру");
  await expect(page.getByRole("heading", { name: "Екінші бапты таңдаңыз" })).toBeVisible();
  const entry = page.getByLabel("Атауы, бап нөмірі немесе doc_id");
  await entry.fill("Жоқ-норма-xyz");
  await page.getByRole("button", { name: "Іздеу", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "басқа бап табылмады" })).toBeVisible();
  await entry.fill("DEMO-OLD:7");
  await page.getByRole("button", { name: "Іздеу", exact: true }).click();
  await page.getByRole("button", { name: /DEMO-OLD:7/ }).click();
  await expect(page.getByRole("region", { name: "Екінші бап", exact: true })).toContainText("Бап алып тасталған");
  await expect(page.getByRole("region", { name: "Екінші бап", exact: true })).toContainText("Күшін жойған акт");
  await page.reload();
  if (info.project.name === "mobile-360") {
    const name = page.getByRole("region", { name: "Екінші бап", exact: true }).locator("details");
    await name.locator("summary").click();
    await expect(name.locator("p")).toContainText("утративший силу");
  }
  for (const [i, doc] of ["DEMO:1", "DEMO-OLD:7"].entries()) {
    if (info.project.name === "mobile-360") {
      await page.getByRole("button", { name: i ? /Екінші ·/ : /Бірінші ·/ }).click();
    }
    const text = page.locator(`[data-source-text="${doc}"]`);
    await expect(text).toBeVisible();
    const original = await (await page.request.get(`/api/v1/articles/${encodeURIComponent(doc)}`)).json();
    expect(await text.textContent()).toBe(original.text);
  }
  await noHorizontalOverflow(page);
  await page.getByRole("link", { name: /Оқу режимінде ашу · DEMO-OLD:7/ }).click();
  await page.getByRole("button", { name: "Салыстыруға оралу" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Екі бапты салыстыру");
  await page.getByRole("button", { name: "Бапқа оралу" }).click();
  await expect(page).toHaveURL(/source\/DEMO%3A1\?s=3&e=9&from=search/);
  await expect(page.locator("mark.hl").first()).toBeVisible();
});

test("recover from missing or empty second sources without attributing text to them", async ({ page }, info) => {
  await page.goto("./#/source/DEMO%3A1/compare?with=MISSING%3A9");
  await expect(page.getByRole("alert").filter({ hasText: "not_found" })).toBeVisible();
  await page.getByRole("button", { name: "Екінші бапты өзгерту" }).click();
  await page.getByLabel("Атауы, бап нөмірі немесе doc_id").fill("DEMO:8");
  await page.getByRole("button", { name: "Іздеу", exact: true }).click();
  await page.getByRole("button", { name: /DEMO:8/ }).click();
  if (info.project.name === "mobile-360") await page.getByRole("button", { name: /Екінші ·/ }).click();
  await expect(page.getByText("Корпуста бұл баптың мәтіні жоқ.")).toBeVisible();
  await expect(page.locator(".compare-note")).toHaveCount(0);
  await noHorizontalOverflow(page);
  await page.getByRole("button", { name: "Бапқа оралу" }).click();
  await expect(page.getByRole("link", { name: "Басқа баппен салыстыру" })).toBeVisible();
});
