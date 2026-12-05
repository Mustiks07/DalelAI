import { useId, useLayoutEffect, useRef, useState } from "react";
import { createCase } from "../state/session";
import { openSavedExample } from "../lib/savedExample";
import { EXAMPLES } from "../lib/examples";
import { href, navigate } from "../lib/router";
import { MAX_QUESTION, questionLengthError } from "../lib/question";
import { codePointLength } from "../lib/codepoints";
import { WorkspaceIcon as Icon } from "../components/WorkspaceIcon";
import { useVoiceInput } from "../state/useVoiceInput";
import { importantFragments } from "../lib/voiceCheck";
import "./voice.css";
import { t, useLang, type Key } from "../i18n";

const examples: [Key, Key, string][] = [
  ["ask.example.holiday", "act.labourCode", "briefcase"],
  ["ask.example.marriage", "act.familyCode", "rings"],
  ["ask.example.vacation", "act.labourCode", "calendar"],
];

export function AskPage() {
  const id = useId();
  useLang();
  const [text, setText] = useState("");
  const [sampleState, setSampleState] = useState<"idle" | "pending" | "error">("idle");
  const area = useRef<HTMLTextAreaElement>(null);
  // Numbers, dates and amounts in dictated text: shown for checking, never rewritten.
  const [toCheck, setToCheck] = useState<string[]>([]);
  const voice = useVoiceInput(transcript => {
    setText(current => current + (current && !/\s$/u.test(current) ? " " : "") + transcript);
    const found = importantFragments(transcript).map(f => f.text);
    setToCheck(previous => [...new Set([...previous, ...found])]);
    area.current?.focus();
  });
  const showFragment = (fragment: string) => {
    const field = area.current;
    const at = text.lastIndexOf(fragment);
    if (!field || at < 0) return;
    field.focus();
    field.setSelectionRange(at, at + fragment.length);
  };
  const busy = voice.phase !== "idle";
  useLayoutEffect(() => {
    const field = area.current;
    if (!field) return;
    const fit = () => {
      field.style.height = "auto";
      field.style.height = Math.min(field.scrollHeight, window.innerHeight * .4) + "px";
    };
    fit();
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (field.clientWidth !== width) {
        width = field.clientWidth;
        fit();
      }
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [text]);
  const question = text.trim();
  const count = codePointLength(question);
  const error = questionLengthError(question);
  const submit = () => {
    if (!busy && question && !error) navigate(href(`/case/${createCase(question)}`));
  };
  return <section className="ask-hero"><div className="ask-col">
    <div className="ask-intro">
      <h1 data-page-heading tabIndex={-1}>{t("ask.heading")}</h1>
      <p>{t("ask.lead")}</p>
    </div>
    <form className="ask-composer" onSubmit={e => { e.preventDefault(); submit(); }}>
      <div className="ask-field"><label htmlFor={id} className="ask-field-label">{t("ask.inputLabel")}</label>
      <textarea id={id} ref={area} data-composer rows={2} value={text} aria-invalid={!!error}
        aria-describedby={error ? id + "-error" : id + "-note"}
        placeholder={t("ask.placeholder")}
        onChange={e => setText(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing &&
              (e.ctrlKey || e.metaKey || matchMedia("(hover: hover) and (pointer: fine)").matches)) {
            e.preventDefault(); submit();
          }
        }} />
      </div>
      <div className="ask-composer-row"><span id={id + "-note"} className="ask-note"><Icon name="lock" size={14} /><span>{t("ask.localNote")}</span></span>
        {count > MAX_QUESTION * .8 && <span className="ask-count">{count} / {MAX_QUESTION}</span>}
        {voice.phase === "recording" && <button className="ask-voice-stop" type="button" onClick={voice.stop} aria-label={t("voice.stop")}>
          <span className="voice-stop-square" aria-hidden="true" />
          <span aria-hidden="true">{t("voice.finish")}</span>
          <span aria-hidden="true" className="voice-timer">{Math.floor(voice.elapsed / 60)}:{String(voice.elapsed % 60).padStart(2, "0")}</span>
        </button>}
        {busy ? <button type="button" className="ask-voice-control" onClick={() => voice.cancel()} aria-label={t("voice.cancel")} title={t("voice.cancel")}><Icon name="x" size={18} /><span aria-hidden="true">{t("voice.cancelShort")}</span></button>
          : <button type="button" className="ask-voice-control ask-voice-start" onClick={() => void voice.start()} title={t("voice.startHint")}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" className="ws-icon"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 10.5v1a6.5 6.5 0 0 0 13 0v-1M12 18v3.5m-3 0h6"/></svg>
            <span>{t("voice.startLabel")}</span>
          </button>}
        <button className="ask-send" aria-label={t("ask.send")} disabled={busy || !question || !!error}><span>{t("ask.send")}</span><Icon name="up" size={18} /></button>
      </div>
      <div role="status" aria-live="polite" className="voice-message">{voice.phase === "preparing" ? t("voice.preparing")
        : voice.phase === "recording" ? t("voice.recording", { limit: voice.limit })
        : voice.phase === "transcribing" ? t("voice.transcribing") : voice.notice}</div>
      {error && <div id={id + "-error"} className="ask-error" role="alert">{error}</div>}
      {toCheck.length > 0 && !busy && <div className="voice-check" role="group" aria-labelledby={id + "-check"}>
        <p id={id + "-check"}><strong>{t("voice.checkNumbers")}</strong> {t("voice.checkHelp")}</p>
        <ul className="voice-check-list">
          {toCheck.map(fragment => {
            const present = text.includes(fragment);
            return <li key={fragment}>{present
              ? <button type="button" className="voice-fragment" onClick={() => showFragment(fragment)}>«{fragment}»</button>
              : <span className="voice-fragment is-changed">«{fragment}» <small>{t("voice.changed")}</small></span>}</li>;
          })}
        </ul>
        <button type="button" className="link-button" onClick={() => { setToCheck([]); area.current?.focus(); }}>{t("voice.checked")}</button>
      </div>}
    </form>
    <section className="ask-example-list" aria-labelledby={id + "-examples"}>
      <div className="ask-example-heading"><h2 id={id + "-examples"}>{t("ask.examples")}</h2>
        <button type="button" className="ask-sample" disabled={sampleState === "pending"} onClick={async () => {
          setSampleState("pending");
          try {
            const item = await openSavedExample();
            navigate(href("/case/" + item.id, {v: item.version}));
          } catch { setSampleState("error"); }
        }}>{t("ask.savedExample")}<Icon name="arrow" size={15}/></button>
      </div>
      {sampleState === "error" && <p role="alert" className="ask-error">{t("lab.sampleFailed")}</p>}
      <div className="ask-example-grid">{examples.map(([name, act, icon], i) =>
        <button type="button" key={name} className="ask-example" title={t("ask.example.insertsKazakh")}
          onClick={() => { setText(EXAMPLES[i]!.text); setToCheck([]); area.current?.focus(); }}>
          <span className="ask-example-icons" aria-hidden="true"><span className="ask-topic-symbol"><Icon name={icon} size={18}/></span><Icon name="arrow" size={14}/></span>
          <strong>{t(name)}</strong><small>{t(act)}</small>
        </button>
      )}</div>
    </section>
    <p className="ask-fineprint">{t("ask.fineprint")}</p>
  </div></section>;
}
