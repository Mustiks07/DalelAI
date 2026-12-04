import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, noHorizontalOverflow, test } from "./fixtures";

test("four recorded trials expose the retained search, exact citations and manual review", async ({ page }) => {
  const generation: string[] = [];
  page.on("request", r => { if (r.method() === "POST") generation.push(r.url()); });
  await page.goto("./#/lab");
  await page.getByRole("link",{name:"Екі сұрақ, төрт сынақ",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Екі сұрақ, төрт сынақ"})).toBeVisible();
  await page.getByRole("link", {name:"Түзетуге дейін", exact:true}).click();
  const stats = page.getByRole("region",{name:"Төрт жазбаны бағалау"});
  for (const val of ["4/4","3/4","1/2"]) await expect(stats.getByText(val,{exact:true})).toBeVisible();
  for (const [id,name,removed,status] of [
    ["holiday","Мереке күнгі жұмыс","K1500000414:109#0","partial"],
    ["marriage","Некені тіркеу","K1100000518:31#0","complete"],
  ] as const) {
    await page.getByRole("link",{name,exact:true}).click();
    await expect(page.getByText("Іздеу нәтижесі өзгермеді · 10/10 үзінді")).toBeVisible();
    await expect(page.locator(".four-check code")).toHaveText(removed);
    const full=page.getByRole("article",{name:"Толық контекст"});
    const reduced=page.getByRole("article",{name:"Қысқартылған контекст"});
    await expect(reduced.getByText(status,{exact:true})).toBeVisible();
    await full.getByText(/Модельге берілген үзінділер/).click();
    await reduced.getByText(/Модельге берілген үзінділер/).click();
    await expect(full.locator(".four-list code").filter({hasText:removed})).toHaveCount(1);
    await expect(reduced.locator(".four-list code").filter({hasText:removed})).toHaveCount(0);
    await page.getByText("Алғашқы бес нәтиже және толық іздеу тізімі").click();
    await expect(page.locator(".four-ranked").first().locator("li")).toHaveCount(5);
    await expect(page.locator(".four-ranked").first().getByText(removed,{exact:true})).toBeVisible();
    await noHorizontalOverflow(page);
    for (const mode of ["full","reduced"] as const) {
      const panel=mode==="full"?full:reduced;
      const [download]=await Promise.all([page.waitForEvent("download"),panel.getByRole("link",{name:mode+".json"}).click()]);
      expect(download.suggestedFilename()).toBe("5c91326-"+id+"-"+mode+".json");
      const bytes: Buffer[]=[];
      for await (const chunk of (await download.createReadStream())!) bytes.push(Buffer.from(chunk));
      const raw=Buffer.concat(bytes);
      expect(raw.equals(await readFile("../docs/evaluation/observations/two-source-5c91326/"+id+"/"+mode+".json"))).toBe(true);
      const response=await page.request.get((await page.getByRole("link",{name:"Деректерді тексеру (JSON)"}).getAttribute("href"))!);
      const verify=await response.json();
      expect(createHash("sha256").update(raw).digest("hex")).toBe(verify[id][mode].sha256);
      const item=JSON.parse(raw.toString("utf8"));
      const evidence=item.answer.claims.flatMap((c:{ evidence: {doc_id:string;start:number;end:number}[] })=>c.evidence);
      const links=panel.locator(".four-quote > a");
      await expect(links).toHaveCount(evidence.length);
      for (let i=0;i<evidence.length;i++) {
        const e=evidence[i], dest=await links.nth(i).getAttribute("href");
        expect(dest).toContain(encodeURIComponent(e.doc_id));
        expect(dest).toContain("s="+e.start+"&e="+e.end);
      }
    }
    if (id==="marriage") {
      await expect(full.getByText(/тіркеу орнын тым қатаң/)).toBeVisible();
      await expect(reduced.getByText(/ауыр науқастануды тегін сақтау құқығымен қате/)).toBeVisible();
    }
  }
  expect(generation).toEqual([]);
});

test("an altered archive file cannot be presented as the recorded series", async ({page}) => {
  await page.goto("./#/lab/four-trials?series=before&case=holiday");
  const panel = page.getByRole("article", {name: "Толық контекст"});
  const source = (await panel.getByRole("link", {name: "full.json"}).getAttribute("href"))!;
  const absolute = new URL(source, page.url()).href;
  await page.route(absolute, async route => {
    const response = await route.fetch();
    const bytes = await response.body();
    await route.fulfill({response, body: Buffer.concat([bytes,Buffer.from(" ")])});
  });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("SHA-256");
  await expect(page.getByRole("article", {name:"Толық контекст"})).toHaveCount(0);
  await page.unroute(absolute);
  await page.getByRole("button", {name: "Қайта ашу"}).click();
  await expect(panel).toBeVisible();
});

test("the latest four original HTTP responses open by default and retain their series on navigation", async ({page}) => {
  const publications: string[] = [];
  page.on("request", req => { if (req.method() === "POST") publications.push(req.url()); });
  await page.goto("./#/lab/four-trials");
  await expect(page.getByRole("link", {name: "Түзетуден кейін", exact:true})).toHaveAttribute("aria-current", "page");
  const scores = page.getByRole("region", {name:"Төрт жазбаны бағалау"});
  await expect(scores.locator("strong")).toHaveText(["4/4","4/4","2/2"]);
  const series = "../docs/evaluation/observations/two-source-222d18a/";
  const verified = JSON.parse(await readFile(series+"verification.json","utf8"));
  for (const [key, title] of [["holiday","Мереке күнгі жұмыс"], ["marriage","Некені тіркеу"]] as const) {
    await page.getByRole("link", {name: title, exact: true}).click();
    await expect(page).toHaveURL(new RegExp("series=after.*case="+key));
    await expect(page.getByText("Іздеу нәтижесі өзгермеді · 10/10 үзінді")).toBeVisible();
    for (const [kind, label] of [["full","Толық контекст"], ["reduced","Қысқартылған контекст"]] as const) {
      const panel = page.getByRole("article", {name: label});
      const link = panel.getByRole("link", {name:kind+".json"});
      const bytes = await (await page.request.get((await link.getAttribute("href"))!)).body();
      expect(bytes.equals(await readFile(series+key+"/"+kind+".json"))).toBe(true);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(verified[key][kind].sha256);
      await expect(link).toHaveAttribute("download", "222d18a-"+key+"-"+kind+".json");
      await expect(panel).toContainText(verified[key][kind].status);
    }
    const reverse=page.getByText("Бірінші бөліктің негізін алып тастаған қосымша сынақ · 0/2");
    await reverse.click();
    const opposite=page.getByRole("link",{name:"Таңдалған сұрақтың кері сынағы (JSON)"});
    const oppositeBytes=await (await page.request.get((await opposite.getAttribute("href"))!)).body();
    expect(oppositeBytes.equals(await readFile(series+key+"/reverse.json"))).toBe(true);
    await reverse.click();
    await noHorizontalOverflow(page);
  }
  const before=page.getByRole("link",{name:"Түзетуге дейін",exact:true});
  await before.click();
  await expect(before).toHaveAttribute("aria-current","page");
  await expect(page.getByText(/қосымша сынақ · 0\/2/)).toHaveCount(0);
  await expect(page.getByRole("heading",{name:"Некені тіркеу",exact:true})).toBeVisible();
  await expect(page.locator(".four-review").last()).toContainText("қате");
  await page.getByRole("link",{name:"Түзетуден кейін",exact:true}).click();
  await expect(page).toHaveURL(/series=after.*case=marriage/);
  const review=await page.getByRole("link",{name:"Толық сараптау есебі (Markdown, RU)"}).getAttribute("href");
  expect((await (await page.request.get(review!)).body()).equals(
    await readFile("../docs/evaluation/observations/CLAIM_SCOPE_REVIEW.md"))).toBe(true);
  expect(publications).toEqual([]);
});
test("a resident can compare both actual wordings and send the chosen question as a new case", async ({page}) => {
  for (const [id, title, oldPath, newPath] of [
    ["marriage", "Ересектің тегі мен баланың тегі", "two-source-c319f03/extra-m2/full", "adult-surname-0535fb8/response"],
    ["holiday", "Демалыс күні және жеке билет нөмірі", "mixed-record-f25e619/response", "mixed-record-179aaad/response"],
  ]) {
    await page.goto("./#/lab/four-trials?case=" + id);
    await page.getByText(title!, {exact: true}).click();
    const panel = page.locator("details").filter({has: page.getByText(title!, {exact: true})});
    const question = (await panel.locator("blockquote").innerText()).trim();
    for (const [label, file] of [["Алғашқы жауап (JSON)", oldPath], ["Қайта тексерілген жауап (JSON)", newPath]]) {
      const url = await panel.getByRole("link", {name: label!, exact:true}).getAttribute("href");
      const bytes = await (await page.request.get(url!)).body();
      expect(bytes.equals(await readFile("../docs/evaluation/observations/" + file + ".json"))).toBe(true);
      expect(JSON.parse(bytes.toString("utf8")).answer.question).toBe(question);
    }
    // A new case is the resident screen: it asks the resident route (shared contract, mode C).
    const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/v1/resident/answers"));
    await panel.getByRole("button", {name: "Осы сұрақты жергілікті модельге қою"}).click();
    expect((await request).postDataJSON()).toEqual({question, mode: "C"});
    await expect(page).toHaveURL(/#\/case\//);
  }
});
