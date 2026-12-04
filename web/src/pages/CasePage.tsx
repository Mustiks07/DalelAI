import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Answer } from "../api/types";
import { addVersion, cancel, run, useCase, type CaseRecord, type CaseVersion, type RefinedPart } from "../state/session";
import { answerStatus, claimStatus, formatDateTime, seconds, shortSnapshot, versionLabel } from "../lib/labels";
import { hasChanges, wordDiff } from "../lib/diff";
import { href, navigate, rememberInCurrentEntry, type Route } from "../lib/router";
import { useElapsed } from "../lib/useElapsed";
import { ClaimCard, claimDomId, needsClarification, shownClaimStatus } from "../components/ClaimCard";
import { CitationChip, SourceDrawer, type CaseSource } from "../components/SourceDrawer";
import "./CaseSource.css";
import { PassageItem } from "../components/Source";
import { Badge, ErrorPanel } from "../components/Status";
import { DiffText } from "../components/DiffText";
import { Icon } from "../components/Icon";
import { questionLengthError } from "../lib/question";
import { locatePart, matchRefinedClaim, staysInPart, type PartRange } from "../lib/parts";
import { NotFound } from "./NotFound";
import { t } from "../i18n";
import { tx } from "../i18n/tx";

export function CasePage({ route }: { route: Route }) {
  const caseId = route.path[1];
  const c = useCase(caseId);
  if (!c) return <NotFound what={t("case.notFound")} />;
  return <CaseView key={c.id + ":" + (route.params.get("v") ?? "")} c={c} route={route} />;
}

function CaseView({ c, route }: { c: CaseRecord; route: Route }) {
  const requested = Number(route.params.get("v"));
  const current = c.versions.find((v) => v.index === requested) ?? c.versions[c.versions.length - 1]!;
  const [sourceKey, setSourceKey] = useState(route.params.get("src"));
  const sourceOrigin = useRef(route.params.get("origin") === "card" ? "card" : "chip");
  const targetClaim = route.params.has("claim") ? Number(route.params.get("claim")) : null;
  const refineRef = useRef<HTMLTextAreaElement>(null);

  const caseHref = (extra?: Record<string, string | number | null>) =>
    href(`/case/${c.id}`, { v: current.index, ...extra });

  // Returning from a source: bring the conclusion it was opened from back into view.
  useEffect(() => {
    if (route.params.has("src") || targetClaim === null || current.answer.state !== "done") return;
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
  const sources: CaseSource[] = useMemo(() => answer?.claims.flatMap((claim, ci) =>
    claim.evidence.map((evidence, ei) => ({
      key: ci + "." + ei, claim: ci, evidence, from: `case.${c.id}.${current.index}.${ci}.${ei}`,
    }))) ?? [], [answer, c.id, current.index]);
  const active = sources.findIndex(item => item.key === sourceKey);
  const selectSource = (item: CaseSource, origin?: "chip" | "card") => {
    if (origin) sourceOrigin.current = origin;
    setSourceKey(item.key);
    rememberInCurrentEntry(caseHref({ src: item.key, claim: item.claim, origin: sourceOrigin.current === "card" ? "card" : null }));
  };
  const closeSource = () => {
    const item = sources[active];
    setSourceKey(null);
    rememberInCurrentEntry(caseHref({ claim: item?.claim ?? null }));
    const attribute = sourceOrigin.current === "card" ? "data-citation-card" : "data-citation-key";
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[${attribute}="${item?.key}"]`)?.focus());
  };
  const st = answer ? answerStatus(answer.status) : null;
  const previous = current.basedOn !== null ? c.versions.find((v) => v.index === current.basedOn) : undefined;

  return (
    <div className={`case-workspace${active >= 0 ? " case-source-open" : ""}`}>
    <div className="case-column">
      <h1 className="visually-hidden" tabIndex={-1} data-page-heading>
        {t("case.heading")}
      </h1>

      {c.versions.length > 1 && (
        <nav aria-label={t("case.versionsNav")} className="toolbar">
          <div className="segmented" role="group" aria-label={t("case.chooseVersion")}>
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
            {t("case.compareVersions")}
          </a>
        </nav>
      )}

      <div className="case-layout">
        <div className="stack">
          <section className="case-question" aria-labelledby="situation-h">
            <h2 id="situation-h" className="visually-hidden">
              {t("case.yourWords")}
            </h2>
            <p className="situation" lang="kk" translate="no">
              {previous ? <DiffText tokens={wordDiff(previous.question, current.question)} /> : current.question}
            </p>
            {previous && (
              <p className="small muted" style={{ marginBottom: 0 }}>
                {t("case.changedSince", { version: versionLabel(previous.index, previous.basedOn) })}
              </p>
            )}
          </section>

          {c.imported && <details className="case-archive">
            <summary><span>{t("case.savedReport")}</span></summary>
            <p>{tx("case.importedNote", { file: <span translate="no">«{c.imported.fileName}»</span>, date: formatDateTime(c.imported.savedAt) })}</p>
          </details>}
          {current.refined && <RefinedPartBanner c={c} v={current} onShowClaim={showClaim} />}

          <AnswerSection
            c={c}
            v={current}
            onRefinePart={refinable ? (claim) => setPartFocus({ claim, nonce: Date.now() }) : undefined}
            selectedPart={partFocus?.claim ?? null}
            targetClaim={targetClaim}
            caseHref={caseHref}
            citations={{ sources, active: sourceKey, open: (item, origin = "chip") => item.key === sourceKey ? closeSource() : selectSource(item, origin) }}
          />

          {current.answer.state === "done" && (
            <div className="case-actions cluster">
              <a className="btn" href={href(`/case/${c.id}/audit`, { v: current.index })}>{t("case.action.audit")}</a>
              <a className="btn btn-primary" href={href(`/case/${c.id}/report`, { v: current.index })}>
                <Icon name="print" />
                {t("case.action.report")}
              </a>
              <a className="btn" href={href(`/case/${c.id}/letter`, { v: current.index })}>{t("case.action.letter")}</a>
              {!c.imported && (
                <button type="button" className="btn" onClick={focusRefine}>
                  {t("case.action.refine")}
                </button>
              )}
            </div>
          )}

          {!c.imported && (
            <details className="case-refine-disclosure" open={current.answer.state !== "pending" || undefined}>
            <summary hidden={current.answer.state !== "pending"}>{t("case.action.refine")}</summary>
            <RefineForm
              key={`${c.id}:${current.index}`}
              c={c}
              v={current}
              textareaRef={refineRef}
              focus={refinable ? partFocus : null}
              onClearFocus={() => setPartFocus(null)}
              onShowClaim={showClaim}
            />
            </details>
          )}
        </div>

        <aside hidden={!answer} className="case-details" aria-label={t("case.details")}>
          <a href={href("/")}>{t("crumb.newQuestion")}</a>
          {answer && st && (
            <details className="disclosure small">
              <summary>{t("case.technical")}</summary>
              <p className="case-edition">
                {versionLabel(current.index, current.basedOn)} · {formatDateTime(current.createdAt)}
                {c.imported ? ` · ${t("case.fromFile")}` : ""}
              </p>
              <dl className="meta">
                <dt>{t("case.meta.result")}</dt>
                <dd>{st.label}</dd>
                <dt>{t("case.meta.mode")}</dt>
                <dd>{answer.mode}</dd>
                <dt>{t("case.meta.time")}</dt>
                <dd>{seconds(answer.latency_s * 1000)}</dd>
                <dt>{t("case.meta.calls")}</dt>
                <dd>{answer.llm_calls}</dd>
                <dt>{t("case.meta.passages")}</dt>
                <dd>{answer.retrieved.length}</dd>
                <dt>{t("case.meta.snapshot")}</dt>
                <dd>
                  <code title={answer.snapshot}>{shortSnapshot(answer.snapshot)}</code>
                </dd>
              </dl>
            </details>
          )}
        </aside>
      </div>
    </div>
    {active >= 0 && <SourceDrawer sources={sources} index={active} onSelect={selectSource} onClose={closeSource} />}
    </div>
  );
}

interface CitationActions {
  sources: CaseSource[];
  active: string | null;
  open: (item: CaseSource, origin?: "chip" | "card") => void;
}

function AnswerSection({
  c,
  v,
  onRefinePart,
  selectedPart,
  targetClaim,
  caseHref,
  citations,
}: {
  c: CaseRecord;
  v: CaseVersion;
  onRefinePart?: (claim: number) => void;
  selectedPart: number | null;
  targetClaim: number | null;
  citations: CitationActions;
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
        {t("title.answer")}
      </h2>
      <div aria-live="polite" className="stack">
        {pending && (
          <div className="case-progress" role="status">
            <p className="banner-title" style={{ color: "var(--ink)" }}>
              <span className="spinner" aria-hidden="true" />
              {t("case.progress", { time: seconds(elapsed) })}
            </p>
            <ol className="progress-steps small">
              <li className="step-done">
                <Icon name="supported" size={16} /> {t("case.step.received")}
              </li>
              <li className={v.search.state === "done" ? "step-done" : undefined}>
                {v.search.state === "error" ? <Icon name="error" size={16} /> : v.search.state === "done" ? <Icon name="supported" size={16} /> : <span className="spinner" aria-hidden="true" />}
                {v.search.state === "done"
                  ? t("case.step.found", { n: v.search.items.length })
                  : v.search.state === "error"
                    ? t("case.step.searchFailed")
                    : t("case.step.searching")}
              </li>
              <li>
                <span className="spinner" aria-hidden="true" /> {t("case.step.waiting")}
              </li>
            </ol>
            <div className="cluster" style={{ marginTop: "var(--space-3)" }}>
              <button type="button" className="btn" onClick={() => cancel(c.id, v.index)}>
                <Icon name="stop" />
                {t("case.stop")}
              </button>
            </div>
          </div>
        )}

        {a.state === "error" && a.error && (
          <ErrorPanel
            error={a.error}
            onRetry={c.imported ? undefined : () => run(c.id, v.index, { answerOnly: true })}
            retryLabel={a.error.kind === "aborted" ? t("case.resend") : t("case.retryAnswer")}
          >
            {v.search.state === "done" && v.search.items.length > 0 && (
              <p className="small">{t("case.openFound", { n: v.search.items.length })}</p>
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
            citations={citations}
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
  citations,
}: {
  citations: CitationActions;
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
      <div className={`case-verdict tone-${st.tone}`}>
        <p className="banner-title">
          <Badge tone={st.tone}>{st.label}</Badge>
        </p>
        <p className="small">{st.hint}</p>
        {answer.abstain && (
          <p className="small">
            {t("case.abstainNote")}
          </p>
        )}
        {answer.llm_calls === 0 && (
          <p className="small" data-no-model-call>
            {t("case.noModelCall")}
          </p>
        )}
      </div>

      {answer.answer && (
        <section className="case-narrative" aria-labelledby={`short-${v.index}`}>
          <h2 id={`short-${v.index}`} className="visually-hidden">
            {t("case.shortAnswer")}
          </h2>
          <AnswerNarrative answer={answer} citations={citations} />
        </section>
      )}

      {!answer.answer && <AnswerNarrative answer={answer} citations={citations} />}

      {answer.claims.length > 0 && (
        <section aria-labelledby={`claims-${v.index}`} className="stack">
          <div className="section-head" style={{ marginTop: "var(--space-4)" }}>
            <h2 id={`claims-${v.index}`}>{t("case.byPart")}</h2>
            {missing > 0 && <span className="small muted">{t("case.needClarify", { n: missing })}</span>}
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
              onPreview={ei => {
                const item = citations.sources.find(source => source.key === i + "." + ei);
                if (item) citations.open(item, "card");
              }}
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

function AnswerNarrative({ answer, citations }: { answer: Answer; citations: CitationActions }) {
  const chips = (items: CaseSource[]) => items.map(item =>
    <CitationChip key={item.key} item={item} active={citations.active === item.key} onOpen={citations.open} />);
  const texts = answer.claims.map(c => c.text.trim());
  const normalize = (s: string) => s.trim().replace(/\s+/g, " ");
  if (texts.length && texts.every(Boolean) && normalize(texts.join(" ")) === normalize(answer.answer)) {
    return <div className="case-narrative-text">{texts.map((text, i) => <p key={i}>
      <span lang="kk" translate="no">{text}</span> {chips(citations.sources.filter(item => item.claim === i))}
    </p>)}</div>;
  }
  return <>{answer.answer && <p className="case-narrative-text" lang="kk" translate="no">{answer.answer}</p>}
    {citations.sources.length > 0 && <div className="case-chip-list" aria-label={t("case.claimSources")}>
      {chips(citations.sources)}</div>}</>;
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
  const open = v.answer.state === "error";
  if (s.state === "idle") return null;
  return (
    <details className="disclosure card" open={open || undefined} id={`found-${v.index}`}>
      <summary>
        {t("case.found")}{s.state === "done" ? ` (${s.items.length})` : ""}
        <span className="small muted" style={{ fontWeight: 400 }}>
          {t("case.foundNote")}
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
          <p>{t("case.foundEmpty")}</p>
        )}
        {s.state === "done" && s.items.length > 0 && (
          <ol className="result-list" aria-label={t("case.foundList")}>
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
        {t("case.refinedPart")}
      </h2>
      <p style={{ margin: 0 }}>
        <span className="muted">{t("part.nLabel", { n: r.section || r.claim + 1 })}</span> <q lang="kk" translate="no">{r.part}</q>
      </p>
      <dl className="meta">
        <dt>{base ? versionLabel(base.index, base.basedOn) : t("case.previousVersion")}</dt>
        <dd>
          <Badge tone={before.tone}>{before.label}</Badge>
        </dd>
        <dt>{t("case.thisVersion")}</dt>
        <dd>
          {after ? (
            <Badge tone={after.tone}>{after.label}</Badge>
          ) : v.answer.state === "pending" ? (
            t("case.answerPending")
          ) : v.answer.state === "done" ? (
            t("case.partNotShown")
          ) : (
            t("case.noAnswer")
          )}
        </dd>
      </dl>
      <div className="cluster">
        <a className="btn btn-small" href={href(`/case/${c.id}`, { v: first.index })}>
          {t("case.backToOriginal")}
        </a>
        {after && now !== null && (
          <button type="button" className="btn btn-small btn-ghost" onClick={() => onShowClaim(now)}>
            {t("case.goToClaim")}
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
        <h2 id={`${id}-h`}>{chosen ? t("refine.headingPart") : t("refine.heading")}</h2>
        <p className="small muted">
          {t("refine.lead")}
        </p>
      </div>
      {focus && chosen && answer && (
        <PartMap answer={answer} chosen={focus.claim} placed={placed} hintId={`${id}-part`} onShowClaim={onShowClaim} />
      )}
      <div className="field">
        <label htmlFor={`${id}-t`}>{t("refine.fieldLabel")}</label>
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
        <p>{targetRange ? t("refine.outside") : t("refine.noBoundary")}</p>
        <button type="button" className="link-button" onClick={() => { onClearFocus(); textareaRef.current?.focus(); }}>{t("refine.whole")}</button>
      </div>}
      {tooLong && <p id={id + "-length"} role="alert">{tooLong}</p>}
      {changed && (
        <div className="panel small" aria-live="polite">
          <p className="eyebrow">{t("refine.change")}</p>
          <p className="situation" lang="kk" translate="no" style={{ marginBottom: 0 }}>
            <DiffText tokens={tokens} />
          </p>
        </div>
      )}
      <div className="cluster">
        <button type="button" className="btn btn-primary" disabled={!changed || busy || outside} onClick={submit}>
          {t("refine.submit")}
        </button>
        {changed && (
          <button type="button" className="btn btn-ghost" onClick={() => setText(v.question)}>
            {t("refine.undo")}
          </button>
        )}
        {chosen && (
          <button type="button" className="btn btn-ghost" onClick={cancelPart}>
            {t("refine.cancelPart")}
          </button>
        )}
        {busy && <span className="small muted">{t("refine.wait")}</span>}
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
        <p className="eyebrow">{t("part.focus")}</p>
        <p className="claim-head" style={{ justifyContent: "flex-start", marginBottom: "var(--space-1)" }}>
          <Badge tone={st.tone}>{st.label}</Badge>
          <span className="small muted">{t("part.n", { n: part.section || chosen + 1 })}</span>
        </p>
        <p className="situation" lang="kk" translate="no" style={{ marginBottom: "var(--space-2)" }}>
          <q>{part.part}</q>
        </p>
        <p className="small" id={hintId} style={{ margin: 0 }}>
          {placed
            ? t("part.placed")
            : t("part.notPlaced")}
        </p>
      </div>
      <div>
        <p className="eyebrow">{t("part.list")}</p>
        <ul className="part-map">
          {answer.claims.map((claim, i) => {
            const s = shownClaimStatus(claim);
            const quoted = claim.evidence.length > 0 && claim.status !== "missing";
            return (
              <li key={i} className={i === chosen ? "is-chosen" : undefined}>
                <Badge tone={s.tone}>{s.label}</Badge>
                <span className="part-map-text">
                  <span className="muted">{t("part.nLabel", { n: claim.section || i + 1 })}</span> <q lang="kk" translate="no">{claim.part}</q>
                  <span className="small part-map-note">
                    {i === chosen
                      ? t("part.chosen")
                      : quoted
                        ? t("part.quoted", { n: claim.evidence.length })
                        : t("part.noQuote")}
                  </span>
                </span>
                <button type="button" className="btn btn-small btn-ghost" onClick={() => onShowClaim(i)}>
                  {t("part.showClaim")}
                  <span className="visually-hidden">: {t("part.n", { n: claim.section || i + 1 })}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
