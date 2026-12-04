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

const examples = [
  ["Мереке күнгі жұмыс", "Еңбек кодексі"],
  ["Некені тіркеу", "Неке (ерлі-зайыптылық) және отбасы туралы кодекс"],
  ["Демалыс ақысы", "Еңбек кодексі"],
];

export function AskPage() {
  const id = useId();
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
      <h1 data-page-heading tabIndex={-1}>Жағдайыңызды өз сөзіңізбен айтыңыз</h1>
      <p>Дәлел жауапты бөліктерге бөледі де, әр бөлігін Қазақстан заңының нақты бабымен растайды.</p>
    </div>
    <form className="ask-composer" onSubmit={e => { e.preventDefault(); submit(); }}>
      <label htmlFor={id} className="visually-hidden">Сіздің жағдайыңыз немесе сұрағыңыз</label>
      <textarea id={id} ref={area} data-composer rows={3} value={text} aria-invalid={!!error}
        aria-describedby={error ? id + "-error" : id + "-note"}
        placeholder="Мысалы: мереке күні жұмыс істедім, орнына демалыс аламын ба?"
        onChange={e => setText(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing &&
              (e.ctrlKey || e.metaKey || matchMedia("(hover: hover) and (pointer: fine)").matches)) {
            e.preventDefault(); submit();
          }
        }} />
      <div className="ask-composer-row"><span id={id + "-note"} className="ask-note"><Icon name="lock" size={14} /><span>Осы құрылғыда өңделеді</span></span>
        {count > MAX_QUESTION * .8 && <span className="ask-count">{count} / {MAX_QUESTION}</span>}
        {voice.phase === "recording" && <button className="ask-voice-stop" type="button" onClick={voice.stop} aria-label="Жазуды аяқтау">
          <span className="voice-stop-square" aria-hidden="true" />
          <span aria-hidden="true">Аяқтау</span>
          <span aria-hidden="true" className="voice-timer">{Math.floor(voice.elapsed / 60)}:{String(voice.elapsed % 60).padStart(2, "0")}</span>
        </button>}
        {busy ? <button type="button" className="ask-voice-control" onClick={() => voice.cancel()} aria-label="Жазбадан бас тарту" title="Жазбадан бас тарту"><Icon name="x" size={18} /><span aria-hidden="true">Бас тарту</span></button>
          : <button type="button" className="ask-voice-control ask-voice-start" onClick={() => void voice.start()} title="Қазақша сөйлеңіз: сөзіңіз осы құрылғыда мәтінге айналады">
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" className="ws-icon"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 10.5v1a6.5 6.5 0 0 0 13 0v-1M12 18v3.5m-3 0h6"/></svg>
            <span>Дауыспен айту</span>
          </button>}
        <button className="ask-send" aria-label="Жауап алу" disabled={busy || !question || !!error}><span>Жауап алу</span><Icon name="up" size={18} /></button>
      </div>
      <div role="status" aria-live="polite" className="voice-message">{voice.phase === "preparing" ? "Микрофон дайындалуда…"
        : voice.phase === "recording" ? `Қазақша сөйлеңіз. Жазба ${voice.limit} секундтан кейін аяқталады.`
        : voice.phase === "transcribing" ? "Дауыс осы құрылғыда мәтінге айналуда…" : voice.notice}</div>
      {error && <div id={id + "-error"} className="ask-error" role="alert">{error}</div>}
      {toCheck.length > 0 && !busy && <div className="voice-check" role="group" aria-labelledby={id + "-check"}>
        <p id={id + "-check"}><strong>Сандарды тексеріңіз.</strong> Дауыс сан, күн мен соманы қате тануы мүмкін. Үзіндіні басыңыз: ол мәтінде белгіленеді, қажет болса сол жерде түзетіңіз.</p>
        <ul className="voice-check-list">
          {toCheck.map(fragment => {
            const present = text.includes(fragment);
            return <li key={fragment}>{present
              ? <button type="button" className="voice-fragment" onClick={() => showFragment(fragment)}>«{fragment}»</button>
              : <span className="voice-fragment is-changed">«{fragment}» <small>өзгертілді</small></span>}</li>;
          })}
        </ul>
        <button type="button" className="link-button" onClick={() => { setToCheck([]); area.current?.focus(); }}>Тексердім</button>
      </div>}
    </form>
    <div className="ask-example-list"><h2>Мысалдар</h2>
      {examples.map(([name, act], i) => <button type="button" key={name} onClick={() => { setText(EXAMPLES[i]!.text); area.current?.focus(); }}>
        <span><strong>{name}</strong><small>{act}</small></span><Icon name="arrow" size={18} />
      </button>)}
    </div>
    <p className="ask-fineprint">Дәлел — ақпараттық анықтама, заң кеңесі емес. Корпус: 41 акт, 12 277 бап · KazLegalQA, CC BY 4.0</p>
  </div></section>;
}
