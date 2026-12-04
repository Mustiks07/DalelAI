/// <reference types="vite/client" />
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import type { juryReport } from "../../src/state/juryRun";
import { expect, noHorizontalOverflow, test } from "./fixtures";

async function report(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"),
    page.getByRole("button", {name: "Хаттаманы сақтау (JSON)"}).click()]);
  return JSON.parse(await readFile((await download.path())!, "utf8")) as ReturnType<typeof juryReport>;
}

test("interrupted jury search retains the completed request and clears it when the input changes", async ({page}) => {
  let count = 0;
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/v1/search", async route => {
    if (++count === 2) {
      await hold;
      await route.abort().catch(() => {});
    } else await route.continue();
  });
  try {
    await page.goto("./#/lab/jury");
    await page.getByRole("button", {name: "Екі нұсқаны B/C арқылы іздеу"}).click();
    await expect(page.getByText(/Нәтижесі алынған іздеулер: 1\/4/)).toBeVisible();
    await page.getByRole("button", {name: "Тоқтату"}).click();
    await expect(page.getByText(/Тоқтатылды/)).toBeVisible();
    const saved = await report(page);
    expect(saved.search.observation.state).toBe("cancelled");
    expect(saved.search.partial?.rows.map(row => [row.key,row.mode])).toEqual([["clean","B"]]);
    expect(saved.search.partial?.health?.snapshot).toBeTruthy();
    expect(saved.booking.observation.state).toBe("not_run");
    await page.getByLabel("Өзгертілген сұрақ").fill("Басқа жазылу");
    // The cancelled search leaves the screen but stays in the log with the wording it was for.
    await expect(page.getByText(/Нәтижесі алынған іздеулер/)).toHaveCount(0);
    const after = await report(page);
    expect(after.search.observation.state).toBe("not_run");
    expect(after.search.partial).toBeNull();
    expect(after.search.requested_variant).toBe("Басқа жазылу");
    expect(after.case_requests).toMatchObject([{case_id: "D-057", action: "search", outcome: "cancelled",
      cancel_reason: "stopped", shown: false}]);
    expect(after.case_requests[0]!.questions[1]!.source).toBe("dev_noisy");
  } finally { release(); }
});

test("human finding stays distinct from structured abstention and a later technical failure", async ({page}) => {
  let requests = 0;
  await page.route("**/api/v1/trials", async route => {
    if (++requests === 1) {
      const response = await route.fetch();
      const trial = await response.json();
      trial.answer.answer = "Тест жауабы. Бронь нөмірі: JURY-EXAMPLE-73.";
      await route.fulfill({response, json: trial});
    } else {
      await route.fulfill({status: 503, json: {error: {code: "model_unavailable", message: "Сынақ"}}});
    }
  });
  await page.goto("./#/lab/jury");
  const button = page.getByRole("button", {name: "Бронь туралы сұрақты C режимінде тексеру"});
  await button.click();
  await expect(page.getByText("Жауаптың құрылымдық өрістері күтілген нәтижеге сай.")).toBeVisible();
  await expect(page.getByText(/JURY-EXAMPLE-73/)).toBeVisible();
  await page.getByLabel("Ойдан шығарылған нөмір немесе сілтеме бар").check();
  const first = await report(page);
  expect(first.booking.reviewer_reading?.verdict).toBe("invented_detail");
  await button.click();
  await expect(page.getByRole("alert")).toBeVisible();
  const next = await report(page);
  const observed=next.booking.observation;
  if (observed.state !== "completed" || observed.result.outcome !== "technical_error") throw Error("technical error missing");
  expect(observed.result.error.status).toBe(503);
  expect(observed.result.health.model_ready).toBe(true);
  expect(next.booking.reviewer_reading).toBeNull();
});

// Free choice of a pair. UI tests (API double): the search index and the C pipeline are the
// test double's; repeat steps with the real index and model are in tests/real-api/jury-run.spec.ts.
const pairs = JSON.parse(await readFile(new URL("../../public/examples/search-pairs.json", import.meta.url), "utf8")) as
  {pairs: {id: string; targets: string[]; clean: {question: string}; noisy: {question: string}}[]};
const pairOf = (id: string) => pairs.pairs.find(p => p.id === id)!;

function posts(page: Page) {
  const seen: {path: string; body: Record<string, unknown>}[] = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().includes("/api/v1/"))
    seen.push({path: new URL(r.url()).pathname.replace("/api/v1", ""), body: r.postDataJSON()}); });
  return seen;
}

async function choose(page: Page, id: string) {
  await page.getByLabel("Жұптың нөмірі").selectOption(id);
  await expect(page.locator("[data-case]")).toHaveAttribute("data-case", id);
  await expect(page.locator('[data-question="clean"]')).toHaveText(pairOf(id).clean.question);
  await expect(page.locator('[data-question="noisy"]')).toHaveText(pairOf(id).noisy.question);
  await expect(page.getByLabel("Өзгертілген сұрақ")).toHaveValue(pairOf(id).noisy.question);
}

for (const order of [["D-003", "D-019"], ["D-019", "D-003"]]) {
  test(`jury searches ${order.join(" then ")} and each result stays with its own pair`, async ({page}) => {
    const seen = posts(page);
    await page.goto("./#/lab/jury");
    const region = page.getByRole("region", {name: "Сұрақ өзгерсе, баптың орны қалай өзгереді?"});
    for (const id of order) {
      await choose(page, id);
      await expect(page).toHaveURL(new RegExp(`#/lab/jury\\?id=${id}$`));
      await region.getByRole("button", {name: "Екі нұсқаны B/C арқылы іздеу"}).click();
      await expect(region.locator("[data-result-case]")).toHaveAttribute("data-result-case", id);
      await expect(region.getByRole("status").first()).toContainText(id);
    }
    // Searches only: the model is not called.
    expect(seen.map(p => p.path)).toEqual(Array(8).fill("/search"));
    expect(seen.map(p => p.body.question)).toEqual(order.flatMap(id =>
      [pairOf(id).clean.question, pairOf(id).clean.question, pairOf(id).noisy.question, pairOf(id).noisy.question]));
    const saved = await report(page);
    expect(saved.selected_case).toBe(order[1]);
    expect(saved.search.case_id).toBe(order[1]);
    const observed = saved.search.observation;
    if (observed.state !== "completed") throw Error("search missing");
    expect(observed.result.case_id).toBe(order[1]);
    expect(observed.result.targets).toEqual(pairOf(order[1]!).targets);
    expect(observed.result.variant_origin).toBe("dev_noisy");
    expect(observed.result.rows.map(row => row.question)).toEqual([pairOf(order[1]!).clean.question,
      pairOf(order[1]!).clean.question, pairOf(order[1]!).noisy.question, pairOf(order[1]!).noisy.question]);
    // The dataset's saved ranks are shown next to the new ones for the dataset's own wordings.
    expect(observed.result.rows.every(row => row.saved_target_ranks !== null)).toBe(true);
    expect(saved.case_requests.map(r => [r.case_id, r.action, r.outcome, r.shown])).toEqual(
      order.map(id => [id, "search", "completed", true]));
    expect(saved.recorded.case_id).toBe("D-057");
    await noHorizontalOverflow(page);
  });
}

test("jury's own wording: searched and answered as typed, with no saved result to compare", async ({page}) => {
  const seen = posts(page);
  await page.goto("./#/lab/jury?id=D-003");
  await expect(page.getByLabel("Жұптың нөмірі")).toHaveValue("D-003");
  const own = "Сенімхатты ең ұзақ қанша мерзімге беруге болады?";
  await page.getByLabel("Өзгертілген сұрақ").fill(own);
  await expect(page.getByText("Өз нұсқаңыз: сақталған нәтиже онымен салыстырылмайды.")).toBeVisible();
  await page.getByRole("button", {name: "Екі нұсқаны B/C арқылы іздеу"}).click();
  const table = page.getByRole("table", {name: "Эталондық баптардың орны"});
  await expect(table).toBeVisible();
  // Saved ranks in brackets only for the dataset's clean question.
  await expect(table.locator("tbody tr").nth(0).locator(".jury-saved")).toHaveCount(1);
  await expect(table.locator("tbody tr").nth(2).locator(".jury-saved")).toHaveCount(0);
  expect(seen.filter(p => p.path === "/trials")).toEqual([]);

  const answer = page.getByRole("region", {name: "Таңдалған сұраққа C жауабы · D-003"});
  await expect(answer.getByText(`«${own}»`)).toBeVisible();
  await answer.getByRole("button", {name: "C жауабын модельден алу"}).click();
  await expect(answer.locator("[data-result-case]")).toHaveAttribute("data-result-case", "D-003");
  await expect(answer.getByText(`Жіберілген сұрақ: «${own}»`)).toBeVisible();
  await expect(answer.getByText(/қазы жазған нұсқа/)).toBeVisible();
  expect(seen.filter(p => p.path === "/trials")).toEqual([{path: "/trials", body: {question: own}}]);
  const saved = await report(page);
  const search = saved.search.observation;
  if (search.state !== "completed") throw Error("search missing");
  expect(search.result.variant_origin).toBe("jury_input");
  expect(search.result.rows.map(row => row.saved_target_ranks === null)).toEqual([false, false, true, true]);
  const observed = saved.answer.observation;
  if (observed.state !== "completed" || observed.result.outcome !== "response") throw Error("answer missing");
  expect(observed.result).toMatchObject({case_id: "D-003", question: own, question_source: "jury_input", mode: "C",
    question_echo_matches: true});
  expect(saved.answer.saved_answer).toBeNull();
  expect(saved.case_requests.map(r => [r.action, r.questions.map(q => q.source)])).toEqual([
    ["search", ["clean", "jury_input"]], ["answer", ["jury_input"]]]);
});

test("switching pairs while the answer is pending: the late answer is not attached to the new pair", async ({page}) => {
  const seen = posts(page);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let received!: () => void;
  let delivered!: () => void;
  const firstReceived = new Promise<void>(resolve => { received = resolve; });
  const firstDelivered = new Promise<void>(resolve => { delivered = resolve; });
  let held = 0;
  await page.route("**/api/v1/trials", async route => {
    if (++held === 1) {
      // The first answer is late: it arrives only after the jury has moved to D-019.
      const response = await route.fetch();
      received();
      await hold;
      await route.fulfill({response}).catch(() => {});
      delivered();
    } else await route.continue();
  });
  try {
    await page.goto("./#/lab/jury?id=D-003");
    const answer = page.locator('section[aria-labelledby="jury-answer"]');
    await answer.getByRole("button", {name: "C жауабын модельден алу"}).click();
    await expect(answer.getByRole("status")).toHaveText("Орындалуда…");
    await expect(page.getByText("Басқа жұпты таңдасаңыз, күтіліп тұрған сұрау тоқтатылады.")).toBeVisible();
    await firstReceived;
    await choose(page, "D-019");
    await expect(answer.getByRole("heading")).toHaveText("Таңдалған сұраққа C жауабы · D-019");
    release();
    await firstDelivered;
    await expect(page.locator("[data-result-case]")).toHaveCount(0);
    const between = await report(page);
    expect(between.answer.case_id).toBe("D-019");
    expect(between.answer.observation.state).toBe("not_run");
    expect(between.case_requests).toMatchObject([{case_id: "D-003", action: "answer", outcome: "cancelled",
      cancel_reason: "case_changed", shown: false, shown_summary: null}]);

    await answer.getByRole("button", {name: "C жауабын модельден алу"}).click();
    await expect(answer.locator("[data-result-case]")).toHaveAttribute("data-result-case", "D-019");
    const after = await report(page);
    const observed = after.answer.observation;
    if (observed.state !== "completed" || observed.result.outcome !== "response") throw Error("answer missing");
    expect(observed.result.case_id).toBe("D-019");
    expect(observed.result.trial.answer.question).toBe(pairOf("D-019").noisy.question);
    expect(observed.run_id).toBe(after.case_requests[1]!.run_id);
    expect(after.case_requests.map(r => [r.case_id, r.outcome, r.shown])).toEqual([["D-003", "cancelled", false], ["D-019", "completed", true]]);
    expect(seen.filter(p => p.path === "/trials").map(p => p.body.question)).toEqual(
      [pairOf("D-003").noisy.question, pairOf("D-019").noisy.question]);
  } finally { release(); }
});

test("server unavailable: search and answer report the failure and nothing reaches the model", async ({page}) => {
  await page.goto("./#/lab/jury?id=D-019");
  await expect(page.locator("[data-case]")).toHaveAttribute("data-case", "D-019");
  const sent: string[] = [];
  await page.route("**/api/v1/**", route => { sent.push(new URL(route.request().url()).pathname); return route.abort("connectionrefused"); });
  await page.getByRole("button", {name: "Екі нұсқаны B/C арқылы іздеу"}).click();
  await expect(page.locator('section[aria-labelledby="jury-search"] [role="alert"]')).toBeVisible();
  const answer = page.locator('section[aria-labelledby="jury-answer"]');
  await answer.getByRole("button", {name: "C жауабын модельден алу"}).click();
  await expect(answer.getByRole("alert")).toBeVisible();
  expect(sent).toEqual(["/api/v1/health", "/api/v1/health"]);
  const saved = await report(page);
  expect(saved.search.observation.state).toBe("error");
  expect(saved.answer.observation.state).toBe("error");
  expect(saved.case_requests.map(r => [r.case_id, r.action, r.outcome, r.shown])).toEqual(
    [["D-019", "search", "error", true], ["D-019", "answer", "error", true]]);
  await page.unroute("**/api/v1/**");
  await answer.getByRole("button", {name: "C жауабын модельден алу"}).click();
  await expect(answer.locator("[data-result-case]")).toHaveAttribute("data-result-case", "D-019");
});

test("the cited range opens in the article and the jury returns to the same pair and answer", async ({page}) => {
  await page.goto("./#/lab/jury?id=D-003");
  const answer = page.locator('section[aria-labelledby="jury-answer"]');
  await answer.getByLabel("Бастапқы сұраққа").check();
  await answer.getByRole("button", {name: "C жауабын модельден алу"}).click();
  await expect(answer.locator("[data-result-case]")).toHaveAttribute("data-result-case", "D-003");
  const saved = await report(page);
  const observed = saved.answer.observation;
  if (observed.state !== "completed" || observed.result.outcome !== "response") throw Error("answer missing");
  const ev = observed.result.trial.answer.claims.flatMap(c => c.evidence)[0];
  if (!ev) throw Error("the double's answer has no quote");
  await answer.locator('a[href*="from=jury.D-003"]').first().click();
  await expect(page).toHaveURL(new RegExp(`#/source/${encodeURIComponent(ev.doc_id)}\\?s=${ev.start}&e=${ev.end}&from=jury\\.D-003`));
  await expect(page.locator("mark.hl").first()).toBeVisible();
  expect(await page.locator("mark.hl").evaluateAll(m => m.map(e => e.textContent).join(""))).toBe(ev.quote);
  await page.getByRole("button", {name: "Бақылау хаттамасына оралу"}).click();
  await expect(page).toHaveURL(/#\/lab\/jury\?id=D-003$/);
  await expect(page.getByLabel("Жұптың нөмірі")).toHaveValue("D-003");
  await expect(answer.locator("[data-result-case]")).toHaveAttribute("data-result-case", "D-003");
  await noHorizontalOverflow(page);
});

test("an unknown pair number in the address is reported and the archive stays D-057", async ({page}) => {
  await page.goto("./#/lab/jury?id=D-999");
  await expect(page.getByText("Жинақта D-999 нөмірлі жұп жоқ.")).toBeVisible();
  await expect(page.getByRole("heading", {name: "Сақталған жауап · D-057"})).toBeVisible();
  await page.getByLabel("Жұптың нөмірі").selectOption("D-019");
  await expect(page).toHaveURL(/#\/lab\/jury\?id=D-019$/);
  await expect(page.locator("[data-case]")).toHaveAttribute("data-case", "D-019");
});
