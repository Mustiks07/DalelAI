import { test, expect, noHorizontalOverflow } from "./fixtures";

test("retrieval explorer reproduces the snapshot, filters both outcomes and opens the original query", async ({ page }) => {
  const response = await page.request.get("./examples/search-pairs.json");
  expect(response.ok()).toBeTruthy();
  const dataset = await response.json();
  expect(dataset.pairs).toHaveLength(61);
  await page.goto("./#/lab");
  await page.getByRole("link", { name: /Іздеу тұрақтылығы/ }).click();
  const scores = page.locator(".pair-score strong");
  for (const [index, mode] of ["B", "C"].entries())
    await expect(scores.nth(index)).toHaveText(dataset.summary[mode].stable + " / " + dataset.pairs.length);
  await page.getByLabel("Жазылу түрі").selectOption("lat");
  await page.getByLabel("Жұптың нәтижесі").selectOption("gained");
  const count = await page.getByLabel(/Салыстыратын жұп/).locator("option").count();
  expect(count).toBeGreaterThan(0);
  await expect(scores.first()).toHaveText("0 / " + count);
  await expect(scores.last()).toHaveText(count + " / " + count);
  await noHorizontalOverflow(page);
  await page.getByLabel("Сұрақ немесе бап").fill("zz_nonexistent_zz");
  await expect(page.getByText("Сүзгіге сәйкес жұп табылмады.")).toBeVisible();
  await page.getByRole("button", { name: "Сүзгілерді тазарту" }).click();
  const noisy = page.locator(".pair-question").last();
  const question = await noisy.locator(".pair-question-text").innerText();
  await noisy.getByRole("button", { name: "Зертханада тексеру" }).click();
  await expect(page.getByLabel("Сұрақ мәтіні (кез келген)")).toHaveValue(question);
});

test("multi-source pair shows individual coverage and the indexed passage range", async ({ page }) => {
  const data = await (await page.request.get("./examples/search-pairs.json")).json();
  const pair = data.pairs.find((row: {targets: string[]}) => row.targets.length > 1);
  expect(pair).toBeTruthy();
  await page.goto("./#/lab/pairs?id=" + pair.id);
  await expect(page.locator(".pair-targets a")).toHaveCount(pair.targets.length);
  const ranks = page.locator(".pair-ranks").first();
  await ranks.locator("summary").click();
  const first = pair.clean.B[0];
  const link = ranks.locator("ol a").first();
  await expect(link).toHaveAttribute("href", "#/source/" + encodeURIComponent(first.doc_id)
    + "?s=" + first.start + "&e=" + first.end + "&from=pairs." + pair.id);
  await link.click();
  await page.getByRole("button", { name: "Сұрақтар жұбына оралу" }).click();
  await expect(page.getByLabel(/Салыстыратын жұп/)).toHaveValue(pair.id);
  await noHorizontalOverflow(page);
});
