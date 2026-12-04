#!/usr/bin/env node
// TEST DOUBLE ONLY — explicit boundary: stands in for the local Ollama behind the
// REAL `python -m dalel.server`, so that the real HTTP API, real index, context
// packing, evidence validation, trials and ablation can be exercised in the browser
// on a machine without model weights. It never writes a legal conclusion: every
// claim text says it came from the test model. Never used by src/ or web/dist.
//
//   node tests/real-api/model-double.mjs --port 11435
//   DALEL_OLLAMA_URL=http://127.0.0.1:11435 python -m dalel.server --dist web/dist
//
// Implements the three Ollama routes dalel/ollama.py calls: GET /api/tags,
// POST /api/show and POST /api/chat (non-streaming, JSON schema in `format`).
// For section k it cites the first unit of the k-th citable source (cycling), so a
// trial's ablation visibly moves a conclusion to another source or to "missing".

import http from "node:http";

const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1] || process.env.MODEL_DOUBLE_PORT || 11435);
const MODEL = process.env.DALEL_MODEL || "qwen3.5:4b-q4_K_M";
const DIGEST = "test-double-0000000000000000000000000000000000000000000000000000000000";
const MARK = "[тест моделі, заң қорытындысы емес]";
const delayMs = Number(process.env.MODEL_DOUBLE_DELAY_MS || 300);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const blocks = (q) => (q.match(/[^?？]+[?？]*/g) ?? []).map((s) => s.trim()).filter(Boolean);

function reply(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

function claims(prompt, schema) {
  const question = String(prompt.original_question ?? "");
  const sections = blocks(question);
  const count = Number(prompt.question_block_count) || sections.length || 1;
  // Only keys the server's grammar allows for this run (it already drops excluded chunks).
  const allowed = new Set(schema?.properties?.claims?.items?.properties?.refs?.items?.enum ?? []);
  const sources = (prompt.sources ?? []).filter((s) => s.citable !== false);
  const firstKeys = sources.map((s) => Object.keys(s.units ?? {}).find((k) => allowed.has(k))).filter(Boolean);
  const out = [];
  for (let k = 1; k <= count; k++) {
    const part = sections[k - 1] ?? question;
    const key = firstKeys.length ? firstKeys[(k - 1) % firstKeys.length] : null;
    out.push(
      key
        ? { section: k, part, refs: [key], status: "supported", text: `${MARK} ${k}-бөлікке ${key} бірлігі таңдалды.` }
        : { section: k, part, refs: [], status: "missing", text: `${MARK} ${k}-бөлікке берілген бірлік жоқ.` },
    );
  }
  return { claims: out };
}

const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    if (req.method === "GET" && path === "/api/tags") {
      return reply(res, 200, { models: [{ name: MODEL, model: MODEL, digest: DIGEST }] });
    }
    if (req.method === "POST" && path === "/api/show") {
      await readJson(req);
      return reply(res, 200, { details: { parameter_size: "0.1B", family: "test-double" } });
    }
    if (req.method === "POST" && path === "/api/chat") {
      const body = await readJson(req);
      const user = (body.messages ?? []).find((m) => m.role === "user");
      await sleep(delayMs);
      let content;
      try {
        const prompt = JSON.parse(user?.content ?? "{}");
        content = JSON.stringify(claims(prompt, body.format));
      } catch {
        // Mode A sends the raw question: answer as an explicitly unverified control.
        content = JSON.stringify({ answer: `${MARK} Дереккөзсіз бақылау жауабы.`, abstain: false });
      }
      return reply(res, 200, {
        model: MODEL,
        message: { role: "assistant", content },
        done: true,
        done_reason: "stop",
        prompt_eval_count: 100,
      });
    }
    return reply(res, 404, { error: "not found" });
  } catch (e) {
    return reply(res, 500, { error: String(e) });
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[test double] Ollama stand-in for ${MODEL} on http://127.0.0.1:${port} (claims are marked "${MARK}")`);
});
