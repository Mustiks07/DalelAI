/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

// Local Dәлел server (python -m dalel.server). Tests point this at the explicit test double.
const apiTarget = process.env.DALEL_API_URL ?? "http://127.0.0.1:8070";

const proxy = {
  "/api": { target: apiTarget, changeOrigin: false },
};

// The built UI may only talk to its own origin: no fonts, scripts or analytics from the network.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function buildPolicy(publicDemo: boolean): Plugin {
  return {
    name: "dalel-offline-csp",
    apply: "build",
    generateBundle() {
      if (publicDemo) {
        const file = fileURLToPath(new URL("./demo/connection.js", import.meta.url));
        this.emitFile({type: "asset", fileName: "demo-connection.js", source: readFileSync(file)});
      }
    },
    transformIndexHtml(html) {
      const policy = publicDemo ? CSP.replace("connect-src 'self'", "connect-src 'self' https://*.trycloudflare.com") : CSP;
      const adapter = publicDemo ? '<script src="./demo-connection.js"></script>' : "";
      return html.replace(
        "<!--csp-->",
        `<meta http-equiv="Content-Security-Policy" content="${policy}" />${adapter}`,
      );
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [react(), buildPolicy(mode === "public-demo")],
  server: { host: "127.0.0.1", port: 5173, proxy },
  preview: { host: "127.0.0.1", port: 4173, proxy },
  build: {
    // A public build overlays the Pages checkout containing connection.json and archived sources.
    outDir: mode === "public-demo" ? "dist-public" : "dist",
    emptyOutDir: mode !== "public-demo",
    assetsInlineLimit: 0,
    sourcemap: false,
    target: "es2022",
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
  },
}));
