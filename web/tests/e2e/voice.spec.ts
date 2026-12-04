import { expect, noHorizontalOverflow, test } from "./fixtures";

test.use({launchOptions: {args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]}});
const status = {ready: true, model: "vosk-model-small-kz-0.42", language: "kk", max_seconds: 60, sample_rate_hz: 16000};
const question = "Әрқайсымыз өз тегімізді сақтай аламыз ба?";

test("records actual browser audio as mono 16 kHz WAV and appends editable Kazakh text", async ({page, context}) => {
  await context.grantPermissions(["microphone"]);
  await page.route("**/api/v1/voice/status", route => route.fulfill({json: {...status, max_seconds: 2}}));
  let audio: Buffer | undefined;
  let mime = "";
  let asks = 0;
  page.on("request", r => { if (r.url().endsWith("/answers")) asks++; });
  await page.route("**/api/v1/voice/transcribe", async route => {
    const req = route.request();
    audio = req.postDataBuffer() ?? undefined; mime = req.headers()["content-type"] ?? "";
    await route.fulfill({json: {text: question, language: "kk", model: status.model}});
  });
  await page.goto("./");
  const field = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  await field.fill("Некені тіркеу.");
  await page.getByRole("button", {name: "Дауыспен айту"}).click();
  await expect(page.getByRole("button", {name: "Жазуды аяқтау"})).toBeVisible();
  await expect(page.getByRole("button", {name: "Жауап алу"})).toBeDisabled();
  // Intervening edits must survive the asynchronous recognition response.
  await field.fill("Менің сұрағым.");
  await noHorizontalOverflow(page);
  await expect(field).toHaveValue("Менің сұрағым. " + question, {timeout: 12_000});
  expect(mime).toBe("audio/wav");
  expect(audio).toBeTruthy();
  const bytes = audio!;
  expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
  expect(bytes.toString("ascii", 8, 12)).toBe("WAVE");
  expect(bytes.readUInt16LE(20)).toBe(1);
  expect(bytes.readUInt16LE(22)).toBe(1);
  expect(bytes.readUInt32LE(24)).toBe(16000);
  expect(bytes.readUInt16LE(34)).toBe(16);
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  expect(bytes.length).toBeLessThanOrEqual(44 + 2 * 16000 * 2);
  expect(bytes.length).toBeGreaterThan(32044);
  expect(bytes.subarray(44).some(s => s !== 0)).toBe(true);
  expect(asks).toBe(0);
  await field.fill("Редакцияланған сұрақ");
  await page.getByRole("button", {name: "Жауап алу"}).click();
  await expect.poll(() => asks).toBe(1);
});

test("cancel discards microphone data and an unavailable model leaves the draft intact", async ({page, context}) => {
  await context.grantPermissions(["microphone"]);
  let ready = true;
  let uploads = 0;
  await page.route("**/api/v1/voice/status", route => route.fulfill({json: {...status, ready}}));
  page.on("request", r => { if (r.url().endsWith("/voice/transcribe")) uploads++; });
  await page.goto("./");
  const field = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  await field.fill(question);
  await page.getByRole("button", {name: "Дауыспен айту"}).click();
  await expect(page.getByRole("button", {name: "Жазуды аяқтау"})).toBeVisible();
  await page.getByRole("button", {name: "Жазбадан бас тарту"}).click();
  await expect(field).toHaveValue(question);
  await expect(page.getByRole("button", {name: "Жауап алу"})).toBeEnabled();
  ready = false;
  await page.getByRole("button", {name: "Дауыспен айту"}).click();
  await expect(page.getByRole("status")).toContainText("дауысты тану модулі дайын емес");
  expect(uploads).toBe(0);
});

test("manual stop, silence response and permission denial allow another attempt", async ({page, context}) => {
  await context.grantPermissions(["microphone"]);
  await page.route("**/api/v1/voice/status", route => route.fulfill({json: status}));
  await page.route("**/api/v1/voice/transcribe", route => route.fulfill({status: 422, json: {error: {code:"voice_no_speech",message:"silence"}}}));
  await page.goto("./");
  const field = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  const mic = page.getByRole("button", {name: "Дауыспен айту"});
  await field.fill(question);
  await mic.click();
  const stop = page.getByRole("button", {name: "Жазуды аяқтау"});
  await expect(stop).toContainText("0:01");
  await stop.click();
  await expect(page.getByRole("status")).toContainText("Сөз естілмеді");
  await expect(field).toHaveValue(question);
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Denied", "NotAllowedError"));
  });
  await mic.click();
  await expect(page.getByRole("status")).toContainText("Микрофонға рұқсат берілмеді");
  await expect(field).toHaveValue(question);
});

test("a late microphone permission is released when the composer has gone away", async ({page, context}) => {
  await context.grantPermissions(["microphone"]);
  await page.route("**/api/v1/voice/status", route => route.fulfill({json: status}));
  let uploads = 0;
  page.on("request", r => { if (r.url().endsWith("/voice/transcribe")) uploads++; });
  await page.goto("./");
  type PermissionGate = typeof globalThis & {voiceTrack: MediaStreamTrack; grantVoice: () => void};
  await page.evaluate(() => {
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await get(constraints);
      const gate = globalThis as PermissionGate;
      gate.voiceTrack = stream.getAudioTracks()[0]!;
      await new Promise<void>(resolve => { gate.grantVoice = resolve; });
      return stream;
    };
  });
  await page.getByRole("button", {name: "Дауыспен айту"}).click();
  await page.waitForFunction(() => typeof (globalThis as PermissionGate).grantVoice === "function");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("button", {name: "Дауыспен айту"})).toBeVisible();
  await page.evaluate(() => (globalThis as PermissionGate).grantVoice());
  await expect.poll(() => page.evaluate(() => (globalThis as PermissionGate).voiceTrack.readyState)).toBe("ended");
  expect(uploads).toBe(0);
});

test("cancelled recognition cannot append a late transcript or replace edits", async ({page, context}) => {
  await context.grantPermissions(["microphone"]);
  await page.route("**/api/v1/voice/status", route => route.fulfill({json: status}));
  let releaseResponse!: () => void;
  const gate = new Promise<void>(resolve => { releaseResponse = resolve; });
  let handled!: () => void;
  const responseHandled = new Promise<void>(resolve => { handled = resolve; });
  await page.route("**/api/v1/voice/transcribe", async route => {
    await gate;
    try { await route.fulfill({json: {text: "Кешіккен жауап", language: "kk"}}); }
    finally { handled(); }
  });
  await page.goto("./");
  const field = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  await field.fill(question);
  await page.getByRole("button", {name: "Дауыспен айту"}).click();
  const stop = page.getByRole("button", {name: "Жазуды аяқтау"});
  await expect(stop).toContainText("0:01");
  const uploaded = page.waitForRequest("**/api/v1/voice/transcribe");
  await stop.click();
  await uploaded;
  await page.getByRole("button", {name: "Жазбадан бас тарту"}).click();
  await field.fill("Жаңа сұрақ.");
  releaseResponse();
  await responseHandled;
  await expect(field).toHaveValue("Жаңа сұрақ.");
  await expect(page.getByRole("button", {name: "Жауап алу"})).toBeEnabled();
});

// UI test (fake browser microphone + recorded recogniser response), not a test of a real microphone.
const spoken = "Мереке күні сегіз сағат жұмыс істедім, сағаттық ставкам екі мың теңге.";

test("the voice action is labelled on the first screen, at both widths, and reachable from the keyboard", async ({page}) => {
  await page.goto("./");
  const mic = page.getByRole("button", {name: "Дауыспен айту"});
  await expect(mic).toBeVisible();
  await expect(mic).toHaveText("Дауыспен айту");
  const box = (await mic.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(page.viewportSize()!.width < 700 ? 44 : 40);
  expect(box.width).toBeGreaterThan(120);
  // Field, then the voice action, then send: the question stays first.
  await page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз").focus();
  await page.keyboard.press("Tab");
  await expect(mic).toBeFocused();
  await noHorizontalOverflow(page);
});

test("after dictation numbers and amounts are offered for checking, never converted, and one send asks once", async ({page, context}) => {
  await context.grantPermissions(["microphone"]);
  await page.route("**/api/v1/voice/status", route => route.fulfill({json: status}));
  const transcripts = [spoken, "Демалыс он бесінші наурызда басталады."];
  await page.route("**/api/v1/voice/transcribe", route => route.fulfill({json: {text: transcripts.shift(), language: "kk", model: status.model}}));
  let asks = 0;
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/answers")) asks++; });
  await page.goto("./");
  const field = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  await field.fill("Жағдайым:");
  const mic = page.getByRole("button", {name: "Дауыспен айту"});
  await mic.click();
  const stop = page.getByRole("button", {name: "Жазуды аяқтау"});
  await expect(stop).toContainText("Аяқтау");
  await expect(page.getByRole("button", {name: "Жазбадан бас тарту"})).toBeVisible();
  await noHorizontalOverflow(page);
  await expect(stop).toContainText("0:01");
  await stop.click();
  await expect(field).toHaveValue("Жағдайым: " + spoken);
  const check = page.getByRole("group", {name: /Сандарды тексеріңіз/});
  await expect(check.getByRole("button")).toHaveText(["«сегіз сағат»", "«екі мың теңге»", "Тексердім"]);
  await noHorizontalOverflow(page);
  // A fragment is selected in place, so typing corrects exactly it.
  await check.getByRole("button", {name: "«екі мың теңге»"}).click();
  await expect(field).toBeFocused();
  await page.keyboard.type("екі мың бес жүз теңге");
  await expect(field).toHaveValue("Жағдайым: Мереке күні сегіз сағат жұмыс істедім, сағаттық ставкам екі мың бес жүз теңге.");
  await expect(check.getByText("«екі мың теңге» өзгертілді")).toBeVisible();
  // A second dictation appends and adds its own fragments; the draft and the first ones stay.
  await mic.click();
  await expect(stop).toContainText("0:01");
  await stop.click();
  await expect(field).toHaveValue("Жағдайым: Мереке күні сегіз сағат жұмыс істедім, сағаттық ставкам екі мың бес жүз теңге. Демалыс он бесінші наурызда басталады.");
  await expect(check.getByRole("button", {name: "«он бесінші наурызда»"})).toBeVisible();
  await expect(check.getByRole("button", {name: "«сегіз сағат»"})).toBeVisible();
  // Permission refused afterwards: nothing written is lost.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Denied", "NotAllowedError"));
  });
  const before = await field.inputValue();
  await mic.click();
  await expect(page.getByRole("status")).toContainText("Микрофонға рұқсат берілмеді");
  await expect(field).toHaveValue(before);
  await page.getByRole("button", {name: "Тексердім"}).click();
  await expect(check).toHaveCount(0);
  expect(asks).toBe(0);
  await page.getByRole("button", {name: "Жауап алу"}).click();
  await expect(page.locator("article.claim").first()).toBeVisible();
  expect(asks).toBe(1);
  await expect(page.locator(".situation")).toContainText("екі мың бес жүз теңге");
});

test("no microphone in the browser: the draft stays and typing still works", async ({page}) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, "mediaDevices", {value: undefined}); });
  await page.goto("./");
  const field = page.getByLabel("Сіздің жағдайыңыз немесе сұрағыңыз");
  await field.fill(question);
  await page.getByRole("button", {name: "Дауыспен айту"}).click();
  await expect(page.getByRole("status")).toContainText("Бұл браузерде микрофон қолжетімсіз");
  await expect(field).toHaveValue(question);
  await expect(page.getByRole("button", {name: "Жауап алу"})).toBeEnabled();
});
