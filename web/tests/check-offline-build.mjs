#!/usr/bin/env node
// Static check of web/dist: the built UI must not load anything from the network.
// HTML/CSS may not reference absolute URLs; JS may only contain URL strings that
// are never fetched (React's error-decoder link, XML namespaces).
import fs from "node:fs";
import path from "node:path";

const dist = path.resolve(process.argv[2] ?? "dist");
const allowedInJs = [/^https:\/\/react\.dev\/errors\//, /^http:\/\/www\.w3\.org\//];
const problems = [];
let files = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else check(p);
  }
}

function check(file) {
  const ext = path.extname(file);
  if (![".html", ".css", ".js", ".svg"].includes(ext)) return;
  files++;
  const text = fs.readFileSync(file, "utf8");
  const urls = text.match(/\b(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'`)<>]*/gi) ?? [];
  for (const url of urls) {
    if (ext === ".js" && allowedInJs.some((re) => re.test(url))) continue;
    if (ext === ".svg" && /^http:\/\/www\.w3\.org\//.test(url)) continue;
    problems.push(`${path.relative(dist, file)}: ${url}`);
  }
}

if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`No build at ${dist}: run npm run build first.`);
  process.exit(1);
}
walk(dist);
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
if (!/Content-Security-Policy[^>]*connect-src 'self'/.test(html)) problems.push("index.html: same-origin CSP is missing");
if (/(src|href)="\//.test(html)) problems.push("index.html: absolute asset path; expected relative ./assets");
const fonts = fs.readdirSync(path.join(dist, "assets")).filter((f) => /cyrillic-ext.*\.woff2$/.test(f));
if (fonts.length < 2) problems.push("assets: cyrillic-ext font files (Kazakh letters) are missing");

if (problems.length) {
  console.error(`Offline check failed (${problems.length}):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`Offline check passed: ${files} files, no network references, CSP present, ${fonts.length} cyrillic-ext fonts.`);
