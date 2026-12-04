import { useId, useRef, useState } from "react";
import { createCase, useCases } from "../state/session";
import { useHealth } from "../state/health";
import { EXAMPLES } from "../lib/examples";
import { href, navigate } from "../lib/router";
import { formatDateTime } from "../lib/labels";
import { Icon } from "../components/Icon";

import { questionLengthError } from "../lib/question";

export function AskPage() {
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const cases = useCases();
  const health = useHealth();
  const modelDown = health.state !== "checking" && health.state !== "unreachable" && health.modelReady === false;

  const submit = () => {
    const q = text.trim();
    if (!q) {
      setError("Алдымен сұрағыңызды жазыңыз.");
      area.current?.focus();
      return;
    }
    const tooLong = questionLengthError(q);
    if (tooLong) { setError(tooLong); area.current?.focus(); return; }
    setError(null);
    const caseId = createCase(q);
    navigate(href(`/case/${caseId}`));
  };

  function example(ex: typeof EXAMPLES[number]) {
    return <li key={ex.topic}>
      <button type="button" className="ask-example" title={ex.text} aria-label={ex.topic} onClick={() => {
        setText(ex.text); setError(null); area.current?.focus();
      }}>
        <Icon name={ex.icon} size={20}/><span>{ex.title}</span>
        <span aria-hidden="true" className="example-arrow">→</span>
      </button>
    </li>;
  }
  return (
    <div className="ask-workspace">
      <h1 tabIndex={-1} data-page-heading>Қандай сұрағыңыз бар?</h1>
      <p className="ask-intro">Дәлел жауабын Қазақстан заңдарынан алынған дәйексөздермен негіздейді.</p>
      <form className="ask-composer" onSubmit={event => { event.preventDefault(); submit(); }}>
        <label className="visually-hidden" htmlFor={id + "-q"}>Сіздің жағдайыңыз немесе сұрағыңыз</label>
        <textarea id={id + "-q"} ref={area} value={text} rows={3} placeholder="Жағдайыңызды сипаттаңыз…"
          aria-invalid={error ? true : undefined} aria-describedby={id + "-help" + (error ? " " + id + "-error" : "")}
          onChange={e => { setText(e.target.value); if (error) setError(null); }}
          onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); } }} />
        <div className="composer-foot">
          <span className="composer-local" title="Сұрағыңыз тек осы компьютерде өңделеді"><Icon name="lock" size={16} />Осы құрылғыда</span>
          <div className="composer-buttons">
            {text && <button type="button" className="composer-clear" onClick={() => { setText(""); setError(null); area.current?.focus(); }}>Мәтінді өшіру</button>}
            <button type="submit" className="composer-send">Жауап алу <span aria-hidden="true">↗</span></button>
          </div>
        </div>
      </form>
      <p id={id + "-help"} className="visually-hidden">Мәтінді жіберу үшін Ctrl және Enter пернелерін басуға болады. Латын әрпімен де жаза аласыз.</p>
      {error && <p id={id + "-error"} className="composer-error" role="alert">{error}</p>}
      {modelDown && <p className="composer-error">Модель қолжетімсіз. Іздеу жұмыс істейді, жауапты кейін қайталауға болады.</p>}
      <section className="ask-examples" aria-labelledby={id + "-examples"}>
        <h2 id={id + "-examples"}>Мысалдар</h2>
        <ul>{EXAMPLES.slice(0, 3).map(example)}</ul>
        <details className="more-examples"><summary>Тағы екі мысал</summary><ul>{EXAMPLES.slice(3).map(example)}</ul></details>
      </section>
      <a className="workspace-catalog" href={href("/catalog")}>Заңдар каталогын ашу <span aria-hidden="true">→</span></a>
      {cases.length > 0 && <section className="recent-cases">
        <h2>Осы сессиядағы сұрақтар</h2>
        <ul>{cases.slice(0, 5).map(c => <li key={c.id}><a href={href(`/case/${c.id}`)}>{c.versions[0]?.question}</a>
          <time>{formatDateTime(c.createdAt)}</time></li>)}</ul>
        <a href={href("/session")}>Барлығы және сессияны тазалау</a>
      </section>}
    </div>
  );
}
