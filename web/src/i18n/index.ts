import { Store, useStore } from "../state/store";
import { kk, type Key } from "./kk";
import { ru } from "./ru";
import { publicCopy } from "./publicDemo";

/**
 * Interface language. Only the choice itself is remembered between visits (localStorage);
 * with storage unavailable the choice lives in this tab. Switching never re-requests data:
 * it re-renders the same component tree, so drafts, routes and opened sources stay.
 *
 * Only interface labels are translated. User input, recognised speech, statute text, quotes,
 * ids, offsets, model answers and recorded runs are shown as stored; their containers carry
 * lang="kk" (or the data's own language) so screen readers switch voice correctly.
 */
export type Lang = "kk" | "ru";
export type { Key };
export const LANGS: readonly Lang[] = ["kk", "ru"];
export const LANGUAGE_NAMES: Record<Lang, string> = { kk: "Қазақша", ru: "Русский" };
const STORAGE_KEY = "dalel.language"; // a display preference only, no personal data

const dictionaries: Record<Lang, Record<Key, string>> = import.meta.env.MODE === "public-demo"
  ? {kk: {...kk, ...publicCopy.kk}, ru: {...ru, ...publicCopy.ru}}
  : {kk, ru};

function initial(): Lang {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "kk" || value === "ru") return value;
  } catch {
    /* storage disabled: default language for this tab */
  }
  return import.meta.env.MODE === "public-demo" ? "ru" : "kk";
}

export const language = new Store<Lang>(initial());

export function applyLanguage(lang: Lang): void {
  document.documentElement.lang = lang;
}

export function setLanguage(lang: Lang): void {
  if (language.get() === lang) return;
  language.set(lang);
  applyLanguage(lang);
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* keep the choice for this tab only */
  }
}

export type Vars = Record<string, string | number>;

/** Translate a key for the given (default: current) language; {name} placeholders are filled. */
export function t(key: Key, vars?: Vars, lang: Lang = language.get()): string {
  const text = dictionaries[lang][key] ?? kk[key];
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/** Subscribe a component to the language; returns it. */
export function useLang(): Lang {
  return useStore(language, (value) => value);
}

/** Subscribe and return a translator bound to the current language. */
export function useT(): (key: Key, vars?: Vars) => string {
  const lang = useLang();
  return (key, vars) => t(key, vars, lang);
}

/** Russian needs one/few/many forms; Kazakh nouns do not change after numerals. */
export function plural(n: number, forms: { one: Key; few: Key; many: Key }, lang: Lang = language.get()): string {
  if (lang !== "ru") return t(forms.one, { n }, lang);
  const mod10 = n % 10, mod100 = n % 100;
  const form = mod10 === 1 && mod100 !== 11 ? forms.one
    : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? forms.few : forms.many;
  return t(form, { n }, lang);
}

export function locale(lang: Lang = language.get()): string {
  return lang === "ru" ? "ru-RU" : "kk-KZ";
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions, lang: Lang = language.get()): string {
  return new Intl.NumberFormat(locale(lang), options).format(value);
}

export function dictionary(lang: Lang): Readonly<Record<Key, string>> {
  return dictionaries[lang];
}

/** Library code throws keys (or key|json-vars) so the message is translated where it is shown. */
export function keyedError(key: Key, vars?: Vars): Error {
  return new Error(vars ? `${key}|${JSON.stringify(vars)}` : key);
}

/** Translate a message that may be a dictionary key (see keyedError); other text is shown as is. */
export function tKnown(message: string, lang: Lang = language.get()): string {
  const [key, json] = message.split("|", 2) as [string, string | undefined];
  if (!(key in kk)) return message;
  try {
    return t(key as Key, json ? (JSON.parse(json) as Vars) : undefined, lang);
  } catch {
    return t(key as Key, undefined, lang);
  }
}
