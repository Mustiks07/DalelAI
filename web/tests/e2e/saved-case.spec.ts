import { expect, noHorizontalOverflow, test } from "./fixtures";

test("archived response opens the resident case and letter without a generation request", async ({ page }) => {
  const generated: string[] = [];
  page.on("request", req => { if (req.method() === "POST") generated.push(req.url()); });
  await page.goto("./#/lab");
  await page.getByRole("button", { name: "Сақталған жауапты іс ретінде ашу" }).click();
  await expect(page.getByText("Сақталған анықтама", {exact: true})).toBeVisible();
  await expect(page.locator("article.claim")).toHaveCount(2);
  await page.getByRole("link", {name: "Өтініш жобасын әзірлеу"}).filter({visible:true}).first().click();
  await expect(page.getByLabel("Кімге", {exact:true})).toHaveValue("");
  expect(generated).toEqual([]);
  await noHorizontalOverflow(page);
});
