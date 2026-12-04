import { useId } from "react";
import { href } from "../lib/router";
import { calculate, INPUT_ERRORS, RESULT_LABEL, RESULT_LIMITS, type PayInput } from "../lib/holidayPay";
import type { LetterCalculationDraft, PayState } from "../lib/residentLetter";
import { Badge } from "./Status";
import { claimStatus } from "../lib/labels";

export const blankCalculation: LetterCalculationDraft = { hours: "", rate: "", attached: false };

const UNAVAILABLE = {
  no_quote: "Есеп ұсынылмайды: жауапта ең төменгі еселігі мен сағаттық мөлшерлемесі көрсетілген, баптың мәтінімен тексерілген дәйексөз жоқ.",
  inactive: "Есеп ұсынылмайды: еселік көрсетілген бап қолданыста емес немесе алып тасталған.",
  ambiguous: "Есеп ұсынылмайды: дәйексөздерде әртүрлі еселік көрсетілген.",
} as const;

/** The optional minimum-pay calculation of the letter. It never writes into the letter fields. */
export function HolidayPay({ state, draft, onChange, caseId, versionIndex }: {
  state: PayState;
  draft: LetterCalculationDraft;
  onChange: (next: LetterCalculationDraft) => void;
  caseId: string;
  versionIndex: number;
}) {
  const id = useId();
  if (state.kind === "hidden" || state.kind === "checking") return null;
  if (state.kind === "choose") {
    return <p className="small pay-note" data-pay-state="choose">Ақшалай төлемді таңдасаңыз, сағаттар үшін ең төменгі соманы есептеп, өтінішке қоса аласыз.</p>;
  }
  if (state.kind === "day_off") {
    return <p className="small pay-note" data-pay-state="day_off">Демалыс күнін таңдадыңыз: ақшалай есеп өтінішке қосылмайды.
      {draft.attached ? " Бұрын қосылған есеп хаттан алынды." : ""}</p>;
  }
  if (state.kind === "unavailable") {
    return <p className="small pay-note" role="note" data-pay-state="unavailable">{UNAVAILABLE[state.reason]}</p>;
  }

  const { basis } = state;
  const computed = calculate(draft, basis.multiple);
  const errors = "errors" in computed ? computed.errors : {};
  const result = "result" in computed ? computed.result : null;
  const touched = (key: keyof PayInput) => draft[key].trim() !== "" || draft.attached;
  const error = (key: keyof PayInput) => (touched(key) && errors[key] ? INPUT_ERRORS[key][errors[key]!] : "");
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
      <h2 id={`${id}-h`}>Ақшалай төлемнің ең төменгі есебі <span className="muted">(міндетті емес)</span></h2>
      <p className="small muted">Есеп жауапта келтірілген және баптың толық мәтінімен тексерілген үзіндіге сүйенеді.
        Норма мереке және демалыс күндеріндегі жұмысқа, күндік немесе сағаттық мөлшерлемеге қолданылады; бұл есеп тек сағаттық мөлшерлемемен жүргізіледі.</p>
    </div>
    <figure className="pay-basis">
      <figcaption className="small"><Badge tone={status.tone}>{status.label}</Badge> {basis.reference}</figcaption>
      <blockquote lang="kk">{at < 0 ? basis.quote : <>
        {basis.quote.slice(0, at)}<mark>{basis.multiple.phrase}</mark>{basis.quote.slice(at + basis.multiple.phrase.length)}
      </>}</blockquote>
      <a className="small" href={sourceHref}>Түпнұсқадан осы аралықты ашу</a>
    </figure>
    <div className="pay-inputs">
      {field("hours", "Жұмыс істеген сағат", "мысалы, 8 немесе 1,5")}
      {field("rate", "Бір сағаттық мөлшерлеме, ₸", "мысалы, 2 000")}
    </div>
    <dl className="pay-result" aria-live="polite">
      <dt>Еселік</dt>
      <dd>{result?.multiple ?? String(basis.multiple.num / basis.multiple.den).replace(".", ",")} — баптағы «{basis.multiple.phrase}»</dd>
      {result && <>
        <dt>Енгізілгені</dt>
        <dd>{result.hours} сағат; бір сағатқа {result.rate}</dd>
        <dt>Есептеу</dt>
        <dd data-pay-formula>{result.formula}</dd>
        <dt>Нәтиже</dt>
        <dd><strong data-pay-total>{result.total}</strong> — {RESULT_LABEL.toLocaleLowerCase("kk")}{result.rounded ? ". Сома тиынға дейін дөңгелектенді (жартысы жоғары)" : ""}</dd>
      </>}
    </dl>
    <p className="small muted">{RESULT_LIMITS} Алушыны және төлем мерзімін есеп көрсетпейді.</p>
    <label className="pay-attach">
      <input type="checkbox" checked={draft.attached} onChange={(e) => onChange({ ...draft, attached: e.target.checked })} />
      <span>Есепті өтінішке қосу</span>
    </label>
    {draft.attached && !result && <p className="small pay-error" role="status">Есеп хатқа әзірге кірмейді: жоғарыдағы мәндерді түзетіңіз.</p>}
  </section>;
}
