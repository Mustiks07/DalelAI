import { createHash } from "node:crypto";
import { expect, noHorizontalOverflow, test } from "./fixtures";

test("four recorded trials expose the retained search, exact citations and manual review", async ({ page }) => {
  const generation: string[] = [];
  page.on("request", r => { if (r.method() === "POST") generation.push(r.url()); });
  await page.goto("./#/lab");
  await page.getByRole("link",{name:"Екі сұрақ, төрт сынақ",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Екі сұрақ, төрт сынақ"})).toBeVisible();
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
      expect(download.suggestedFilename()).toBe(id+"-"+mode+".json");
      const bytes: Buffer[]=[];
      for await (const chunk of (await download.createReadStream())!) bytes.push(Buffer.from(chunk));
      const raw=Buffer.concat(bytes);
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
