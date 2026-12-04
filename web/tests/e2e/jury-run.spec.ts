/// <reference types="vite/client" />
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import type { juryReport } from "../../src/state/juryRun";
import { expect, test } from "./fixtures";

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
    await expect(page.getByRole("button", {name: "Хаттаманы сақтау (JSON)"})).toBeDisabled();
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
