import { useId, useLayoutEffect, useRef, useState } from "react";
import { createCase } from "../state/session";
import { EXAMPLES } from "../lib/examples";
import { href, navigate } from "../lib/router";
import { MAX_QUESTION, questionLengthError } from "../lib/question";
import { codePointLength } from "../lib/codepoints";
import { WorkspaceIcon as Icon } from "../components/WorkspaceIcon";
import { useVoiceInput } from "../state/useVoiceInput";
import { importantFragments } from "../lib/voiceCheck";
import "./voice.css";
import { t, useLang, type Key } from "../i18n";

const examples: [Key, Key][] = [
  ["ask.example.holiday", "act.labourCode"],
  ["ask.example.marriage", "act.familyCode"],
  ["ask.example.vacation", "act.labourCode"],
];

export function AskPage() {
  const id = useId();
  const lang = useLang();
  const [text, setText] = useState("");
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
      {lang === "ru" && <p className="ask-language-note" role="note">{t("ask.kazakhOnly")}</p>}
    </div>
    <form className="ask-composer" onSubmit={e => { e.preventDefault(); submit(); }}>
      <label htmlFor={id} className="visually-hidden">{t("ask.inputLabel")}</label>
      <textarea id={id} ref={area} data-composer rows={3} value={text} aria-invalid={!!error}
        aria-describedby={error ? id + "-error" : id + "-note"}
        placeholder={t("ask.placeholder")}
        onChange={e => setText(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing &&
              (e.ctrlKey || e.metaKey || matchMedia("(hover: hover) and (pointer: fine)").matches)) {
            e.preventDefault(); submit();
          }
        }} />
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
    <div className="ask-example-list"><h2>{t("ask.examples")}</h2>
      {examples.map(([name, act], i) => <button type="button" key={name} title={t("ask.example.insertsKazakh")}
        onClick={() => { setText(EXAMPLES[i]!.text); area.current?.focus(); }}>
        <span><strong>{t(name)}</strong><small>{t(act)}</small></span><Icon name="arrow" size={18} />
      </button>)}
    </div>
    <p className="ask-fineprint">{t("ask.fineprint")}</p>
  </div></section>;
}
