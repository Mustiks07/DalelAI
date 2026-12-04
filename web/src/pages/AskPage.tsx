import { useId, useRef, useState } from "react";
import { createCase, useCases } from "../state/session";
import { useHealth } from "../state/health";
import { EXAMPLES } from "../lib/examples";
import { href, navigate } from "../lib/router";
import { formatDateTime } from "../lib/labels";
import { Icon } from "../components/Icon";

// Server limit (dalel/answer.py MAX_QUESTION), counted in code points; maxLength counts
// UTF-16 units, which is never fewer, so the field cannot exceed it.
export const MAX_QUESTION = 1800;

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
    setError(null);
    const caseId = createCase(q);
    navigate(href(`/case/${caseId}`));
  };

  return (
    <div className="page">
      <div className="split">
        <div>
          <p className="eyebrow">Құқықтық анықтама</p>
          <h1 tabIndex={-1} data-page-heading>
            Жағдайыңызды өз сөзіңізбен сипаттаңыз
          </h1>
          <p className="lead">
            Дәлел сұрағыңызды бөліктерге бөліп, әр тұжырымға заңнан нақты үзінді көрсетеді. Үзіндіні бастапқы бап
            ішінен ашып, өзіңіз тексере аласыз.
          </p>

          <form
            className="card stack"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="field">
              <label htmlFor={`${id}-q`}>Сіздің жағдайыңыз немесе сұрағыңыз</label>
              <textarea
                id={`${id}-q`}
                ref={area}
                className="textarea"
                rows={6}
                maxLength={MAX_QUESTION}
                value={text}
                aria-describedby={`${id}-hint${error ? ` ${id}-err` : ""}`}
                aria-invalid={error ? true : undefined}
                placeholder="Мысалы: Мереке күні жұмыс істедім. Оның орнына басқа демалыс күнін ала аламын ба?"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
              <span className="hint" id={`${id}-hint`}>
                Латын әрпімен немесе диакритикасыз жазсаңыз да болады. Жіберу: <span className="kbd">Ctrl</span>+
                <span className="kbd">Enter</span>. {text.length > MAX_QUESTION * 0.8 ? `${text.length} / ${MAX_QUESTION} таңба.` : ""}
              </span>
              {error && (
                <span id={`${id}-err`} role="alert" style={{ color: "var(--error-ink)", fontWeight: 600 }}>
                  {error}
                </span>
              )}
            </div>
            {modelDown && (
              <p className="small" style={{ color: "var(--missing-ink)" }}>
                Тіл моделі қазір қолжетімсіз: сұрақ жіберсеңіз, табылған баптар көрсетіледі, ал жауапты кейін қайталауға
                болады.
              </p>
            )}
            <div className="cluster">
              <button type="submit" className="btn btn-primary">
                Жауап алу
              </button>
              {text && (
                <button type="button" className="btn btn-ghost" onClick={() => setText("")}>
                  Мәтінді өшіру
                </button>
              )}
            </div>
          </form>

          <h2 style={{ marginTop: "var(--space-6)" }}>Мысалдар</h2>
          <p className="small muted">Мысалды таңдасаңыз, мәтін өрісіне қойылады. Оны өзгертіп барып жіберуге болады.</p>
          <ul className="examples">
            {EXAMPLES.map((ex) => (
              <li key={ex.topic}>
                <button
                  type="button"
                  className="example"
                  onClick={() => {
                    setText(ex.text);
                    setError(null);
                    area.current?.focus();
                  }}
                >
                  <span className="example-topic">{ex.topic}</span>
                  <span className="example-text">{ex.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <aside className="stack" aria-label="Қосымша">
          <section className="panel">
            <h2 className="small" style={{ fontSize: "var(--step-0)" }}>
              Заңдар каталогы
            </h2>
            <p className="small">Белгілі бір кодекс пен бапты атауы не нөмірі бойынша табыңыз. Каталог тіл моделінсіз де жұмыс істейді.</p>
            <a className="btn" href={href("/catalog")}>
              <Icon name="search" />
              Каталогты ашу
            </a>
          </section>
          <section className="panel small">
            <h2 style={{ fontSize: "var(--step-0)" }}>Дәлел нені біледі</h2>
            <p>
              Жауаптар тек конкурстық корпустағы 41 нормативтік актіге сүйенеді. Жеке ісіңіздің мәліметтері, брондау
              нөмірлері немесе корпуста жоқ тәртіп туралы басқа дереккөз керек.
            </p>
            <p>Бұл заң кеңесі емес. Маңызды шешім алдында заңгермен ақылдасыңыз.</p>
            <p className="muted">
              Сұрағыңыз тек осы компьютердегі жергілікті Дәлел серверіне жіберіледі және осы қойындыда ғана сақталады.
            </p>
          </section>
          {cases.length > 0 && (
            <section className="panel">
              <h2 style={{ fontSize: "var(--step-0)" }}>Осы сессиядағы сұрақтар</h2>
              <ul className="plain-list stack small">
                {cases.slice(0, 5).map((c) => (
                  <li key={c.id}>
                    <a href={href(`/case/${c.id}`)}>{c.versions[0]?.question.slice(0, 90)}{(c.versions[0]?.question.length ?? 0) > 90 ? "…" : ""}</a>
                    <span className="muted"> · {formatDateTime(c.createdAt)}</span>
                  </li>
                ))}
              </ul>
              <p className="small" style={{ marginTop: "var(--space-3)", marginBottom: 0 }}>
                <a href={href("/session")}>Барлығы және сессияны тазалау</a>
              </p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
