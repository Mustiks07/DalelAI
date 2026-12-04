import { TrialProjection } from "../components/TrialProjection";
import { useId, useMemo, useState } from "react";
import { t, type Key } from "../i18n";
import type { Passage, SentSource, TrialResult } from "../api/types";
import {
  ablate,
  cancelLab,
  compareAnswers,
  compareSearch,
  lab,
  setLabQuestion,
  startTrial,
  useLab,
  type Ablation,
  type LabAnswer,
  type LabSearch,
} from "../state/lab";
import { health } from "../state/health";
import { evidenceImpact, trialIntegrity } from "../lib/evidenceImpact";
import { EvidenceImpact } from "../components/EvidenceImpact";
import { EXAMPLES } from "../lib/examples";
import { formatDateTime, seconds } from "../lib/labels";
import { downloadJson, downloadTextFile, stamp } from "../lib/download";
import { trialReport } from "../lib/trialReport";
import { questionLengthError } from "../lib/question";
import { href, navigate } from "../lib/router";
import { importReport } from "../state/session";
import { useElapsed } from "../lib/useElapsed";
import { AnswerSummary } from "../components/AnswerSummary";
import { SourceTags, sourceHref } from "../components/Source";
import { Badge, ErrorPanel } from "../components/Status";
import { Icon } from "../components/Icon";
import { RecordedLabOverview } from "./RecordedLabOverview";
import "./secondaryPages.css";

export function LabPage() {
  const id = useId();
  const trialKey = useLab((s) => s.trial.data?.trial_id ?? "");
  const question = useLab((s) => s.question);
  const anyPending = useLab(
    (s) =>
      s.search.B.state === "pending" ||
      s.search.C.state === "pending" ||
      s.answers.B.state === "pending" ||
      s.answers.C.state === "pending" ||
      s.trial.state === "pending" ||
      s.trial.ablations.some((a) => a.state === "pending"),
  );
  const ran = useLab((s) => s.ranQuestion !== "" || s.trial.state !== "idle");
  // Kept as a reason and translated when shown, so a language switch re-labels it.
  const [error, setError] = useState<"empty" | "tooLong" | null>(null);
  const [sampleState, setSampleState] = useState<"idle" | "pending" | "error">("idle");
  async function openRecordedCase() {
    setSampleState("pending");
    try {
      const response = await fetch("./examples/holiday-case.json");
      if (!response.ok) throw new Error("sample");
      const item = importReport("holiday-case.json", await response.text());
      navigate(href("/case/" + item.id, {v: item.version}));
    } catch {
      setSampleState("error");
    }
  }

  const guard = (fn: (q: string) => void) => () => {
    const q = question.trim();
    if (!q) {
      setError("empty");
      return;
    }
    const tooLong = questionLengthError(q);
    if (tooLong) { setError("tooLong"); return; }
    setError(null);
    fn(q);
  };

  const downloadReport = () => {
    const s = lab.get();
    downloadJson(`dalel-lab-${stamp()}.json`, {
      format: "dalel-lab-report/1",
      kind: "fresh-computation",
      exported_at: new Date().toISOString(),
      health: health.get(),
      question: s.ranQuestion || s.trial.question || s.question,
      search: s.search,
      answers: s.answers,
      trial: s.trial,
      evidence_impacts: s.trial.ablations.flatMap((run) => run.data && s.trial.data ? [{
        trial_id: s.trial.data.trial_id, excluded: run.exclude, run_id: run.id,
        parts: evidenceImpact(s.trial.data.answer, new Set(run.exclude), run.data.answer),
      }] : []),
    });
  };

  return (
    <div className="secondary-page laboratory-work">
      <RecordedLabOverview/>
      <section className="lab-resources" aria-label={t("lab.resources")}>
        <h2>{t("lab.resourcesHeading")}</h2>
        <div className="lab-resource-grid">
          <a href="#/lab/jury">{t("lab.link.jury")} <span>↗</span></a>
          <a href="#/lab/abc">{t("lab.link.abc")} <span>↗</span></a>
          <a href="#/lab/pairs">{t("lab.link.pairs")} <span>↗</span></a>
          <a href="./examples/holiday-trial-v2.html" target="_blank" rel="noopener noreferrer">{t("lab.link.savedProtocol")} <span>↗</span></a>
          <button type="button" disabled={sampleState==="pending"} onClick={()=>void openRecordedCase()}>{t("lab.link.openRecorded")} <span>→</span></button>
        </div>
        {sampleState==="error" && <p role="alert">{t("lab.sampleFailed")}</p>}
        <details className="small"><summary>{t("lab.previousTrial")}</summary>
          <p><a href="./examples/holiday-trial.html" target="_blank" rel="noopener noreferrer">{t("lab.previousTrialLink")}</a></p></details>
      </section>
      <section className="card stack" aria-labelledby={`${id}-q-h`}>
        <h2 id={`${id}-q-h`}>{t("lab.newTrial")}</h2>
        <div className="field">
          <label htmlFor={`${id}-q`}>{t("lab.questionLabel")}</label>
          <textarea
            id={`${id}-q`}
            className="textarea"
            rows={4}
            value={question}
            onChange={(e) => setLabQuestion(e.target.value)}
            aria-invalid={error ? true : undefined}
          />
          {error && (
            <span role="alert" style={{ color: "var(--error-ink)", fontWeight: 600 }}>
              {error === "empty" ? t("lab.enterQuestion") : questionLengthError(question.trim())}
            </span>
          )}
        </div>
        <div className="cluster small">
          <span className="muted">{t("lab.example")}</span>
          {EXAMPLES.slice(0, 3).map((ex, i) => (
            <button key={ex.topic} type="button" className="btn btn-small btn-ghost" onClick={() => setLabQuestion(ex.text)}>
              {t(`lab.example.${i}` as Key)}
            </button>
          ))}
        </div>
        <div className="cluster">
          <button type="button" className="btn" onClick={guard((q) => void compareSearch(q))} disabled={anyPending}>
            <Icon name="search" />
            {t("lab.compareSearch")}
          </button>
          <button type="button" className="btn" onClick={guard((q) => void compareAnswers(q))} disabled={anyPending}>
            {t("lab.compareAnswers")}
          </button>
          <button type="button" className="btn btn-primary" onClick={guard((q) => void startTrial(q))} disabled={anyPending}>
            {t("lab.startTrial")}
          </button>
          {anyPending && (
            <button type="button" className="btn btn-danger" onClick={cancelLab}>
              <Icon name="stop" />
              {t("case.stop")}
            </button>
          )}
          {ran && (
            <button type="button" className="btn btn-ghost" onClick={downloadReport}>
              <Icon name="download" />
              {t("lab.downloadReport")}
            </button>
          )}
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          {t("lab.note")}
        </p>
      </section>

      <SearchCompare />
      <AnswerCompare />
      <TrialSection key={trialKey} />
    </div>
  );
}

// ---------------------------------------------------------------------------

function Pending({ startedAt, label }: { startedAt?: number; label: string }) {
  const elapsed = useElapsed(startedAt, true);
  return (
    <p role="status" className="cluster">
      <span className="spinner" aria-hidden="true" />
      {label} · {seconds(elapsed)}
    </p>
  );
}

function SearchCompare() {
  const s = useLab((x) => x.search);
  const q = useLab((x) => x.ranQuestion);
  if (s.B.state === "idle" && s.C.state === "idle") return null;
  const rankB = new Map(s.B.items.map((p, i) => [p.chunk_id, i + 1]));
  const rankC = new Map(s.C.items.map((p, i) => [p.chunk_id, i + 1]));
  const top5 = (items: Passage[]) => new Set(items.slice(0, 5).map((p) => p.doc_id));
  const tB = top5(s.B.items);
  const tC = top5(s.C.items);
  const shared = [...tC].filter((d) => tB.has(d)).length;
  return (
    <section aria-labelledby="lab-search-h">
      <div className="section-head">
        <h2 id="lab-search-h">{t("lab.searchHeading")}</h2>
        {s.B.state === "done" && s.C.state === "done" && (
          <span className="small">
            {t("lab.shared", { shared, onlyC: [...tC].filter((d) => !tB.has(d)).length })}
          </span>
        )}
      </div>
      <p className="small muted">{t("lab.questionEcho")} <span translate="no">«{q}»</span></p>
      <div className="two-col">
        <SearchColumn mode="B" slot={s.B} other={rankC} />
        <SearchColumn mode="C" slot={s.C} other={rankB} />
      </div>
    </section>
  );
}

function SearchColumn({ mode, slot, other }: { mode: "B" | "C"; slot: LabSearch; other: Map<string, number> }) {
  return (
    <div className="card stack">
      <h3 style={{ margin: 0 }}>{mode === "B" ? t("lab.searchB") : t("lab.searchC")}</h3>
      {slot.state === "pending" && <Pending startedAt={slot.startedAt} label={t("lab.searching")} />}
      {slot.state === "error" && slot.error && <ErrorPanel error={slot.error} />}
      {slot.state === "done" && slot.items.length === 0 && <p>{t("lab.emptySearch")}</p>}
      {slot.state === "done" && slot.items.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption className="visually-hidden">{t("lab.modeResult", { mode })}</caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">{t("lab.col.passage")}</th>
                <th scope="col">{t("lab.col.inOther", { mode: mode === "B" ? "C" : "B" })}</th>
                <th scope="col">{t("lab.col.score")}</th>
              </tr>
            </thead>
            <tbody>
              {slot.items.map((p, i) => {
                const r = other.get(p.chunk_id);
                return (
                  <tr key={p.chunk_id}>
                    <td>{i + 1}</td>
                    <td>
                      <a href={sourceHref({ docId: p.doc_id, start: p.start, end: p.end, from: "lab" })} lang="kk" translate="no">{p.title || p.doc_id}</a>
                      <br />
                      <code>{p.chunk_id}</code>
                    </td>
                    <td>
                      {r === undefined ? (
                        <span className="muted">{t("summary.none")}</span>
                      ) : r === i + 1 ? (
                        t("lab.samePlace")
                      ) : (
                        <span>
                          {t("lab.place", { n: r })} {mode === "C" ? (r > i + 1 ? `↑${r - i - 1}` : `↓${i + 1 - r}`) : ""}
                        </span>
                      )}
                    </td>
                    <td>{Number.isFinite(p.score) ? p.score.toFixed(3) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {slot.finishedAt && slot.startedAt && <p className="small muted" style={{ margin: 0 }}>{t("lab.time", { time: seconds(slot.finishedAt - slot.startedAt) })}</p>}
    </div>
  );
}

function AnswerCompare() {
  const a = useLab((x) => x.answers);
  if (a.B.state === "idle" && a.C.state === "idle") return null;
  return (
    <section aria-labelledby="lab-ans-h">
      <div className="section-head">
        <h2 id="lab-ans-h">{t("lab.answersHeading")}</h2>
        <span className="small muted">{t("lab.answersNote")}</span>
      </div>
      <div className="two-col">
        <AnswerColumn mode="B" slot={a.B} />
        <AnswerColumn mode="C" slot={a.C} />
      </div>
    </section>
  );
}

function AnswerColumn({ mode, slot }: { mode: "B" | "C"; slot: LabAnswer }) {
  return (
    <div className="card stack">
      <h3 style={{ margin: 0 }}>{t("lab.mode", { mode })}</h3>
      {slot.state === "idle" && <p className="muted">{t("lab.waitingB")}</p>}
      {slot.state === "pending" && <Pending startedAt={slot.startedAt} label={t("lab.computing")} />}
      {slot.state === "error" && slot.error && <ErrorPanel error={slot.error} />}
      {slot.state === "done" && slot.data && <AnswerSummary answer={slot.data} from="lab" />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function TrialSection() {
  const trial = useLab((x) => x.trial);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const data = trial.data;
  const found = data?.found ?? [];
  const given = useMemo(() => new Set(data?.answer.retrieved ?? []), [data]);
  const cited = useMemo(() => new Set(data?.answer.claims.flatMap((c) => c.evidence.map((e) => e.chunk_id)) ?? []), [data]);
  const sentByChunk = useMemo(() => new Map(data?.sent?.map((s) => [s.chunk_id, s])), [data]);
  const anyPending = trial.ablations.some((a) => a.state === "pending");

  if (trial.state === "idle") return null;

  const toggle = (chunk: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(chunk)) next.delete(chunk);
      else next.add(chunk);
      return next;
    });

  // Every context chunk of one cited article: "remove all support for this part".
  const docChunks = (doc: string) => found.filter((p) => p.doc_id === doc && given.has(p.chunk_id)).map((p) => p.chunk_id);
  const docSelected = (doc: string) => {
    const ids = docChunks(doc);
    return ids.length > 0 && ids.every((id) => selected.has(id));
  };
  const toggleDoc = (doc: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      const ids = docChunks(doc);
      const all = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (all) next.delete(id);
        else next.add(id);
      }
      return next;
    });

  return (
    <section aria-labelledby="lab-trial-h">
      <div className="section-head">
        <h2 id="lab-trial-h">{t("lab.trialHeading")}</h2>
        {data && (
          <span className="small">
            {t("lab.trialLine")} <code>{data.trial_id}</code> · {formatDateTime(trial.startedAt)} · <Badge tone="neutral">{t("lab.fresh")}</Badge>
          </span>
        )}
      </div>
      {trial.state === "pending" && (
        <div className="card">
          <Pending startedAt={trial.startedAt} label={t("lab.fullTrial")} />
        </div>
      )}
      {trial.state === "error" && trial.error && (
        <ErrorPanel
          error={trial.error}
          onRetry={() => trial.question && void startTrial(trial.question)}
          retryLabel={trial.error.kind === "expired" ? t("lab.newTrialButton") : t("lab.retryTrial")}
        />
      )}
      {data && (
        <div className="stack">
          <div className="two-col">
            <div className="card stack">
              <h3 style={{ margin: 0 }}>{t("lab.foundFixed", { n: found.length })}</h3>
              <p className="small muted" style={{ margin: 0 }}>
                {t("lab.selectHint")}
              </p>
              {data.answer.citations.length > 0 && (
                <div className="cluster small">
                  <span className="muted">{t("lab.selectArticle")}</span>
                  {data.answer.citations.map((doc) => (
                    <button key={doc} type="button" className="btn btn-small" aria-pressed={docSelected(doc)} onClick={() => toggleDoc(doc)}>
                      {doc}
                    </button>
                  ))}
                </div>
              )}
              <fieldset>
                <legend className="visually-hidden">{t("lab.excludedLegend")}</legend>
                <ol className="plain-list stack">
                  {found.map((p, i) => (
                    <li key={p.chunk_id} className="result" style={{ padding: "var(--space-2) var(--space-3)" }}>
                      <label className="choice" style={{ padding: 0 }}>
                        <input
                          type="checkbox"
                          checked={selected.has(p.chunk_id)}
                          disabled={!given.has(p.chunk_id)}
                          onChange={() => toggle(p.chunk_id)}
                        />
                        <span>
                          <strong translate="no">
                            {i + 1}. <span lang="kk">{p.title || p.doc_id}</span>
                          </strong>
                          <br />
                          <code>{p.chunk_id}</code>{" "}
                          {given.has(p.chunk_id) ? (
                            <span className="tag">{t("source.givenToModel")}</span>
                          ) : (
                            <span className="tag tag-muted">{t("lab.notGiven")}</span>
                          )}{" "}
                          {cited.has(p.chunk_id) && <span className="tag">{t("source.usedInAnswer")}</span>}
                        </span>
                      </label>
                      <div className="cluster small" style={{ marginTop: 4 }}>
                        <SourceTags meta={p} showDates={false} />
                        <a href={sourceHref({ docId: p.doc_id, start: p.start, end: p.end, from: "lab" })}>{t("lab.openInArticle")}</a>
                      </div>
                      <details className="small">
                        <summary>{t("lab.passageText")}</summary>
                        <p className="result-excerpt" style={{ WebkitLineClamp: "unset", display: "block" }} lang="kk" translate="no">
                          {p.text}
                        </p>
                      </details>
                      {sentByChunk.has(p.chunk_id) && <details className="small">
                        <summary>{t("lab.sentLines")}</summary>
                        <ul className="plain-list">{sentByChunk.get(p.chunk_id)!.units.map((e) => (
                          <li key={e.start}>
                            <blockquote lang="kk" translate="no">{e.quote}</blockquote>
                            <a href={sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from: "lab" })}>
                              {e.doc_id} · {e.start}–{e.end}
                            </a>
                          </li>
                        ))}</ul>
                      </details>}
                    </li>
                  ))}
                </ol>
              </fieldset>
              <div className="cluster">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={selected.size === 0 || anyPending}
                  onClick={() => void ablate([...selected])}
                >
                  {t("lab.reanswer", { n: selected.size })}
                </button>
                {selected.size > 0 && (
                  <button type="button" className="btn btn-ghost" onClick={() => setSelected(new Set())}>
                    {t("lab.clearMarks")}
                  </button>
                )}
              </div>
            </div>
            <div className="card stack">
              <h3 style={{ margin: 0 }}>{t("lab.originalAnswer")}</h3>
              <EvidenceImpact original={data.answer} excluded={selected} onSelect={setSelected} />
              <AnswerSummary answer={data.answer} from="lab" />
              {data.sent && <SentContext sent={data.sent} />}
            </div>
          </div>

          {trial.ablations.map((a) => (
            <AblationResult key={a.id} ablation={a} original={data} onRestart={() => trial.question && void startTrial(trial.question)} />
          ))}
        </div>
      )}
    </section>
  );
}

function AblationResult({ ablation, original, onRestart }: { ablation: Ablation; original: TrialResult; onRestart: () => void }) {
  const excluded = new Set(ablation.exclude);
  const d = ablation.data;
  if (d && (d.trial_id !== original.trial_id || d.answer.question !== original.answer.question || d.answer.snapshot !== original.answer.snapshot)) {
    return <p role="alert">{t("lab.differentTrial")} <button className="btn" onClick={onRestart}>{t("lab.newTrialButton")}</button></p>;
  }
  const checks = d ? trialIntegrity(original, d, excluded) : undefined;

  return (
    <article className="card stack" aria-label={t("lab.ablationAria", { ids: ablation.exclude.join(", ") })}>
      <div className="claim-head">
        <h3 style={{ margin: 0 }}>{t("lab.afterRemoval")}</h3>
        <span className="small muted">{formatDateTime(ablation.startedAt)}</span>
      </div>
      <p className="small" style={{ margin: 0 }}>
        {t("lab.removed")} {ablation.exclude.map((x) => <code key={x}>{x} </code>)}
      </p>
      {ablation.state === "pending" && <Pending startedAt={ablation.startedAt} label={t("lab.reducedAnswer")} />}
      {ablation.state === "error" && ablation.error && (
        <ErrorPanel
          error={ablation.error}
          onRetry={ablation.error.kind === "expired" ? onRestart : () => void ablate(ablation.exclude)}
          retryLabel={ablation.error.kind === "expired" ? t("lab.newTrialButton") : t("error.retry")}
        />
      )}
      {d && checks && (
        <>
          <ul className="plain-list small stack" aria-label={t("lab.checks")}>
            <li>
              <Badge tone={checks.sameSearch ? "supported" : "conflict"}>{checks.sameSearch ? t("lab.yes") : t("lab.no")}</Badge> {t("lab.check.sameSearch")}
            </li>
            <li>
              <Badge tone={checks.leaked.length === 0 ? "supported" : "conflict"}>{checks.leaked.length === 0 ? t("lab.yes") : t("lab.no")}</Badge> {t("lab.check.notLeaked")}{checks.leaked.length ? `: ${checks.leaked.join(", ")}` : ""}
            </li>
            <li>
              <Badge tone={checks.citedExcluded.length === 0 ? "supported" : "conflict"}>{checks.citedExcluded.length === 0 ? t("lab.yes") : t("lab.no")}</Badge>{" "}
              {t("lab.check.notCited")}
            </li>
          </ul>
          <TrialProjection original={original} revised={d} excluded={ablation.exclude} from="lab"/>
          <EvidenceImpact original={original.answer} excluded={excluded} revised={d.answer} />
          <div><button type="button" className="btn" onClick={() =>
            downloadTextFile(`dalel-trial-${stamp()}.html`, trialReport(original, d, ablation.exclude), "text/html")}>
            <Icon name="download" /> {t("lab.saveProtocol")}
          </button></div>
          <div className="two-col">
            <div className="panel stack">
              <p className="eyebrow">{t("lab.before")}</p>
              <AnswerSummary answer={original.answer} from="lab" highlight={excluded} />
            </div>
            <div className="panel stack">
              <p className="eyebrow">{t("lab.after")}</p>
              <AnswerSummary answer={d.answer} from="lab" />
              {d.sent && <SentContext sent={d.sent} />}
            </div>
          </div>
        </>
      )}
    </article>
  );
}

/** The exact units the server reports as given to the generator (`sent`). */
function SentContext({ sent }: { sent: SentSource[] }) {
  const units = sent.reduce((n, s) => n + s.units.length, 0);
  return (
    <details className="small sent-context">
      <summary>
        {t("lab.sentSummary", { n: sent.length, units })}
      </summary>
      {sent.length === 0 ? (
        <p className="muted">{t("lab.nothingSent")}</p>
      ) : (
        <ol className="plain-list stack">
          {sent.map((s) => (
            <li key={s.chunk_id} className="stack" style={{ gap: "var(--space-1)" }}>
              <p style={{ margin: 0 }}>
                <code>{s.chunk_id}</code>{" "}
                <span className={`tag${s.citable ? "" : " tag-muted"}`}>
                  {s.citable ? t("lab.citable") : t("lab.contextOnly")}
                </span>
              </p>
              <ul className="plain-list stack" style={{ gap: "var(--space-1)" }}>
                {s.units.map((u) => (
                  <li key={`${u.start}-${u.end}`}>
                    <q className="law-quote" lang="kk" translate="no">
                      {u.quote}
                    </q>{" "}
                    <a href={sourceHref({ docId: u.doc_id, start: u.start, end: u.end, from: "lab" })}>
                      [{u.start}, {u.end})
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}
