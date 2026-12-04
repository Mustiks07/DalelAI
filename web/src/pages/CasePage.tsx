import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Answer } from "../api/types";
import { addVersion, cancel, run, useCase, type CaseRecord, type CaseVersion, type RefinedPart } from "../state/session";
import { answerStatus, claimStatus, formatDateTime, seconds, shortSnapshot, versionLabel } from "../lib/labels";
import { hasChanges, wordDiff } from "../lib/diff";
import { href, navigate, rememberInCurrentEntry, type Route } from "../lib/router";
import { useElapsed } from "../lib/useElapsed";
import { ClaimCard, claimDomId, needsClarification, shownClaimStatus } from "../components/ClaimCard";
import { PassageItem } from "../components/Source";
import { Badge, Banner, ErrorPanel } from "../components/Status";
import { DiffText } from "../components/DiffText";
import { Icon } from "../components/Icon";
import { questionLengthError } from "../lib/question";
import { locatePart, matchRefinedClaim, staysInPart, type PartRange } from "../lib/parts";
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

  // "Осы бөлікті нақтылау": which claim of this version the refinement form is prepared for.
  // The nonce re-prepares the form when the same part is chosen again.
  const [partFocus, setPartFocus] = useState<PartFocus | null>(null);
  useEffect(() => setPartFocus(null), [c.id, current.index]);
  // Refinement is supported only for a live case with a finished answer; a reopened
  // report is immutable.
  const refinable = !c.imported && current.answer.state === "done";

  const focusRefine = () => {
    setPartFocus(null);
    refineRef.current?.scrollIntoView({ block: "center" });
    refineRef.current?.focus();
  };

  const showClaim = (index: number) => {
    const el = document.getElementById(claimDomId(current.index, index));
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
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

          {current.refined && <RefinedPartBanner c={c} v={current} onShowClaim={showClaim} />}

          <AnswerSection
            c={c}
            v={current}
            onRefinePart={refinable ? (claim) => setPartFocus({ claim, nonce: Date.now() }) : undefined}
            selectedPart={partFocus?.claim ?? null}
            targetClaim={targetClaim}
            caseHref={caseHref}
          />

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
            <RefineForm
              key={`${c.id}:${current.index}`}
              c={c}
              v={current}
              textareaRef={refineRef}
              focus={refinable ? partFocus : null}
              onClearFocus={() => setPartFocus(null)}
              onShowClaim={showClaim}
            />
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
  onRefinePart,
  selectedPart,
  targetClaim,
  caseHref,
}: {
  c: CaseRecord;
  v: CaseVersion;
  onRefinePart?: (claim: number) => void;
  selectedPart: number | null;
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
          <AnswerBody
            answer={a.data}
            c={c}
            v={v}
            onRefinePart={onRefinePart}
            selectedPart={selectedPart}
            targetClaim={targetClaim}
            remember={remember}
          />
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
  onRefinePart,
  selectedPart,
  targetClaim,
  remember,
}: {
  answer: Answer;
  c: CaseRecord;
  v: CaseVersion;
  onRefinePart?: (claim: number) => void;
  selectedPart: number | null;
  targetClaim: number | null;
  remember: (claim: number | null) => () => void;
}) {
  const st = answerStatus(answer.status);
  const base = c.versions.find(version => version.index === v.basedOn);
  const refinedIndex = v.refined ? matchRefinedClaim(base?.answer.data?.claims, answer.claims, v.refined) : null;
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
              onRefinePart={onRefinePart && needsClarification(claim) ? () => onRefinePart(i) : undefined}
              selected={selectedPart === i}
              refined={refinedIndex === i}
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

interface PartFocus {
  claim: number;
  nonce: number;
}

function RefinedPartBanner({ c, v, onShowClaim }: { c: CaseRecord; v: CaseVersion; onShowClaim: (index: number) => void }) {
  const r = v.refined!;
  const first = c.versions[0]!;
  const base = v.basedOn !== null ? c.versions.find((x) => x.index === v.basedOn) : undefined;
  const answer = v.answer.state === "done" ? v.answer.data : undefined;
  const now = answer ? matchRefinedClaim(base?.answer.data?.claims, answer.claims, r) : null;
  const before = claimStatus(r.status);
  const after = answer && now !== null ? shownClaimStatus(answer.claims[now]!) : null;
  return (
    <section className="card stack refined-part" aria-labelledby={`refined-${v.index}`}>
      <h2 id={`refined-${v.index}`} className="eyebrow" style={{ fontSize: "0.8125rem" }}>
        Нақтыланған бөлік
      </h2>
      <p style={{ margin: 0 }}>
        <span className="muted">{r.section || r.claim + 1}-бөлік:</span> <q lang="kk">{r.part}</q>
      </p>
      <dl className="meta">
        <dt>{base ? versionLabel(base.index, base.basedOn) : "Алдыңғы нұсқа"}</dt>
        <dd>
          <Badge tone={before.tone}>{before.label}</Badge>
        </dd>
        <dt>Осы нұсқа</dt>
        <dd>
          {after ? (
            <Badge tone={after.tone}>{after.label}</Badge>
          ) : v.answer.state === "pending" ? (
            "Жауап дайындалуда"
          ) : v.answer.state === "done" ? (
            "Жауапта бұл бөлік бөлек көрсетілмеген"
          ) : (
            "Жауап алынбады"
          )}
        </dd>
      </dl>
      <div className="cluster">
        <a className="btn btn-small" href={href(`/case/${c.id}`, { v: first.index })}>
          Бастапқы сұраққа оралу
        </a>
        {after && now !== null && (
          <button type="button" className="btn btn-small btn-ghost" onClick={() => onShowClaim(now)}>
            Осы бөліктің тұжырымына өту
          </button>
        )}
      </div>
    </section>
  );
}

function RefineForm({
  c,
  v,
  textareaRef,
  focus,
  onClearFocus,
  onShowClaim,
}: {
  c: CaseRecord;
  v: CaseVersion;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  focus: PartFocus | null;
  onClearFocus: () => void;
  onShowClaim: (index: number) => void;
}) {
  const id = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const [text, setText] = useState(v.question);
  const [placed, setPlaced] = useState<PartRange | null>(null);
  const tooLong = questionLengthError(text);
  const tokens = useMemo(() => tooLong ? [] : wordDiff(v.question, text), [v.question, text, tooLong]);
  const changed = hasChanges(tokens) && text.trim().length > 0;
  const busy = v.answer.state === "pending";
  const answer = v.answer.state === "done" ? v.answer.data : undefined;
  const chosen = focus && answer ? answer.claims[focus.claim] : undefined;
  const originalRange = chosen ? locatePart(v.question, chosen.part, chosen.section) : null;
  const ambiguous = originalRange?.how === "section" && answer?.claims.some((other, i) =>
    i !== focus?.claim && other.section === chosen?.section);
  const targetRange = ambiguous ? null : originalRange;
  const outside = Boolean(chosen && (!targetRange || !staysInPart(v.question, text, targetRange)));

  // Prepare the form for the chosen part: keep every other circumstance as written and
  // put the caret just before that part, so an added fact stays within it.
  useEffect(() => {
    if (!focus || !chosen) return;
    const range = targetRange ? locatePart(text, chosen.part, chosen.section) : null;
    setPlaced(range);
    sectionRef.current?.scrollIntoView({ block: "start" });
    const el = textareaRef.current;
    if (el) {
      el.focus({ preventScroll: true });
      const at = range ? range.start : el.value.length;
      el.setSelectionRange(at, at);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  const submit = () => {
    if (!changed || busy || outside) return;
    const refined: RefinedPart | undefined =
      focus && chosen
        ? { claim: focus.claim, part: chosen.part, section: chosen.section ?? null, status: chosen.status }
        : undefined;
    const index = addVersion(c.id, text.trim(), v.index, refined);
    navigate(href(`/case/${c.id}`, { v: index }));
  };

  const cancelPart = () => {
    if (!focus) return;
    const back = focus.claim;
    setText(v.question);
    setPlaced(null);
    onClearFocus();
    onShowClaim(back);
  };

  return (
    <section ref={sectionRef} className="card stack refine-form" aria-labelledby={`${id}-h`}>
      <div>
        <h2 id={`${id}-h`}>{chosen ? "Сұрақтың бір бөлігін нақтылау" : "Мән-жайды нақтылау"}</h2>
        <p className="small muted">
          Бір фактіні өзгертіңіз немесе қосыңыз (мысалы, «кесте бойынша» орнына «кестеден тыс»). Дәлел жаңа нұсқа құрып,
          негіздерді қайта тексереді. Алдыңғы нұсқа осы сессияда сақталады.
        </p>
      </div>
      {focus && chosen && answer && (
        <PartMap answer={answer} chosen={focus.claim} placed={placed} hintId={`${id}-part`} onShowClaim={onShowClaim} />
      )}
      <div className="field">
        <label htmlFor={`${id}-t`}>Нақтыланған мән-жай</label>
        <textarea
          id={`${id}-t`}
          ref={textareaRef}
          className="textarea"
          rows={5}
          aria-invalid={!!tooLong}
          aria-describedby={[tooLong ? id + "-length" : "", chosen ? id + "-part" : ""].filter(Boolean).join(" ") || undefined}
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
      {chosen && outside && <div className="panel small" role="status">
        <p>{targetRange ? "Өзгеріс таңдалған бөліктің шегінен шықты. Басқа бөліктерді бастапқы қалпына келтіріңіз немесе толық сұрақты нақтылаңыз."
          : "Бөліктің шекарасы анықталмады. Мәтінді толық сұрақ ретінде нақтылауға болады."}</p>
        <button type="button" className="link-button" onClick={() => { onClearFocus(); textareaRef.current?.focus(); }}>Толық сұрақты нақтылау</button>
      </div>}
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
        <button type="button" className="btn btn-primary" disabled={!changed || busy || outside} onClick={submit}>
          Жаңа нұсқаны тексеру
        </button>
        {changed && (
          <button type="button" className="btn btn-ghost" onClick={() => setText(v.question)}>
            Өзгерісті болдырмау
          </button>
        )}
        {chosen && (
          <button type="button" className="btn btn-ghost" onClick={cancelPart}>
            Нақтылаудан бас тарту
          </button>
        )}
        {busy && <span className="small muted">Ағымдағы жауап дайын болғанша күтіңіз.</span>}
      </div>
    </section>
  );
}

/** Which part is being clarified and which parts already have an answer with a quote. */
function PartMap({
  answer,
  chosen,
  placed,
  hintId,
  onShowClaim,
}: {
  answer: Answer;
  chosen: number;
  placed: PartRange | null;
  hintId: string;
  onShowClaim: (index: number) => void;
}) {
  const part = answer.claims[chosen]!;
  const st = shownClaimStatus(part);
  return (
    <div className="panel stack part-focus">
      <div>
        <p className="eyebrow">Нақтыланатын бөлік</p>
        <p className="claim-head" style={{ justifyContent: "flex-start", marginBottom: "var(--space-1)" }}>
          <Badge tone={st.tone}>{st.label}</Badge>
          <span className="small muted">{part.section || chosen + 1}-бөлік</span>
        </p>
        <p className="situation" lang="kk" style={{ marginBottom: "var(--space-2)" }}>
          <q>{part.part}</q>
        </p>
        <p className="small" id={hintId} style={{ margin: 0 }}>
          {placed
            ? "Курсор мәтіндегі осы бөліктің алдына қойылды. Осы бөлікке қатысты фактіні қосыңыз. Қалған сұрақтар жаңа нұсқаға бастапқы мәтінімен өтеді."
            : "Таңдалған бөліктің мәтіндегі орны анықталмады."}
        </p>
      </div>
      <div>
        <p className="eyebrow">Сұрақтың бөліктері</p>
        <ul className="part-map">
          {answer.claims.map((claim, i) => {
            const s = shownClaimStatus(claim);
            const quoted = claim.evidence.length > 0 && claim.status !== "missing";
            return (
              <li key={i} className={i === chosen ? "is-chosen" : undefined}>
                <Badge tone={s.tone}>{s.label}</Badge>
                <span className="part-map-text">
                  <span className="muted">{claim.section || i + 1}-бөлік:</span> <q lang="kk">{claim.part}</q>
                  <span className="small part-map-note">
                    {i === chosen
                      ? "Осы бөлік нақтыланады"
                      : quoted
                        ? `Дәйексөзбен жауап берілген (${claim.evidence.length})`
                        : "Дәйексөз жоқ"}
                  </span>
                </span>
                <button type="button" className="btn btn-small btn-ghost" onClick={() => onShowClaim(i)}>
                  Тұжырымды көру
                  <span className="visually-hidden">: {claim.section || i + 1}-бөлік</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
