import { defineConfig } from "@playwright/test";

// Browser checks run the built UI (vite preview) against the explicit test double
// in tests/mock-api. To check against the real server instead, start
// `python -m dalel.server` and run `npm run preview` (proxy to 127.0.0.1:8070).
const MOCK = Number(process.env.DALEL_TEST_API_PORT ?? 8079);
const UI = Number(process.env.DALEL_TEST_UI_PORT ?? 4179);

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1, // one shared test double whose failure scenario is switched per test
  retries: 0,
  reporter: [["list"]],
  timeout: 45_000,
  use: {
    baseURL: `http://127.0.0.1:${UI}/`,
    trace: "off",
    locale: "kk-KZ",
  },
  projects: [
    { name: "desktop-1280", use: { browserName: "chromium", viewport: { width: 1280, height: 860 } } },
    { name: "mobile-360", use: { browserName: "chromium", viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true } },
  ],
  webServer: [
    {
      command: `node tests/mock-api/server.mjs --port ${MOCK}`,
      url: `http://127.0.0.1:${MOCK}/__mock/scenario`,
      reuseExistingServer: process.env.DALEL_TEST_REUSE === "1",
    },
    {
      command: `npx vite preview --port ${UI} --strictPort`,
      url: `http://127.0.0.1:${UI}/`,
      reuseExistingServer: process.env.DALEL_TEST_REUSE === "1",
      env: { DALEL_API_URL: `http://127.0.0.1:${MOCK}` },
    },
  ],
});
