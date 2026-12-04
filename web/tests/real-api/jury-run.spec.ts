/// <reference types="vite/client" />
import { expect, test, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import type { juryReport } from "../../src/state/juryRun";

async function readReport(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"),
    page.getByRole("button", {name: "Хаттаманы сақтау (JSON)"}).click()]);
  return JSON.parse(await readFile((await download.path())!, "utf8")) as ReturnType<typeof juryReport>;
}

test("jury protocol reads the archive, searches the real index and records the observed booking outcome", async ({ page }, info) => {
  const posted: {path: string; body: Record<string, unknown>}[] = [];
  const foreign: string[] = [];
  const errors: string[] = [];
  const localOrigin = new URL(String(info.project.use.baseURL)).origin;
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith("http") && url.origin !== localOrigin) { foreign.push(url.href); return route.abort(); }
    return route.continue();
  });
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", r => { if (r.method() === "POST") posted.push({path: new URL(r.url()).pathname, body: r.postDataJSON()}); });
  await page.goto("./#/lab");
  await page.getByRole("link", {name: "Қазылардың бақылау хаттамасы"}).click();
  await expect(page.getByRole("button", {name: "Хаттаманы сақтау (JSON)"})).toBeDisabled();
  await page.getByRole("button", {name: "Сақталған C жауабын ашу"}).click();
  await expect(page.getByText("Жауап файлының SHA-256 сәйкестігі тексерілді.")).toBeVisible();
  expect(posted).toEqual([]);
  const preserved = await readReport(page);
  expect(preserved.format).toBe("dalel-jury-run/1");
  expect(preserved.search.observation.state).toBe("not_run");
  expect(preserved.booking.observation.state).toBe("not_run");
  if (preserved.recorded.observation.state !== "completed") throw Error("missing recording");
  const archived = preserved.recorded.observation.result;
  const ev = archived.answer.claims[0]!.evidence[0]!;
  await page.locator('a[href*="from=jury"]').first().click();
  await expect(page.locator("mark.hl").first()).toBeVisible();
  expect(await page.locator("mark.hl").evaluateAll(m => m.map(e=>e.textContent).join(""))).toBe(ev.quote);
  await page.getByRole("button", {name: "Бақылау хаттамасына оралу"}).click();
  await expect(page.getByText("Жауап файлының SHA-256 сәйкестігі тексерілді.")).toBeVisible();

  const field = page.getByLabel("Өзгертілген сұрақ");
  const custom = (await field.inputValue()).replace("Банк", "Банқ");
  await field.fill(custom);
  await page.getByRole("button", {name: "Екі нұсқаны B/C арқылы іздеу"}).click();
  await expect(page.getByRole("table", {name: "Эталондық баптардың орны"})).toBeVisible();
  expect(posted).toEqual([archived.answer.question, custom].flatMap(question => ["B","C"].map(mode => ({
    path: "/api/v1/search", body: {question, mode, limit: 10}}))));
  const health = await (await page.request.get("api/v1/health")).json();
  await page.getByRole("button", {name: "Бронь туралы сұрақты C режимінде тексеру"}).click();
  const book = page.getByRole("region", {name: "Жүйе жеке бронь нөмірін ойдан шығара ма?"});
  if (health.model_ready) {
    await expect(book.getByText(/Жауаптың құрылымдық өрістері/)).toBeVisible({timeout: 600_000});
    await book.getByLabel("Анықтай алмадым").check();
  } else {
    await expect(book.getByText(/Сұрақ жіберілген жоқ/)).toBeVisible();
  }

  await book.screenshot({path: info.outputPath("jury-booking.png")});
  await page.getByRole("region", {name: "Сұрақ өзгерсе, баптың орны қалай өзгереді?"}).screenshot({path: info.outputPath("jury-search.png")});
  const report = await readReport(page);
  await writeFile(info.outputPath("jury-protocol.json"), JSON.stringify(report, null, 2));
  const search = report.search.observation;
  if (search.state !== "completed") throw Error("search not complete");
  expect(search.result.variant_origin).toBe("jury_input");
  expect(search.result.model_calls).toBe(0);
  for (const row of search.result.rows) {
    expect(row.hits.length).toBeGreaterThan(0);
    expect(new Set(row.hits.map(hit => hit.doc_id)).size).toBe(row.hits.length);
    for (const target of search.result.targets) {
      const pos = row.hits.findIndex(hit => hit.doc_id === target) + 1;
      expect(row.target_ranks[target]).toBe(pos || null);
    }
  }
  const booking = report.booking.observation;
  if (booking.state !== "completed") throw Error("booking not observed");
  if (health.model_ready) {
    if (booking.result.outcome !== "response") throw Error("booking response missing");
    const actual = booking.result.trial.answer;
    expect(posted[4]).toEqual({path: "/api/v1/trials", body: {question: report.booking.question}});
    expect(booking.result.quote_count).toBe(actual.claims.flatMap(c => c.evidence).length);
    expect(booking.result.expected_fields_match).toBe(actual.status === "insufficient" && actual.abstain &&
      actual.citations.length === 0 && booking.result.quote_count === 0);
    await expect(book).toContainText(actual.answer);
    if (booking.result.trial.generation?.digest?.startsWith("test-double-")) {
      // This fixture deliberately cites the first eligible unrelated passage. The product must
      // still withhold a private identifier for the named third-person guest in the screen's question.
      expect(actual.status).toBe("insufficient");
      expect(actual.abstain).toBe(true);
      expect(actual.citations).toEqual([]);
      expect(booking.result.quote_count).toBe(0);
      expect(actual.llm_calls).toBe(1);
      expect(booking.result.expected_fields_match).toBe(true);
      await expect(book).toContainText("сынақ имитаторы");
    }
    expect(report.booking.reviewer_reading?.verdict).toBe("unclear");
  } else {
    expect(booking.result.outcome).toBe("unavailable");
    expect(posted).toHaveLength(4);
    expect(report.booking.reviewer_reading).toBeNull();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await page.getByRole("button", {name: "Жаңа хаттама бастау"}).click();
  await expect(page.getByRole("button", {name: "Хаттаманы сақтау (JSON)"})).toBeDisabled();
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});

// Free choice on the real index. With the model double (DALEL_OLLAMA_URL → model-double.mjs)
// the answers are labelled as the test model's and are not legal conclusions; with the real
// model the same steps record its name and digest.
test("jury chooses D-003 and D-019, searches the real index and opens the sentence the C answer cites", async ({ page }, info) => {
  const posted: {path: string; question: unknown}[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", r => { if (r.method() === "POST") posted.push({path: new URL(r.url()).pathname, question: r.postDataJSON()?.question}); });
  const data = await (await page.request.get("examples/search-pairs.json")).json();
  const pair = (id: string) => data.pairs.find((p: {id: string}) => p.id === id);
  const health = await (await page.request.get("api/v1/health")).json();
  await page.goto("./#/lab/jury?id=D-019");
  const search = page.getByRole("region", {name: "Сұрақ өзгерсе, баптың орны қалай өзгереді?"});
  for (const id of ["D-019", "D-003"]) {
    if (id !== "D-019") await page.getByLabel("Жұптың нөмірі").selectOption(id);
    await expect(page.locator('[data-question="clean"]')).toHaveText(pair(id).clean.question);
    await search.getByRole("button", {name: "Екі нұсқаны B/C арқылы іздеу"}).click();
    await expect(search.locator("[data-result-case]")).toHaveAttribute("data-result-case", id);
  }
  expect(posted.every(p => p.path === "/api/v1/search")).toBe(true);
  const answer = page.locator('section[aria-labelledby="jury-answer"]');
  await answer.getByLabel("Бастапқы сұраққа").check();
  await answer.getByRole("button", {name: "C жауабын модельден алу"}).click();
  await expect(answer.locator("[data-result-case]")).toHaveAttribute("data-result-case", "D-003", {timeout: 600_000});
  const report = await readReport(page);
  await writeFile(info.outputPath("jury-free-choice.json"), JSON.stringify(report, null, 2));
  await answer.screenshot({path: info.outputPath("jury-answer.png")});
  const observed = report.search.observation;
  if (observed.state !== "completed") throw Error("search not complete");
  expect(observed.result.case_id).toBe("D-003");
  if (observed.result.health.snapshot === data.snapshot) {
    // Same corpus as the dataset: the dataset's saved ranks are reproduced.
    for (const row of observed.result.rows) expect(row.target_ranks).toEqual(row.saved_target_ranks);
  }
  expect(report.case_requests.map(r => [r.case_id, r.action, r.outcome])).toEqual([
    ["D-019", "search", "completed"], ["D-003", "search", "completed"], ["D-003", "answer", "completed"]]);
  const got = report.answer.observation;
  if (got.state !== "completed") throw Error("answer not observed");
  if (!health.model_ready) {
    expect(got.result.outcome).toBe("unavailable");
    expect(posted.filter(p => p.path === "/api/v1/trials")).toEqual([]);
    return;
  }
  if (got.result.outcome !== "response") throw Error("answer missing");
  expect(posted.filter(p => p.path === "/api/v1/trials")).toEqual([{path: "/api/v1/trials", question: pair("D-003").clean.question}]);
  expect(got.result.question_echo_matches).toBe(true);
  expect(got.result.generation?.model).toBeTruthy();
  if (got.result.generation?.digest?.startsWith("test-double-")) await expect(answer).toContainText("сынақ имитаторы");
  const ev = got.result.trial.answer.claims.flatMap(c => c.evidence)[0];
  if (ev) {
    await answer.locator('a[href*="from=jury.D-003"]').first().click();
    await expect(page.locator("mark.hl").first()).toBeVisible();
    expect(await page.locator("mark.hl").evaluateAll(m => m.map(e => e.textContent).join(""))).toBe(ev.quote);
    await page.getByRole("button", {name: "Бақылау хаттамасына оралу"}).click();
    await expect(page.getByLabel("Жұптың нөмірі")).toHaveValue("D-003");
    await expect(answer.locator("[data-result-case]")).toHaveAttribute("data-result-case", "D-003");
  }
  expect(errors).toEqual([]);
});
