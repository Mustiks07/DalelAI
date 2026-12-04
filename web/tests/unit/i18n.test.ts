import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { kk } from "../../src/i18n/kk";
import { ru } from "../../src/i18n/ru";

const KAZAKH_ONLY = /[әғқңөұүһіӘҒҚҢӨҰҮҺІ]/u;
// The brand and one example phrase are deliberate Kazakh insertions inside Russian labels.
const ALLOWED_KAZAKH_IN_RU = { word: "Дәлел", example: "ask.placeholder" } as const;
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

function storage(values: Record<string, string>, writable = true): Storage {
  return {
    getItem: (key: string) => values[key] ?? null,
    setItem: (key: string, value: string) => {
      if (!writable) throw new DOMException("blocked", "SecurityError");
      values[key] = value;
    },
    removeItem: () => undefined, clear: () => undefined, key: () => null, length: 0,
  } as Storage;
}

/** A fresh i18n module with the given storage and a minimal document. */
async function fresh(local: Storage | "throws") {
  vi.resetModules();
  const doc = { documentElement: { lang: "" } };
  vi.stubGlobal("document", doc);
  if (local === "throws") {
    vi.stubGlobal("localStorage", new Proxy({}, { get() { throw new DOMException("denied", "SecurityError"); } }));
  } else {
    vi.stubGlobal("localStorage", local);
  }
  return { i18n: await import("../../src/i18n"), doc };
}

afterEach(() => vi.unstubAllGlobals());

describe("dictionaries", () => {
  it("have the same keys in Kazakh and Russian", () => {
    expect(Object.keys(ru).sort()).toEqual(Object.keys(kk).sort());
  });

  it("have no empty values", () => {
    for (const [lang, dict] of [["kk", kk], ["ru", ru]] as const) {
      for (const [key, value] of Object.entries(dict)) expect(value.trim(), `${lang}:${key}`).not.toBe("");
    }
  });

  it("use the same placeholders in both languages", () => {
    for (const key of Object.keys(kk) as (keyof typeof kk)[]) {
      expect(placeholders(ru[key]), key).toEqual(placeholders(kk[key]));
    }
  });

  it("keep Kazakh letters out of Russian labels except the allowed insertions", () => {
    const offending = Object.entries(ru).filter(([key, value]) =>
      key !== ALLOWED_KAZAKH_IN_RU.example && KAZAKH_ONLY.test(value.replaceAll(ALLOWED_KAZAKH_IN_RU.word, "")));
    expect(offending).toEqual([]);
  });

  it("follow the area.element[.variant] key format", () => {
    for (const key of Object.keys(kk)) expect(key).toMatch(/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9_]+)+$/);
  });

  it("are referenced by literal keys that exist", () => {
    // Static keys in t("…"), tx("…"), keyedError("…") and Key-typed literals must exist in the dictionary.
    const files: string[] = [];
    const walk = (dir: string) => readdirSync(dir).forEach((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { if (name !== "i18n") walk(path); }
      else if (/\.tsx?$/.test(name)) files.push(path);
    });
    walk(join(__dirname, "../../src"));
    const missing: string[] = [];
    let checked = 0;
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/\b(?:t|tx|keyedError|plural)\(\s*"([a-z][\w.]+)"/g)) {
        checked += 1;
        if (!(m[1]! in kk)) missing.push(`${file}: ${m[1]}`);
      }
    }
    expect(checked, "the scan found the translated call sites").toBeGreaterThan(300);
    expect(missing).toEqual([]);
  });
});

describe("language choice", () => {
  it("opens in Kazakh by default", async () => {
    const { i18n } = await fresh(storage({}));
    expect(i18n.language.get()).toBe("kk");
    expect(i18n.t("nav.ask")).toBe(kk["nav.ask"]);
  });

  it("remembers only the language between visits", async () => {
    const values: Record<string, string> = {};
    const first = await fresh(storage(values));
    first.i18n.setLanguage("ru");
    expect(values).toEqual({ "dalel.language": "ru" });
    expect(first.doc.documentElement.lang).toBe("ru");
    const second = await fresh(storage(values));
    expect(second.i18n.language.get()).toBe("ru");
    expect(second.i18n.t("nav.ask")).toBe(ru["nav.ask"]);
  });

  it("ignores an unknown stored value", async () => {
    const { i18n } = await fresh(storage({ "dalel.language": "en" }));
    expect(i18n.language.get()).toBe("kk");
  });

  it("keeps the choice for this tab when storage cannot be written", async () => {
    const { i18n, doc } = await fresh(storage({}, false));
    i18n.setLanguage("ru");
    expect(i18n.language.get()).toBe("ru");
    expect(doc.documentElement.lang).toBe("ru");
  });

  it("works when storage is blocked entirely", async () => {
    const { i18n } = await fresh("throws");
    expect(i18n.language.get()).toBe("kk");
    i18n.setLanguage("ru");
    expect(i18n.t("nav.ask")).toBe(ru["nav.ask"]);
  });
});

describe("formatting", () => {
  it("fills placeholders and leaves unknown ones visible", async () => {
    const { i18n } = await fresh(storage({}));
    expect(i18n.t("lab.place", { n: 3 }, "ru")).toBe(ru["lab.place"].replace("{n}", "3"));
    expect(i18n.t("lab.place", {}, "kk")).toBe(kk["lab.place"]);
  });

  it("chooses Russian plural forms and keeps Kazakh unchanged", async () => {
    const { i18n } = await fresh(storage({}));
    const group = { one: "count.articles.one", few: "count.articles.few", many: "count.articles.many" } as const;
    const ruForm = (n: number) => i18n.plural(n, group, "ru");
    expect(ruForm(1)).toBe("1 статья");
    expect(ruForm(3)).toBe("3 статьи");
    expect(ruForm(5)).toBe("5 статей");
    expect(ruForm(11)).toBe("11 статей");
    expect(ruForm(21)).toBe("21 статья");
    expect(ruForm(22)).toBe("22 статьи");
    expect(ruForm(112)).toBe("112 статей");
    expect(i18n.plural(5, group, "kk")).toBe("5 бап");
  });

  it("formats numbers for each locale", async () => {
    const { i18n } = await fresh(storage({}));
    expect(i18n.formatNumber(1.5, { minimumFractionDigits: 1 }, "ru")).toBe("1,5");
    expect(i18n.locale("kk")).toBe("kk-KZ");
  });

  it("translates library errors at display time and keeps other text", async () => {
    const { i18n } = await fresh(storage({}));
    const plain = i18n.keyedError("recorded.error.noFile").message;
    const withVars = i18n.keyedError("recorded.error.mode.sha", { mode: "B" }).message;
    expect(plain).toBe("recorded.error.noFile");
    expect(i18n.tKnown(plain, "ru")).toBe(ru["recorded.error.noFile"]);
    expect(i18n.tKnown(withVars, "ru")).toBe(ru["recorded.error.mode.sha"].replace("{mode}", "B"));
    expect(i18n.tKnown("Сервердің өз хабары", "ru")).toBe("Сервердің өз хабары");
  });
});
