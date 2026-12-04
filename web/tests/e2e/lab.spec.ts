import { expect, noHorizontalOverflow, QUESTIONS, scenario, test } from "./fixtures";

test("B/C search and answers side by side", async ({ page }) => {
  await page.goto("./#/lab");
  await page.getByLabel("Сұрақ мәтіні (кез келген)").fill(QUESTIONS.holiday);
  await page.getByRole("button", { name: "Іздеуді салыстыру (B/C)" }).click();
  await expect(page.getByRole("heading", { name: "B · кәдімгі іздеу" })).toBeVisible();
  await expect(page.locator("table").first().locator("tbody tr").first()).toBeVisible();
  await expect(page.locator("table").nth(1).locator("tbody tr").first()).toBeVisible();

  await page.getByRole("button", { name: "Жауаптарды салыстыру (B/C)" }).click();
  await expect(page.getByRole("heading", { name: "C режимі" })).toBeVisible();
  const cols = page.locator("section", { has: page.getByRole("heading", { name: "Жауаптар: B мен C" }) }).locator(".card");
  await expect(cols.nth(1).getByText("Толық жауап")).toBeVisible();
  await expect(cols.nth(0).getByText("Ішінара жауап").first()).toBeVisible(); // B misses the second part here
  await expect(cols.nth(0).getByText("Ішінара жауап: расталған бөліктер сақталды")).toBeVisible();
  await noHorizontalOverflow(page);
});

test("C trial: exclude one and then two context chunks, found list unchanged", async ({ page }, testInfo) => {
  await page.goto("./#/lab");
  await page.getByLabel("Сұрақ мәтіні (кез келген)").fill(QUESTIONS.marriage);
  await page.getByRole("button", { name: "C сынағын бастау" }).click();
  await expect(page.getByRole("heading", { name: /Табылғандар \(бекітілген/ })).toBeVisible();
  await expect(page.getByText("Жаңа есептеу", { exact: true })).toBeVisible();
  await expect(page.getByText(/Модельге берілген нақты мәтін: \d+ үзінді/).first()).toBeVisible();

  // Exclude the surname basis: the presence conclusion must stay supported.
  await page.getByRole("button", { name: "DEMO:4" }).click(); // all context chunks of that article
  await expect(page.getByRole("button", { name: "DEMO:4" })).toHaveAttribute("aria-pressed", "true");
  const preview = page.getByRole("region", { name: "Қай тұжырымның сілтемесі алынады?" });
  await expect(preview.locator('[data-impact="removed"]')).toHaveCount(1);
  await expect(preview.locator('[data-impact="kept"]')).toHaveCount(1);
  await page.getByRole("button", { name: /Белгіленгендерсіз қайта жауап алу \(2\)/ }).click();
  const result = page.locator("article", { has: page.getByRole("heading", { name: "Алынғаннан кейінгі жауап" }) }).first();
  await expect(result.getByLabel("Тексерістер")).toBeVisible();
  await expect(result.getByRole("region", { name: "Қайта жауапта қолданылған негіздер" })).toContainText("негіз жетпейтінін");
  const download = page.waitForEvent("download");
  await result.getByRole("button", { name: "Сынақ хаттамасын сақтау (HTML)" }).click();
  const artifact = await download;
  expect(artifact.suggestedFilename()).toMatch(/^dalel-trial-.+\.html$/);
  const path = testInfo.outputPath("trial.html");
  await artifact.saveAs(path);
  const savedPage = await page.context().newPage();
  const { pathToFileURL } = await import("node:url");
  await savedPage.goto(pathToFileURL(path).href);
  await expect(savedPage.getByRole("heading", { level: 1 })).toHaveText("Дәлел · сынақ хаттамасы");
  await expect(savedPage.getByRole("heading", { name: "Алынғаннан кейінгі жауап" })).toBeVisible();
  await savedPage.locator('a[href^="#full-"]').first().click();
  await expect(savedPage.locator(":target")).toContainText("DEMO:");
  await savedPage.close();
  const checks = result.getByRole("list", { name: "Тексерістер" });
  await expect(checks.getByText("Иә")).toHaveCount(3);
  await expect(result.locator(".panel").nth(1)).toContainText("Ішінара жауап");
  await expect(result.locator(".panel").nth(1)).toContainText("Иә, неке екеуіңіздің тікелей қатысуыңызбен тіркеледі");
  await expect(result.locator(".panel").nth(1)).toContainText("Дерек жетіспейді");
  await expect(result.locator(".panel").nth(1).getByText("DEMO:4#0")).toHaveCount(0);

  await result.getByRole("button", {name: "Проекторға шығару"}).click();
  const projected = page.getByRole("dialog");
  await expect(projected).toBeVisible();
  await expect(projected).toContainText("Жаңа есептеу");
  await expect(projected.locator(".project-context")).toContainText("DEMO:4#0");
  await expect(projected.locator(".project-side").nth(1)).toContainText("Дерек жетіспейді");
  await page.keyboard.press("Escape");
  await expect(projected).toBeHidden();

  // The other side, and several chunks at once.
  await page.getByRole("button", { name: "Белгіні алу" }).click();
  await page.getByRole("button", { name: "DEMO:3" }).click();
  await page.getByRole("checkbox", { name: /DEMO:4#0/ }).check(); // one more chunk by hand
  await page.getByRole("button", { name: /Белгіленгендерсіз қайта жауап алу \(3\)/ }).click();
  const second = page.locator("article", { has: page.getByRole("heading", { name: "Алынғаннан кейінгі жауап" }) }).first();
  await expect(second.getByRole("list", { name: "Тексерістер" }).getByText("Иә")).toHaveCount(3);
  await expect(second.locator(".panel").nth(1)).toContainText("Негіз жеткіліксіз");

  const report = page.waitForEvent("download");
  await page.getByRole("button", { name: "Есепті жүктеу (JSON)" }).click();
  expect((await report).suggestedFilename()).toMatch(/^dalel-lab-.*\.json$/);
});

test("only chunks given to the generator can be excluded; the sent units are listed", async ({ page }) => {
  await page.goto("./#/lab");
  // The test double finds six chunks here and gives the first five to the generator.
  await page.getByLabel("Сұрақ мәтіні (кез келген)").fill("Ертең тіркеу. Мен келе алмаймын, некені өкілім арқылы тіркеуге бола ма?");
  await page.getByRole("button", { name: "C сынағын бастау" }).click();
  await expect(page.getByRole("heading", { name: "Табылғандар (бекітілген, 6)" })).toBeVisible();
  const notGiven = page.locator("fieldset li", { hasText: "Модельге берілмеді" });
  await expect(notGiven).toHaveCount(1);
  await expect(notGiven.getByRole("checkbox")).toBeDisabled();
  const sent = page.locator("details.sent-context").first();
  await sent.locator("summary").click();
  await expect(sent).toContainText("Модельге берілген нақты мәтін: 5 үзінді, 5 бірлік");
  await expect(sent.getByText("Сілтеме жасауға болады").first()).toBeVisible();
  await noHorizontalOverflow(page);
});

test("expired trial asks for a new one", async ({ page }) => {
  await page.goto("./#/lab");
  await page.getByLabel("Сұрақ мәтіні (кез келген)").fill(QUESTIONS.marriage);
  await page.getByRole("button", { name: "C сынағын бастау" }).click();
  await expect(page.getByRole("heading", { name: /Табылғандар/ })).toBeVisible();
  await scenario(page, { trialTtlMs: 0 });
  await page.locator("fieldset input[type=checkbox]").first().check();
  await page.getByRole("button", { name: /Белгіленгендерсіз қайта жауап алу/ }).click();
  await expect(page.locator('[data-error-kind="expired"]')).toContainText("Сынақтың мерзімі өтті");
  await scenario(page, { trialTtlMs: 600000 });
  await page.getByRole("button", { name: "Жаңа сынақ бастау" }).click();
  await expect(page.locator('[data-error-kind="expired"]')).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Табылғандар/ })).toBeVisible();
});

test("lab with the model down: search comparison works, trial shows a technical error", async ({ page }) => {
  await scenario(page, { model: "down", answerDelayMs: 50 });
  await page.goto("./#/lab");
  await page.getByLabel("Сұрақ мәтіні (кез келген)").fill(QUESTIONS.holiday);
  await page.getByRole("button", { name: "Іздеуді салыстыру (B/C)" }).click();
  await expect(page.locator("table").nth(1).locator("tbody tr").first()).toBeVisible();
  await page.getByRole("button", { name: "C сынағын бастау" }).click();
  await expect(page.locator('[data-error-kind="model"]')).toContainText("Техникалық қате");
});
