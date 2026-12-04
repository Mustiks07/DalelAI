import { t, useLang } from "../i18n";
import { useId } from "react";
import { href } from "../lib/router";
import { calculate, type PayInput } from "../lib/holidayPay";
import type { LetterCalculationDraft, PayState } from "../lib/residentLetter";
import { Badge } from "./Status";
import { claimStatus } from "../lib/labels";

export const blankCalculation: LetterCalculationDraft = { hours: "", rate: "", attached: false };

const UNAVAILABLE = {
  no_quote: "pay.noQuote",
  inactive: "pay.inactive",
  ambiguous: "pay.ambiguous",
} as const;

/** The optional minimum-pay calculation of the letter. It never writes into the letter fields. */
export function HolidayPay({ state, draft, onChange, caseId, versionIndex }: {
  state: PayState;
  draft: LetterCalculationDraft;
  onChange: (next: LetterCalculationDraft) => void;
  caseId: string;
  versionIndex: number;
}) {
  const lang = useLang();
  const id = useId();
  if (state.kind === "hidden" || state.kind === "checking") return null;
  if (state.kind === "choose") {
    return <p className="small pay-note" data-pay-state="choose">{t("pay.choose")}</p>;
  }
  if (state.kind === "day_off") {
    return <p className="small pay-note" data-pay-state="day_off">{t("pay.dayOff")}{draft.attached && <> {t("pay.removed")}</>}</p>;
  }
  if (state.kind === "unavailable") {
    return <p className="small pay-note" role="note" data-pay-state="unavailable">{t(UNAVAILABLE[state.reason])}</p>;
  }

  const { basis } = state;
  const computed = calculate(draft, basis.multiple);
  const errors = "errors" in computed ? computed.errors : {};
  const result = "result" in computed ? computed.result : null;
  const touched = (key: keyof PayInput) => draft[key].trim() !== "" || draft.attached;
  const error = (key: keyof PayInput) => (touched(key) && errors[key] ? t(`pay.error.${key}.${errors[key]!}`) : "");
  const at = basis.quote.indexOf(basis.multiple.phrase);
  const status = claimStatus(basis.claimStatus);
  const sourceHref = href(`/source/${basis.docId}`, {
    s: basis.evidence.start, e: basis.evidence.end,
    from: `letter.${caseId}.${versionIndex}.${basis.claim}.${basis.evidenceIndex}`,
  });
  const field = (key: keyof PayInput, label: string, hint: string) => {
    const message = error(key);
    return <div className="pay-field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input id={`${id}-${key}`} inputMode="decimal" autoComplete="off" value={draft[key]} placeholder={hint}
        aria-invalid={!!message} aria-describedby={message ? `${id}-${key}-error` : undefined}
        onChange={(e) => onChange({ ...draft, [key]: e.target.value })} />
      {message && <span id={`${id}-${key}-error`} className="pay-error">{message}</span>}
    </div>;
  };

  return <section className="card stack pay-calc" aria-labelledby={`${id}-h`} data-pay-state="ready">
    <div>
      <h2 id={`${id}-h`}>{t("pay.heading")} <span className="muted">{t("pay.optional")}</span></h2>
      <p className="small muted">{t("pay.scope")}</p>
    </div>
    <figure className="pay-basis">
      <figcaption className="small"><Badge tone={status.tone}>{status.label}</Badge> <span lang="kk" translate="no">{basis.reference}</span></figcaption>
      <blockquote lang="kk">{at < 0 ? basis.quote : <>
        {basis.quote.slice(0, at)}<mark>{basis.multiple.phrase}</mark>{basis.quote.slice(at + basis.multiple.phrase.length)}
      </>}</blockquote>
      <a className="small" href={sourceHref}>{t("pay.openRange")}</a>
    </figure>
    <div className="pay-inputs">
      {field("hours", t("pay.hours"), t("pay.hoursHint"))}
      {field("rate", t("pay.rate"), t("pay.rateHint"))}
    </div>
    <dl className="pay-result" aria-live="polite">
      <dt>{t("pay.multiple")}</dt>
      <dd>{result?.multiple ?? String(basis.multiple.num / basis.multiple.den).replace(".", ",")} {t("pay.quoted")}<span lang="kk">{basis.multiple.phrase}</span>»</dd>
      {result && <>
        <dt>{t("pay.inputs")}</dt>
        <dd>{result.hours} {t("pay.hourly")} {result.rate}</dd>
        <dt>{t("pay.formula")}</dt>
        <dd data-pay-formula>{lang === "kk" ? result.formula : t("pay.formulaDisplay", {hours: result.hours, rate: result.rate, k: result.multiple, total: result.total})}</dd>
        <dt>{t("pay.result")}</dt>
        <dd><strong data-pay-total>{result.total}</strong> — {t("pay.resultLabel").toLocaleLowerCase(lang)}{result.rounded ? t("pay.rounded") : ""}</dd>
      </>}
    </dl>
    <p className="small muted">{t("pay.resultLimits")} {t("pay.limits")}</p>
    <label className="pay-attach">
      <input type="checkbox" checked={draft.attached} onChange={(e) => onChange({ ...draft, attached: e.target.checked })} />
      <span>{t("pay.attach")}</span>
    </label>
    {draft.attached && !result && <p className="small pay-error" role="status">{t("pay.fixFields")}</p>}
  </section>;
}
