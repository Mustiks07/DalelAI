import type { ApiErrorInfo } from "../api/client";
import type { AnswerStatus, ClaimStatus } from "../api/types";
import { language, t, type Key, type Lang, formatNumber } from "../i18n";

// Wording for every state the API can return, in the interface language (Kazakh by default).
// Statuses are always written in words; colour and icon only repeat what the words say.
// Exported documents pass lang explicitly so their language does not follow the screen.

export type Tone = ClaimStatus | "error" | "neutral";

const ANSWER_TONE: Record<AnswerStatus, Tone> = {
  complete: "supported", partial: "missing", insufficient: "missing", unverified: "unverified",
};

export function claimStatus(status: string, lang: Lang = language.get()): { label: string; hint: string; tone: Tone } {
  if (!["supported", "conditional", "missing", "conflict", "unverified"].includes(status))
    return { label: status, hint: "", tone: "neutral" };
  const key = `status.claim.${status}` as Key;
  return { label: t(key, undefined, lang), hint: t(`${key}.hint` as Key, undefined, lang), tone: status as ClaimStatus };
}

export function answerStatus(status: string, lang: Lang = language.get()): { label: string; hint: string; tone: Tone } {
  const tone = ANSWER_TONE[status as AnswerStatus];
  if (!tone) return { label: status, hint: "", tone: "neutral" };
  const key = `status.answer.${status}` as Key;
  return { label: t(key, undefined, lang), hint: t(`${key}.hint` as Key, undefined, lang), tone };
}

export function actStatus(status: string, lang: Lang = language.get()): string {
  if (status === "in_force") return t("act.inForce", undefined, lang);
  if (status === "repealed") return t("act.repealed", undefined, lang);
  return status;
}

// Codes returned by dalel/server.py that need their own explanation. The code itself stays
// visible wherever a protocol is shown; only its explanation is translated at display time.
const CODES = new Set(["model_busy", "invalid_model_response", "incomplete_generation", "context_overflow",
  "index_unavailable", "invalid_question"]);

function pair(name: string, lang: Lang): { title: string; body: string } {
  return { title: t(`error.${name}.title` as Key, undefined, lang), body: t(`error.${name}.body` as Key, undefined, lang) };
}

export function errorText(e: ApiErrorInfo, lang: Lang = language.get()): { title: string; body: string } {
  if (CODES.has(e.code)) return pair(e.code, lang);
  switch (e.kind) {
    case "network": return pair("network", lang);
    case "aborted": return pair(e.code === "interrupted" ? "interrupted" : "aborted", lang);
    case "model": return pair("model", lang);
    case "timeout": return pair("timeout", lang);
    case "expired": return pair("expired", lang);
    case "not_found": return pair("not_found", lang);
    case "invalid": return pair("invalid", lang);
    default: return pair("generic", lang);
  }
}

export function formatDate(value: string | null | undefined, lang: Lang = language.get()): string {
  if (!value) return t("common.unknown", undefined, lang);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : value;
}

export function formatDateTime(iso: string | number | undefined): string {
  if (iso === undefined) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function seconds(ms: number, lang: Lang = language.get()): string {
  const s = ms / 1000;
  return t("common.seconds", { n: s < 10 ? s.toFixed(1).replace(".", ",") : String(Math.round(s)) }, lang);
}

/** Recorded latencies keep their protocol precision (default 3 decimals), in the reader's number format. */
export function secondsPrecise(value: number, digits = 3, lang: Lang = language.get()): string {
  return t("common.seconds", { n: formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits }, lang) }, lang);
}

export function shortSnapshot(snapshot: string | undefined, lang: Lang = language.get()): string {
  return snapshot ? snapshot.slice(0, 7) : t("common.unknown", undefined, lang);
}

/** "1 нұсқа" style labels: version numbers are shown from 1. */
export function versionLabel(index: number, basedOn: number | null, lang: Lang = language.get()): string {
  return index === 0 || basedOn === null ? t("version.initial", undefined, lang) : t("version.n", { n: index + 1 }, lang);
}

export function docIdOf(chunkId: string): string {
  const i = chunkId.lastIndexOf("#");
  return i === -1 ? chunkId : chunkId.slice(0, i);
}
