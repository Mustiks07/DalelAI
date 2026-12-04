import { test, expect, noHorizontalOverflow } from "./fixtures";

test("retrieval explorer reproduces the snapshot, filters both outcomes and opens the original query", async ({ page }) => {
  const response = await page.request.get("./examples/search-pairs.json");
  expect(response.ok()).toBeTruthy();
  const dataset = await response.json();
  expect(dataset.pairs).toHaveLength(61);
  await page.goto("./#/lab");
  await page.getByRole("link", { name: /Іздеу тұрақтылығы/ }).click();
  const scores = page.locator(".pair-score strong");
  await page.getByText("Тұрақтылық қалай есептеледі? Екі оқу жұбы").click();
  const sample = page.getByRole("status").filter({hasText: "Оқу мысалының нәтижесі"});
  await expect(sample).toContainText("1/2");
  await page.getByLabel("Екінші жұптағы өзгертілген сұрақтың орны").selectOption("5");
  await expect(sample).toContainText("2/2");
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

test("live replay sends only the question, mode and limit, and detects a changed ranking", async ({ page }) => {
  const dataset = await (await page.request.get("./examples/search-pairs.json")).json();
  const pair = dataset.pairs[0];
  const calls: string[] = [];
  await page.route("**/api/v1/search", async route => {
    const request = route.request().postDataJSON();
    expect(Object.keys(request).sort()).toEqual(["limit", "mode", "question"]);
    expect(request.limit).toBe(10);
    const key = request.question === pair.clean.question ? "clean" : "noisy";
    expect(request.question).toBe(pair[key].question);
    calls.push(key + request.mode);
    const items = pair[key][request.mode].slice();
    if (key === "noisy" && request.mode === "B") items.reverse();
    await route.fulfill({ json: { mode: request.mode, items } });
  });
  await page.goto("./#/lab/pairs?id=" + pair.id);
  await page.getByRole("button", { name: "Осы жұпты қазір қайта іздеу" }).click();
  const status = page.locator(".pair-repeat [role=status]");
  // An empty ranking compares equal after reversal.
  const matched = pair.noisy.B.length > 1 ? 3 : 4;
  await expect(status).toContainText(matched + "/4");
  expect(calls).toEqual(["cleanB", "cleanC", "noisyB", "noisyC"]);
  await noHorizontalOverflow(page);
});
