import { useId, useRef, useState } from "react";
import { createCase, useCases } from "../state/session";
import { useArticle } from "../state/articles";
import { useHealth } from "../state/health";
import { EXAMPLES } from "../lib/examples";
import { href, navigate } from "../lib/router";
import { Icon } from "../components/Icon";
import { MAX_QUESTION, questionLengthError } from "../lib/question";
import { codePointLength } from "../lib/codepoints";
import "./askReview.css";

const source = { id: "K1500000414:85", start: 502, end: 676 };
const topics = ["Мереке күнгі жұмыс", "Неке қию", "Демалыс ақысы", "Латынша сұрақ", "Дербес деректер"];

function SourcePreview() {
  const state = useArticle(source.id);
  const article = state.state === "done" ? state.article : null;
  const excerpt = article ? [...article.text].slice(source.start, source.end).join("") : "";
  const marker = "жұмыскердің қалауы бойынша оған басқа демалыс күні беріледі";
  const offset = excerpt.indexOf(marker);
  return <section className="source-study" aria-label="Бастапқы баптың үлгісі">
    <div className="study-cover">Қазақстан Республикасының<br/>Еңбек кодексі</div>
    <div className="study-sheet">
      <p className="study-kicker">85-бап · 2-тармақ</p>
      <h2>{article?.title || "85-бап"}</h2>
      {article && excerpt && <blockquote>{offset >= 0
        ? <>{excerpt.slice(0, offset)}<mark>{marker}</mark>{excerpt.slice(offset + marker.length)}</>
        : excerpt}</blockquote>}
      {!article && <p>{state.state === "error" ? "Бапты оқу үшін жергілікті деректер серверін іске қосыңыз." : "Бап жүктелуде…"}</p>}
      <a href={href("/source/" + source.id, {s: source.start, e: source.end})}>Бапты толық оқу <span aria-hidden="true">↗</span></a>
    </div>
    <div className="study-foot"><span>Дереккөздің үзіндісі</span><code>{source.id}</code></div>
  </section>;
}

export function AskPage() {
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const cases = useCases();
  const health = useHealth();
  const modelDown = health.state === "degraded" && health.modelReady === false;
  const submit = () => {
    const q = text.trim();
    if (!q) { setError("Алдымен сұрағыңызды жазыңыз."); area.current?.focus(); return; }
    const tooLong = questionLengthError(q);
    if (tooLong) { setError(tooLong); area.current?.focus(); return; }
    setError("");
    navigate(href("/case/" + createCase(q)));
  };
  return <div className="ask-review">
    <div className="ask-desk">
      <section className="ask-work">
        <p className="ask-section">Қазақстан заңдары бойынша анықтама</p>
        <h1 data-page-heading tabIndex={-1}>Заңда қалай <br/>жазылған<span>?</span></h1>
        <p className="ask-intro">Жағдайыңызды өз сөзіңізбен сипаттаңыз. Дәлел заңнан тиісті үзіндіні тауып, жауабын қай бапқа сүйеніп бергенін көрсетеді.</p>
        <form className="ask-compose" onSubmit={e => {e.preventDefault(); submit();}}>
          <label htmlFor={id}>Сіздің жағдайыңыз немесе сұрағыңыз</label>
          <textarea id={id} ref={area} rows={3} value={text}
            aria-invalid={!!error} aria-describedby={error ? id+"-err" : undefined}
            placeholder="Мереке күні жұмыс істесем, демалыс күнін ала аламын ба?"
            onChange={e => {setText(e.target.value); if (error) setError("");}}
            onKeyDown={e => {if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {e.preventDefault(); submit();}}}/>
          {error && <p role="alert" id={id+"-err"}>{error}</p>}
          <div className="compose-bar">{text ? <button type="button" className="link-button" onClick={() => {setText(""); setError(""); area.current?.focus();}}>Мәтінді өшіру</button> : <span>Қазақша немесе латын әрпімен</span>}
            {text.length > 1450 && <span>{codePointLength(text.trim())} / {MAX_QUESTION}</span>}
            <button className="compose-go" type="submit">Жауап алу <span aria-hidden="true">→</span></button></div>
        </form>
        {modelDown && <p className="ask-note">Модель қосылғанша сұрақ бойынша табылған баптарды қарап шығуға болады.</p>}
        <div className="ask-topics"><h2>Мысалдан бастау</h2>{EXAMPLES.map((example, i) =>
          <button type="button" key={example.topic} title={example.text} onClick={() => {setText(example.text); setError(""); area.current?.focus();}}>{topics[i] ?? example.topic}</button>)}</div>
      </section>
      <SourcePreview />
    </div>
    <section className="ask-index" aria-label="Бөлімдер">
      <a href={href("/catalog")}><span><Icon name="search" size={22}/> Заңдар каталогы</span><small>41 акт · 12 277 бап</small><b aria-hidden="true">↗</b></a>
      <a href={href("/lab")}><span><Icon name="flag" size={22}/> Сарапшы зертханасы</span><small>Іздеу мен дәлелдерді салыстыру</small><b aria-hidden="true">↗</b></a>
    </section>
    {cases.length > 0 && <section className="ask-history"><h2>Осы сессиядағы сұрақтар</h2>
      <ul>{cases.slice(0, 3).map(c => <li key={c.id}><a href={href("/case/"+c.id)}>{c.versions[0]?.question}</a></li>)}</ul>
      <a href={href("/session")}>Сессияны ашу</a></section>}
  </div>;
}
