#!/usr/bin/env node
// TEST DOUBLE ONLY — explicit boundary: lives in web/tests, never imported by src/,
// never part of web/dist. It implements the /api/v1 contract of docs/DEVELOPMENT.md
// over synthetic fixtures so the UI can be tested before and apart from the real
// server. Optional DALEL_CORPUS=<corpus.jsonl> serves real articles for catalog and
// reader checks; answers stay scripted and are never presented as real output.
//
//   node tests/mock-api/server.mjs --port 8079
//   POST /__mock/scenario {"model":"down"} switches failure modes for tests.

import http from "node:http";
import fs from "node:fs";
import readline from "node:readline";
import { randomUUID } from "node:crypto";
import { ARTICLES, SCRIPTS, SNAPSHOT } from "./fixtures.mjs";

const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1] || process.env.MOCK_PORT || 8079);

const DEFAULT_SCENARIO = {
  model: "up", // "down": /answers and /trials fail with model_unavailable
  serverDown: false, // every /api route answers 502 without the JSON error body
  answerDelayMs: 400,
  searchDelayMs: 50,
  // Codes as dalel/server.py returns them: "timeout" 504 model_timeout, "busy" 429 model_busy,
  // "invalid_model" 502 invalid_model_response, "overflow" 422 context_overflow;
  // "server" 500 and "bad_json" are generic failures.
  answerError: null,
  trialTtlMs: 10 * 60 * 1000,
  healthShape: "flag", // "flag": model_ready boolean; "status": only status string
  // false: a server built before POST /api/v1/resident/answers (answers 404 route_not_found).
  residentRoute: true,
};
let scenario = { ...DEFAULT_SCENARIO };

const articles = new Map(ARTICLES.map((a) => [a.doc_id, a]));
let realCorpus = false;

async function loadCorpus(path) {
  const rl = readline.createInterface({ input: fs.createReadStream(path, "utf8"), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    articles.set(row.doc_id, { ...row, text: row.text ?? "" });
  }
  realCorpus = true;
}

// ---------- text helpers (offsets in Unicode code points) ----------

const cpLen = (s) => Array.from(s).length;

function cpIndexOf(text, quote) {
  const i = text.indexOf(quote);
  if (i < 0) return null;
  const start = cpLen(text.slice(0, i));
  return { start, end: start + cpLen(quote) };
}

function chunks(article) {
  const text = article.text;
  if (!text) return [];
  const re = /(?<=[.;:!?»")]\s{1,3})(?=\d{1,3}\.\s+[^\s\d])/gu;
  const cuts = [0, ...[...text.matchAll(re)].map((m) => m.index), text.length];
  const out = [];
  let start = 0;
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    if (b <= a) continue;
    const piece = text.slice(a, b);
    const end = start + cpLen(piece);
    out.push({ start, end, text: piece, ordinal: out.length });
    start = end;
  }
  return out;
}

function passage(article, chunk, score) {
  return {
    doc_id: article.doc_id,
    chunk_id: `${article.doc_id}#${chunk.ordinal}`,
    start: chunk.start,
    end: chunk.end,
    text: chunk.text,
    title: article.title,
    act_status: article.act_status,
    repealed_article: article.repealed_article,
    valid_from: article.valid_from,
    valid_until: article.valid_until,
    score,
  };
}

// C mode of the double tolerates Latin script and missing Kazakh diacritics.
const LATIN = { sh: "ш", ch: "ч", a: "а", b: "б", c: "с", d: "д", e: "е", f: "ф", g: "г", h: "х", i: "і", j: "ж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "қ", r: "р", s: "с", t: "т", u: "у", v: "в", w: "у", x: "х", y: "ы", z: "з", ä: "ә", ö: "ө", ü: "ү", ū: "ұ", ğ: "ғ", ñ: "ң", ş: "ш", ı: "ы" };
const FOLD = { ә: "а", ғ: "г", қ: "к", ң: "н", ө: "о", ұ: "у", ү: "у", һ: "х", і: "и", ё: "е" };
const fold = (s) =>
  s
    .toLowerCase()
    .replace(/sh|ch|[a-zäöüūğñşı]/g, (m) => LATIN[m] ?? m)
    .replace(/[әғқңөұүһіё]/g, (m) => FOLD[m]);

const tokens = (s) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 2);

function search(question, mode, limit) {
  const q = mode === "C" ? tokens(fold(question)) : tokens(question);
  const scored = [];
  for (const a of articles.values()) {
    for (const c of chunks(a)) {
      const t = mode === "C" ? fold(c.text) : c.text.toLowerCase();
      let score = 0;
      for (const w of q) {
        const stem = mode === "C" ? w.slice(0, 4) : w;
        if (t.includes(stem)) score += mode === "C" ? 1 + stem.length / 10 : 1;
      }
      if (score > 0) scored.push([score, a, c]);
    }
  }
  scored.sort((x, y) => y[0] - x[0] || (x[1].doc_id < y[1].doc_id ? -1 : 1) || x[2].ordinal - y[2].ordinal);
  return scored.slice(0, limit).map(([s, a, c]) => passage(a, c, Math.round(s * 1000) / 1000));
}

// The double's "retrieval" for scripted questions: the scripted chunks are added to
// what was found when their article was found at all, so ablation can remove them.
function found(question, mode, limit) {
  const items = search(question, mode, limit);
  const script = SCRIPTS.find((x) => x.match.test(question));
  if (!script || mode === "B") return items;
  const docs = new Set(search(question, mode, 20).map((p) => p.doc_id));
  for (const c of script.claims) {
    for (const q of [c.quote, c.otherwise?.quote].filter(Boolean)) {
      const ev = evidenceFor(q);
      if (!ev || !docs.has(ev.doc_id) || items.some((p) => p.chunk_id === ev.chunk_id)) continue;
      const a = articles.get(ev.doc_id);
      const ch = chunks(a).find((x) => `${a.doc_id}#${x.ordinal}` === ev.chunk_id);
      items.splice(Math.min(items.length, 2), 0, passage(a, ch, 0.5));
    }
  }
  return items.slice(0, limit);
}

// ---------- scripted answers ----------

function evidenceFor([docId, quote]) {
  const a = articles.get(docId);
  if (!a) return null;
  const r = cpIndexOf(a.text, quote);
  if (!r) return null;
  const c = chunks(a).find((x) => x.start <= r.start && r.end <= x.end);
  if (!c) return null;
  return { doc_id: docId, chunk_id: `${docId}#${c.ordinal}`, start: r.start, end: r.end, quote };
}

function answer(question, mode, context) {
  const started = Date.now();
  const base = { question, mode, latency_s: 0, llm_calls: 1, snapshot: SNAPSHOT };
  if (mode === "A") {
    return { ...base, status: "unverified", answer: "Дереккөзсіз бақылау жауабы.", claims: [{ part: question, text: "Дереккөзсіз жауап.", status: "unverified", evidence: [] }], retrieved: [], citations: [], abstain: false };
  }
  const retrieved = context.map((p) => p.chunk_id);
  const given = new Set(retrieved);
  const personal = /брон|бронь|booking/i.test(question);
  if (personal && !SCRIPTS.some((x) => x.match.test(question))) {
    return { ...base, status: "insufficient", answer: "Корпуста бронь нөмірі туралы дерек жоқ.", claims: [{ part: question, text: "Жеке брондау нөмірі заң корпусында болмайды.", status: "missing", evidence: [] }], retrieved, citations: [], abstain: true, latency_s: 0.2 };
  }
  const script = SCRIPTS.find((s) => s.match.test(question));
  let claims;
  let text;
  if (script) {
    text = script.answer;
    claims = script.claims.map((c) => {
      let use = c;
      let status = "supported";
      if (c.when && !c.when.test(question)) {
        use = c.otherwise;
        status = c.otherwise.status ?? "supported";
      }
      if (status === "missing") return { part: c.part, text: use.text, status, evidence: [] };
      const ev = evidenceFor(use.quote);
      if (!ev || !given.has(ev.chunk_id)) return { part: c.part, text: "Бұл бөлікке берілген контексте негіз жоқ.", status: "missing", evidence: [] };
      return { part: c.part, text: use.text, status, evidence: [ev] };
    });
    if (mode === "B" && claims.length > 1) {
      claims[claims.length - 1] = { part: claims[claims.length - 1].part, text: "Кәдімгі іздеу бұл бөлікке негіз таппады.", status: "missing", evidence: [] };
    }
  } else {
    const top = context[0];
    const parts = question.split(/(?<=[?？])\s*/u).filter((p) => p.trim());
    text = top ? "Бірінші бөлікке ең жақын үзінді табылды; қалғанына негіз жеткіліксіз." : "Корпустан негіз табылмады.";
    claims = parts.map((p, i) => {
      if (i === 0 && top) {
        const first = top.text.split(/(?<=\.)\s/u)[0];
        const ev = evidenceFor([top.doc_id, first]);
        return ev ? { part: p, text: "Ең жақын норма осы үзіндіде.", status: "supported", evidence: [ev] } : { part: p, text: "Дерек жеткіліксіз.", status: "missing", evidence: [] };
      }
      return { part: p, text: "Дерек жеткіліксіз.", status: "missing", evidence: [] };
    });
  }
  if (personal) {
    // A personal record asked next to a legal question: its own missing part, the rest answered.
    const block = (question.match(/[^?？]+[?？]*/gu) ?? []).map((b) => b.trim()).find((b) => /брон|booking/i.test(b));
    claims.unshift({ part: block ?? question, text: "Жеке брондау нөмірі заң корпусында болмайды.", status: "missing", evidence: [] });
  }
  const supported = claims.filter((c) => c.status === "supported" || c.status === "conditional").length;
  const status = supported === 0 ? "insufficient" : supported === claims.length ? "complete" : "partial";
  if (script && status !== "complete") {
    const kept = claims.filter((c) => c.evidence.length).map((c) => c.text);
    text = kept.length ? `${kept.join(" ")} Қалған бөлікке негіз жеткіліксіз.` : "Берілген контексте негіз жоқ.";
  }
  // Like dalel/answer.py: each claim names its 1-based question block (blocks end with "?").
  const blocks = (question.match(/[^?？]+[?？]*/gu) ?? []).map((b) => b.trim()).filter(Boolean);
  claims = claims.map((c, i) => {
    const found = blocks.findIndex((b) => b.includes(c.part.trim()));
    const section = found !== -1 ? found + 1 : i < blocks.length ? i + 1 : null;
    return section === null ? c : { ...c, section };
  });
  const citations = [...new Set(claims.flatMap((c) => c.evidence.map((e) => e.doc_id)))];
  return { ...base, status, answer: text, claims, retrieved, citations, abstain: supported === 0, latency_s: (Date.now() - started) / 1000 + scenario.answerDelayMs / 1000 };
}

// Like the resident route of the server branch: an unambiguous request about one's own
// personal record is answered at once, without the model and without sources. Any
// question that also asks something else goes the usual way.
const PERSONAL_RECORD = /^(?:[^?？]*?)(?:брон\S*|booking)\s+нөмір\S*\s+қандай\??\s*$/iu;
function quickRefusal(question) {
  const parts = (question.match(/[^?？]+[?？]*/gu) ?? []).map((b) => b.trim()).filter(Boolean);
  if (parts.length !== 1 || !PERSONAL_RECORD.test(question.trim())) return null;
  const text = "Бұл жеке жазбаның нақты нөмірі заңдар корпусында жоқ. Оны тиісті құжаттан немесе растау хабарламасынан тексеріңіз.";
  return {
    question, mode: "C", status: "insufficient", answer: text,
    claims: [{ part: question, text, status: "missing", evidence: [], section: 1 }],
    retrieved: [], citations: [], abstain: true, latency_s: 0.003, llm_calls: 0, snapshot: SNAPSHOT,
  };
}
const counts = { resident: 0, answers: 0 };

// ---------- HTTP ----------

const trials = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "X-Dalel-Test-Double": "1", "Cache-Control": "no-store" });
  res.end(data);
}
const fail = (res, status, code, message) => send(res, status, { error: { code, message } });

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

const MAX_QUESTION = 1800;
const badQuestion = (q) => typeof q !== "string" || !q.trim() || [...q].length > MAX_QUESTION;

// Like dalel/server.py trial_wire: the exact units given to the generator.
const sentOf = (context) =>
  context.map((p) => ({
    chunk_id: p.chunk_id,
    citable: true,
    units: [{ doc_id: p.doc_id, chunk_id: p.chunk_id, start: p.start, end: p.end, quote: p.text }],
  }));

async function generationGuard(res) {
  await sleep(scenario.answerDelayMs);
  if (scenario.model === "down") return fail(res, 503, "model_unavailable", "Модель қолжетімсіз."), false;
  if (scenario.answerError === "timeout") return fail(res, 504, "model_timeout", "Модель жауабының уақыты аяқталды."), false;
  if (scenario.answerError === "busy") return fail(res, 429, "model_busy", "Модель бос емес. Қайта көріңіз."), false;
  if (scenario.answerError === "invalid_model") return fail(res, 502, "invalid_model_response", "Модель жауабы тексеруден өтпеді."), false;
  if (scenario.answerError === "overflow") return fail(res, 422, "context_overflow", "Табылған үзінділер модель контекстіне сыймады."), false;
  if (scenario.answerError === "server") return fail(res, 500, "internal_error", "Ішкі қате."), false;
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  try {
    if (path === "/__mock/scenario") {
      if (req.method === "POST") scenario = { ...scenario, ...(await readJson(req)) };
      return send(res, 200, scenario);
    }
    if (path === "/__mock/counts") return send(res, 200, counts);
    if (path === "/__mock/reset") {
      scenario = { ...DEFAULT_SCENARIO };
      counts.resident = 0;
      counts.answers = 0;
      trials.clear();
      return send(res, 200, scenario);
    }
    if (!path.startsWith("/api/v1/")) return fail(res, 404, "not_found", "Not found");
    if (scenario.serverDown) {
      res.writeHead(502, { "Content-Type": "text/plain" });
      return res.end("Bad gateway");
    }
    const route = path.slice("/api/v1".length);

    if (req.method === "GET" && route === "/health") {
      const up = scenario.model === "up";
      const body = { status: up ? "ok" : "degraded", index_ready: true, model: "qwen3.5:4b-q4_K_M", snapshot: SNAPSHOT };
      if (scenario.healthShape === "flag") body.model_ready = up;
      return send(res, 200, body);
    }
    if (req.method === "GET" && route === "/catalog") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase().trim();
      const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0));
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 20)));
      const words = q.split(/\s+/).filter(Boolean);
      const status = url.searchParams.get("status");
      const all = [...articles.values()].filter((a) => {
        if (status === "active" && (a.act_status !== "in_force" || a.repealed_article)) return false;
        if (status === "repealed" && a.act_status !== "repealed" && !a.repealed_article) return false;
        const hay = `${a.title} ${a.act_title_ru} ${a.doc_id} ${a.article}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
      const items = all.slice(offset, offset + limit).map(({ text, ...summary }) => summary);
      await sleep(scenario.searchDelayMs);
      return send(res, 200, { items, offset, limit, ...(status ? {total: all.length, acts: new Set(all.map(a => a.act_id)).size} : {}) });
    }
    if (req.method === "GET" && route.startsWith("/articles/")) {
      if (route.endsWith("/references")) {
        const doc_id = decodeURIComponent(route.slice("/articles/".length, -"/references".length));
        return articles.has(doc_id) ? send(res, 200, { doc_id, items: [] }) : fail(res, 404, "not_found", doc_id);
      }
      const id = decodeURIComponent(route.slice("/articles/".length));
      const a = articles.get(id);
      await sleep(scenario.searchDelayMs);
      return a ? send(res, 200, a) : fail(res, 404, "not_found", `Бап табылмады: ${id}`);
    }
    if (req.method === "POST" && route === "/search") {
      const { question, mode = "C", limit = 10 } = await readJson(req);
      if (badQuestion(question)) return fail(res, 400, "invalid_question", "Сұрақ 1–1800 таңба болуы тиіс.");
      if (mode !== "B" && mode !== "C") return fail(res, 400, "invalid_mode", "B немесе C.");
      await sleep(scenario.searchDelayMs);
      return send(res, 200, { mode, items: found(question, mode, Math.min(50, limit)) });
    }
    if (req.method === "POST" && route === "/resident/answers" && scenario.residentRoute) {
      const { question, mode = "C" } = await readJson(req);
      counts.resident++;
      if (badQuestion(question)) return fail(res, 400, "invalid_question", "Сұрақ 1–1800 таңба болуы тиіс.");
      if (mode !== "C") return fail(res, 400, "invalid_mode", "Тұрғын жолы тек C режимін қабылдайды.");
      const refusal = quickRefusal(question);
      if (refusal) return send(res, 200, refusal);
      if (!(await generationGuard(res))) return;
      if (scenario.answerError === "bad_json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end("{not json");
      }
      return send(res, 200, answer(question, mode, found(question, mode, 5)));
    }
    if (req.method === "POST" && route === "/answers") {
      const { question, mode = "C" } = await readJson(req);
      counts.answers++;
      if (badQuestion(question)) return fail(res, 400, "invalid_question", "Сұрақ 1–1800 таңба болуы тиіс.");
      if (!(await generationGuard(res))) return;
      if (scenario.answerError === "bad_json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end("{not json");
      }
      return send(res, 200, answer(question, mode, mode === "A" ? [] : found(question, mode, 5)));
    }
    if (req.method === "POST" && route === "/trials") {
      const { question } = await readJson(req);
      if (badQuestion(question)) return fail(res, 400, "invalid_question", "Сұрақ 1–1800 таңба болуы тиіс.");
      const fixed = found(question, "C", 6);
      if (!(await generationGuard(res))) return;
      const trialId = randomUUID();
      const context = fixed.slice(0, 5);
      const ans = answer(question, "C", context);
      trials.set(trialId, { question, found: fixed, context, created: Date.now() });
      return send(res, 200, { trial_id: trialId, found: fixed, answer: ans, sent: sentOf(context) });
    }
    const m = /^\/trials\/([^/]+)\/ablate$/.exec(route);
    if (req.method === "POST" && m) {
      const trial = trials.get(decodeURIComponent(m[1]));
      if (!trial || Date.now() - trial.created > scenario.trialTtlMs) {
        trials.delete(decodeURIComponent(m[1]));
        return fail(res, 410, "trial_expired", "Сынақтың мерзімі өтті. Жаңа сынақ құрыңыз.");
      }
      const { exclude_chunk_ids: exclude } = await readJson(req);
      // As in dalel/server.py: only chunks of the original context may be excluded.
      const known = new Set(trial.context.map((p) => p.chunk_id));
      if (!Array.isArray(exclude) || exclude.length === 0 || exclude.length > 50 || exclude.some((x) => !known.has(x)))
        return fail(res, 400, "invalid_request", "Алынатын фрагмент бастапқы берілген контексте болуы тиіс.");
      const drop = new Set(exclude);
      const context = trial.context.filter((p) => !drop.has(p.chunk_id));
      if (context.length === 0) {
        // Nothing left to send: the real service answers without calling the model.
        const parts = trial.question.match(/[^?？]+[?？]*/g)?.map((x) => x.trim()).filter(Boolean) ?? [trial.question];
        const empty = {
          question: trial.question, mode: "C", status: "insufficient",
          answer: parts.map(() => "Берілген дереккөздер бұл бөлікті растауға жеткіліксіз.").join("\n"),
          claims: parts.map((part) => ({ part, text: "Берілген дереккөздер бұл бөлікті растауға жеткіліксіз.", status: "missing", evidence: [] })),
          retrieved: [], citations: [], abstain: true, latency_s: 0.01, llm_calls: 0, snapshot: SNAPSHOT,
        };
        return send(res, 200, { trial_id: m[1], found: trial.found, answer: empty, sent: [] });
      }
      if (!(await generationGuard(res))) return;
      return send(res, 200, { trial_id: m[1], found: trial.found, answer: answer(trial.question, "C", context), sent: sentOf(context) });
    }
    // As dalel/server.py answers an API path it does not have.
    return fail(res, 404, "route_not_found", "Мұндай API жолы жоқ.");
  } catch (e) {
    return fail(res, 500, "test_double_error", String(e));
  }
});

if (process.env.DALEL_CORPUS) await loadCorpus(process.env.DALEL_CORPUS);
server.listen(port, "127.0.0.1", () => {
  console.log(`[test double] DalelAI mock API on http://127.0.0.1:${port}/api/v1 (${articles.size} articles${realCorpus ? ", real corpus for catalog/reader" : ", synthetic"})`);
});
