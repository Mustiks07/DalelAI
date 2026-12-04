import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Answer } from "../api/types";
import { addVersion, cancel, run, useCase, type CaseRecord, type CaseVersion } from "../state/session";
import { answerStatus, formatDateTime, seconds, shortSnapshot, versionLabel } from "../lib/labels";
import { hasChanges, wordDiff } from "../lib/diff";
import { href, navigate, rememberInCurrentEntry, type Route } from "../lib/router";
import { useElapsed } from "../lib/useElapsed";
import { ClaimCard, claimDomId } from "../components/ClaimCard";
import { PassageItem } from "../components/Source";
import { Badge, Banner, ErrorPanel } from "../components/Status";
import { DiffText } from "../components/DiffText";
import { Icon } from "../components/Icon";
import { questionLengthError } from "../lib/question";
import { NotFound } from "./NotFound";

export function CasePage({ route }: { route: Route }) {
  const caseId = route.path[1];
  const c = useCase(caseId);
  if (!c) return <NotFound what="Бұл сұрақ осы сессияда жоқ. Мүмкін, сессия тазаланған немесе қойынды жабылған." />;
  return <CaseView c={c} route={route} />;
}

function CaseView({ c, route }: { c: CaseRecord; route: Route }) {
  const requested = Number(route.params.get("v"));
  const current = c.versions.find((v) => v.index === requested) ?? c.versions[c.versions.length - 1]!;
  const targetClaim = route.params.has("claim") ? Number(route.params.get("claim")) : null;
  const refineRef = useRef<HTMLTextAreaElement>(null);

  const caseHref = (extra?: Record<string, string | number | null>) =>
    href(`/case/${c.id}`, { v: current.index, ...extra });

  // Returning from a source: bring the conclusion it was opened from back into view.
  useEffect(() => {
    if (targetClaim === null || current.answer.state !== "done") return;
    const el = document.getElementById(claimDomId(current.index, targetClaim));
    if (el) {
      el.scrollIntoView({ block: "center" });
      el.focus({ preventScroll: true });
    }
  }, [targetClaim, current.index, current.answer.state]);

  const focusRefine = () => {
    refineRef.current?.scrollIntoView({ block: "center" });
    refineRef.current?.focus();
  };

  const answer = current.answer.data;
  const st = answer ? answerStatus(answer.status) : null;
  const previous = current.basedOn !== null ? c.versions.find((v) => v.index === current.basedOn) : undefined;

  return (
    <div className="page">
      <p className="eyebrow">
        {versionLabel(current.index, current.basedOn)} · {formatDateTime(current.createdAt)}
        {c.imported ? " · файлдан ашылған анықтама" : ""}
      </p>
      <h1 tabIndex={-1} data-page-heading>
        Жағдайыңыз бойынша жауап
      </h1>

      {c.versions.length > 1 && (
        <nav aria-label="Мән-жай нұсқалары" className="toolbar">
          <div className="segmented" role="group" aria-label="Нұсқаны таңдау">
            {c.versions.map((v) => (
              <button
                key={v.index}
                type="button"
                aria-pressed={v.index === current.index}
                onClick={() => navigate(href(`/case/${c.id}`, { v: v.index }), { replace: true })}
              >
                {versionLabel(v.index, v.basedOn)}
              </button>
            ))}
          </div>
          <a className="btn btn-small" href={href(`/case/${c.id}/compare`, { a: c.versions[0]!.index, b: current.index === c.versions[0]!.index ? c.versions[c.versions.length - 1]!.index : current.index })}>
            Нұсқаларды салыстыру
          </a>
        </nav>
      )}

      {c.imported && (
        <Banner tone="neutral" title="Сақталған анықтама">
          <p className="small">
            Бұл анықтама «{c.imported.fileName}» файлынан ашылды ({formatDateTime(c.imported.savedAt)} сақталған). Тұжырымдар мен
            дәйексөздер сол кездегі күйінде көрсетілген және қайта есептелмейді.
          </p>
        </Banner>
      )}

      <div className="split" style={{ marginTop: "var(--space-4)" }}>
        <div className="stack">
          <section className="card" aria-labelledby="situation-h">
            <h2 id="situation-h" className="eyebrow" style={{ fontSize: "0.8125rem" }}>
              Сіздің сөзіңіз
            </h2>
            <p className="situation" lang="kk">
              {previous ? <DiffText tokens={wordDiff(previous.question, current.question)} /> : current.question}
            </p>
            {previous && (
              <p className="small muted" style={{ marginBottom: 0 }}>
                {versionLabel(previous.index, previous.basedOn)} нұсқасымен салыстырғанда өзгерген сөздер белгіленген.
              </p>
            )}
          </section>

          <AnswerSection c={c} v={current} onRefine={c.imported ? undefined : focusRefine} targetClaim={targetClaim} caseHref={caseHref} />

          {current.answer.state === "done" && (
            <div className="mobile-actions cluster">
              <a className="btn" href={href(`/case/${c.id}/audit`, { v: current.index })}>Дәйексөздерді тексеру</a>
              <a className="btn btn-primary" href={href(`/case/${c.id}/report`, { v: current.index })}>
                <Icon name="print" />
                Анықтаманы қарау
              </a>
              <a className="btn" href={href(`/case/${c.id}/letter`, { v: current.index })}>Өтініш жобасын әзірлеу</a>
              {!c.imported && (
                <button type="button" className="btn" onClick={focusRefine}>
                  Мән-жайды нақтылау
                </button>
              )}
            </div>
          )}

          {!c.imported && (
            <RefineForm key={`${c.id}:${current.index}`} c={c} v={current} textareaRef={refineRef} />
          )}
        </div>

        <aside className="stack" aria-label="Әрекеттер мен мәліметтер">
          <section className="panel stack">
            <h2 style={{ fontSize: "var(--step-0)", margin: 0 }}>Әрекеттер</h2>
            {current.answer.state === "done" && <a className="btn" href={href(`/case/${c.id}/audit`, { v: current.index })}>Дәйексөздерді тексеру</a>}
            <a
              className="btn btn-primary"
              href={href(`/case/${c.id}/report`, { v: current.index })}
              aria-disabled={current.answer.state !== "done"}
              onClick={(e) => current.answer.state !== "done" && e.preventDefault()}
            >
              <Icon name="print" />
              Анықтаманы қарау және басып шығару
            </a>
            {current.answer.state === "done" && (
              <a className="btn" href={href(`/case/${c.id}/letter`, { v: current.index })}>Өтініш жобасын әзірлеу</a>
            )}
            {!c.imported && (
              <button type="button" className="btn" onClick={focusRefine}>
                Мән-жайды нақтылау
              </button>
            )}
            <a className="btn btn-ghost" href={href("/")}>
              Жаңа сұрақ
            </a>
          </section>
          {answer && st && (
            <section className="panel small">
              <h2 style={{ fontSize: "var(--step-0)" }}>Техникалық мәліметтер</h2>
              <dl className="meta">
                <dt>Нәтиже</dt>
                <dd>{st.label}</dd>
                <dt>Іздеу режимі</dt>
                <dd>{answer.mode}</dd>
                <dt>Уақыт</dt>
                <dd>{seconds(answer.latency_s * 1000)}</dd>
                <dt>Модельге сұрау</dt>
                <dd>{answer.llm_calls}</dd>
                <dt>Берілген үзінді</dt>
                <dd>{answer.retrieved.length}</dd>
                <dt>Корпус нұсқасы</dt>
                <dd>
                  <code title={answer.snapshot}>{shortSnapshot(answer.snapshot)}</code>
                </dd>
              </dl>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

function AnswerSection({
  c,
  v,
  onRefine,
  targetClaim,
  caseHref,
}: {
  c: CaseRecord;
  v: CaseVersion;
  onRefine?: () => void;
  targetClaim: number | null;
  caseHref: (extra?: Record<string, string | number | null>) => string;
}) {
  const a = v.answer;
  const pending = a.state === "pending";
  const elapsed = useElapsed(a.startedAt, pending);

  // Opening a source remembers which conclusion it came from in this history entry.
  const remember = (claim: number | null) => () => rememberInCurrentEntry(caseHref({ claim }));

  return (
    <section aria-labelledby="answer-h" className="stack">
      <h2 id="answer-h" className="visually-hidden">
        Жауап
      </h2>
      <div aria-live="polite" className="stack">
        {pending && (
          <div className="card" role="status">
            <p className="banner-title" style={{ color: "var(--ink)" }}>
              <span className="spinner" aria-hidden="true" />
              Жауап дайындалуда · {seconds(elapsed)}
            </p>
            <ol className="progress-steps small">
              <li className="step-done">
                <Icon name="supported" size={16} /> Сұрақ қабылданды
              </li>
              <li className={v.search.state === "done" ? "step-done" : undefined}>
                {v.search.state === "done" ? <Icon name="supported" size={16} /> : <span className="spinner" aria-hidden="true" />}
                {v.search.state === "done"
                  ? `Заңнан ${v.search.items.length} үзінді табылды — оларды төменде қазір ашуға болады`
                  : v.search.state === "error"
                    ? "Үзінділерді іздеу сәтсіз аяқталды"
                    : "Заңнан үзінділер ізделуде"}
              </li>
              <li>
                <span className="spinner" aria-hidden="true" /> Жергілікті модель жауап дайындап жатыр. Осы кезде төменнен
                табылған баптарды ашып оқуға болады.
              </li>
            </ol>
            <div className="cluster" style={{ marginTop: "var(--space-3)" }}>
              <button type="button" className="btn" onClick={() => cancel(c.id, v.index)}>
                <Icon name="stop" />
                Тоқтату
              </button>
            </div>
          </div>
        )}

        {a.state === "error" && a.error && (
          <ErrorPanel
            error={a.error}
            onRetry={c.imported ? undefined : () => run(c.id, v.index, { answerOnly: true })}
            retryLabel={a.error.kind === "aborted" ? "Қайта жіберу" : "Жауапты қайталау"}
          >
            {v.search.state === "done" && v.search.items.length > 0 && (
              <p className="small">Төменде табылған {v.search.items.length} үзіндіні ашып, бапты өзіңіз оқи аласыз.</p>
            )}
          </ErrorPanel>
        )}

        {a.state === "done" && a.data && (
          <AnswerBody answer={a.data} c={c} v={v} onRefine={onRefine} targetClaim={targetClaim} remember={remember} />
        )}
      </div>

      <FoundPassages v={v} answer={a.data} c={c} remember={remember(null)} />
    </section>
  );
}

function AnswerBody({
  answer,
  c,
  v,
  onRefine,
  targetClaim,
  remember,
}: {
  answer: Answer;
  c: CaseRecord;
  v: CaseVersion;
  onRefine?: () => void;
  targetClaim: number | null;
  remember: (claim: number | null) => () => void;
}) {
  const st = answerStatus(answer.status);
  const missing = answer.claims.filter((x) => x.status === "missing" || x.status === "conditional").length;
  return (
    <>
      <div className={`banner tone-${st.tone}`}>
        <p className="banner-title">
          <Badge tone={st.tone}>{st.label}</Badge>
        </p>
        <p className="small">{st.hint}</p>
        {answer.abstain && (
          <p className="small">
            Бұл — құқықтық нәтиже: корпустан негіз табылмағандықтан Дәлел жауап бермеді. Жүйе ақаулығы емес.
          </p>
        )}
      </div>

      {answer.answer && (
        <section className="card" aria-labelledby={`short-${v.index}`}>
          <h2 id={`short-${v.index}`} className="eyebrow" style={{ fontSize: "0.8125rem" }}>
            Қысқа жауап
          </h2>
          <p style={{ fontSize: "var(--step-1)", marginBottom: 0 }}>{answer.answer}</p>
        </section>
      )}

      {answer.claims.length > 0 && (
        <section aria-labelledby={`claims-${v.index}`} className="stack">
          <div className="section-head" style={{ marginTop: "var(--space-4)" }}>
            <h2 id={`claims-${v.index}`}>Әр бөлік бойынша</h2>
            {missing > 0 && <span className="small muted">Нақтылауды қажет ететін бөлік: {missing}</span>}
          </div>
          {answer.claims.map((claim, i) => (
            <ClaimCard
              key={i}
              claim={claim}
              index={i}
              version={v.index}
              answer={answer}
              target={targetClaim === i}
              from={(ev) => `case.${c.id}.${v.index}.${i}.${ev}`}
              articles={c.articles}
              onOpenSource={remember(i)}
              onRefine={onRefine}
            />
          ))}
        </section>
      )}
    </>
  );
}

function FoundPassages({
  v,
  answer,
  c,
  remember,
}: {
  v: CaseVersion;
  answer?: Answer;
  c: CaseRecord;
  remember: () => void;
}) {
  const s = v.search;
  const cited = new Set(answer?.citations ?? []);
  const given = new Set(answer?.retrieved ?? []);
  const open = v.answer.state !== "done";
  if (s.state === "idle") return null;
  return (
    <details className="disclosure card" open={open || undefined} id={`found-${v.index}`}>
      <summary>
        Табылған үзінділер{s.state === "done" ? ` (${s.items.length})` : ""}
        <span className="small muted" style={{ fontWeight: 400 }}>
          — жақсартылған іздеу (C), модельсіз жұмыс істейді
        </span>
      </summary>
      <div className="stack" style={{ marginTop: "var(--space-3)" }}>
        {s.state === "pending" && (
          <div className="stack" aria-hidden="true">
            <div className="skeleton" style={{ width: "70%" }} />
            <div className="skeleton" style={{ width: "90%" }} />
            <div className="skeleton" style={{ width: "60%" }} />
          </div>
        )}
        {s.state === "error" && s.error && <ErrorPanel error={s.error} onRetry={c.imported ? undefined : () => run(c.id, v.index)} />}
        {s.state === "done" && s.items.length === 0 && (
          <p>Іздеу бос нәтиже берді: корпуста бұл сұрақтың сөздеріне сәйкес үзінді жоқ.</p>
        )}
        {s.state === "done" && s.items.length > 0 && (
          <ol className="result-list" aria-label="Табылған үзінділер тізімі">
            {s.items.map((p, i) => (
              <PassageItem
                key={p.chunk_id}
                passage={p}
                rank={i + 1}
                from={`found.${c.id}.${v.index}`}
                cited={cited.has(p.doc_id)}
                given={given.has(p.chunk_id)}
                onOpen={remember}
              />
            ))}
          </ol>
        )}
      </div>
    </details>
  );
}

function RefineForm({
  c,
  v,
  textareaRef,
}: {
  c: CaseRecord;
  v: CaseVersion;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const id = useId();
  const [text, setText] = useState(v.question);
  const tooLong = questionLengthError(text);
  const tokens = useMemo(() => tooLong ? [] : wordDiff(v.question, text), [v.question, text, tooLong]);
  const changed = hasChanges(tokens) && text.trim().length > 0;
  const busy = v.answer.state === "pending";

  const submit = () => {
    if (!changed || busy) return;
    const index = addVersion(c.id, text.trim(), v.index);
    navigate(href(`/case/${c.id}`, { v: index }));
  };

  return (
    <section className="card stack" aria-labelledby={`${id}-h`}>
      <div>
        <h2 id={`${id}-h`}>Мән-жайды нақтылау</h2>
        <p className="small muted">
          Бір фактіні өзгертіңіз немесе қосыңыз (мысалы, «кесте бойынша» орнына «кестеден тыс»). Дәлел жаңа нұсқа құрып,
          негіздерді қайта тексереді. Алдыңғы нұсқа осы сессияда сақталады.
        </p>
      </div>
      <div className="field">
        <label htmlFor={`${id}-t`}>Нақтыланған мән-жай</label>
        <textarea
          id={`${id}-t`}
          ref={textareaRef}
          className="textarea"
          rows={5}
          aria-invalid={!!tooLong}
          aria-describedby={tooLong ? id + "-length" : undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
      </div>
      {tooLong && <p id={id + "-length"} role="alert">{tooLong}</p>}
      {changed && (
        <div className="panel small" aria-live="polite">
          <p className="eyebrow">Өзгеріс</p>
          <p className="situation" style={{ marginBottom: 0 }}>
            <DiffText tokens={tokens} />
          </p>
        </div>
      )}
      <div className="cluster">
        <button type="button" className="btn btn-primary" disabled={!changed || busy} onClick={submit}>
          Жаңа нұсқаны тексеру
        </button>
        {changed && (
          <button type="button" className="btn btn-ghost" onClick={() => setText(v.question)}>
            Өзгерісті болдырмау
          </button>
        )}
        {busy && <span className="small muted">Ағымдағы жауап дайын болғанша күтіңіз.</span>}
      </div>
    </section>
  );
}
