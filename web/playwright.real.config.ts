import { defineConfig } from "@playwright/test";

// Browser checks against the REAL `python -m dalel.server`, which serves web/dist
// itself (no Vite, no test double for the API). Start it first, see README.md:
//   DALEL_REAL_URL=http://127.0.0.1:8070/ npm run e2e:real
// The specs read /api/v1/health and check the answer path when the model is ready,
// the technical-error path when it is not.
const url = process.env.DALEL_REAL_URL ?? "http://127.0.0.1:8070/";

export default defineConfig({
  testDir: "tests/real-api",
  fullyParallel: false,
  workers: 1, // the server admits one generation at a time
  retries: 0,
  reporter: [["list"]],
  timeout: Number(process.env.DALEL_REAL_TIMEOUT_MS ?? 120_000),
  expect: { timeout: Number(process.env.DALEL_REAL_EXPECT_MS ?? 20_000) },
  use: {
    baseURL: url,
    trace: "off",
    locale: "kk-KZ",
  },
  projects: [
    { name: "desktop-1280", use: { browserName: "chromium", viewport: { width: 1280, height: 860 } } },
    { name: "mobile-360", use: { browserName: "chromium", viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true } },
  ],
});
