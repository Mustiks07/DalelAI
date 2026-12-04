import { useId, useMemo, useState } from "react";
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
import { compareClaims } from "../lib/compare";
import { EXAMPLES } from "../lib/examples";
import { formatDateTime, seconds } from "../lib/labels";
import { downloadJson, stamp } from "../lib/download";
import { useElapsed } from "../lib/useElapsed";
import { AnswerSummary } from "../components/AnswerSummary";
import { SourceTags, sourceHref } from "../components/Source";
import { Badge, ErrorPanel } from "../components/Status";
import { Icon } from "../components/Icon";

export function LabPage() {
  const id = useId();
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
  const [error, setError] = useState<string | null>(null);

  const guard = (fn: (q: string) => void) => () => {
    const q = question.trim();
    if (!q) {
      setError("Алдымен сұрақ мәтінін енгізіңіз.");
      return;
    }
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
    });
  };

  return (
    <div className="page">
      <p className="eyebrow">Сарапшыға</p>
      <h1 tabIndex={-1} data-page-heading>
        Сарапшы зертханасы
      </h1>
      <p className="lead">
        Кәдімгі іздеу (B) мен жақсартылған іздеуді (C) бір сұрақпен салыстырыңыз. C сынағында табылған үзінділер бекітіледі:
        олардың біреуін не бірнешеуін алып тастап, жауаптың қалай өзгеретінін тексеріңіз. Мұндағы әр нәтиже — осы сәтте
        жергілікті серверде жасалған жаңа есептеу.
      </p>

      <section className="card stack" aria-labelledby={`${id}-q-h`}>
        <h2 id={`${id}-q-h`} className="visually-hidden">
          Сұрақ
        </h2>
        <div className="field">
          <label htmlFor={`${id}-q`}>Сұрақ мәтіні (кез келген)</label>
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
              {error}
            </span>
          )}
        </div>
        <div className="cluster small">
          <span className="muted">Мысал:</span>
          {EXAMPLES.slice(0, 3).map((ex) => (
            <button key={ex.topic} type="button" className="btn btn-small btn-ghost" onClick={() => setLabQuestion(ex.text)}>
              {ex.topic}
            </button>
          ))}
        </div>
        <div className="cluster">
          <button type="button" className="btn" onClick={guard((q) => void compareSearch(q))} disabled={anyPending}>
            <Icon name="search" />
            Іздеуді салыстыру (B/C)
          </button>
          <button type="button" className="btn" onClick={guard((q) => void compareAnswers(q))} disabled={anyPending}>
            Жауаптарды салыстыру (B/C)
          </button>
          <button type="button" className="btn btn-primary" onClick={guard((q) => void startTrial(q))} disabled={anyPending}>
            C сынағын бастау
          </button>
          {anyPending && (
            <button type="button" className="btn btn-danger" onClick={cancelLab}>
              <Icon name="stop" />
              Тоқтату
            </button>
          )}
          {ran && (
            <button type="button" className="btn btn-ghost" onClick={downloadReport}>
              <Icon name="download" />
              Есепті жүктеу (JSON)
            </button>
          )}
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          Іздеу модельсіз жұмыс істейді. Жауаптар бір жергілікті модельде кезекпен (алдымен B, сосын C) есептеледі.
        </p>
      </section>

      <SearchCompare />
      <AnswerCompare />
      <TrialSection />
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
        <h2 id="lab-search-h">Іздеу нәтижесі: B мен C</h2>
        {s.B.state === "done" && s.C.state === "done" && (
          <span className="small">
            Үздік 5-тегі ортақ баптар: {shared} · тек C-да: {[...tC].filter((d) => !tB.has(d)).length}
          </span>
        )}
      </div>
      <p className="small muted">Сұрақ: «{q}»</p>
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
      <h3 style={{ margin: 0 }}>{mode === "B" ? "B · кәдімгі іздеу" : "C · жақсартылған іздеу"}</h3>
      {slot.state === "pending" && <Pending startedAt={slot.startedAt} label="Іздеу" />}
      {slot.state === "error" && slot.error && <ErrorPanel error={slot.error} />}
      {slot.state === "done" && slot.items.length === 0 && <p>Бос нәтиже: бірде-бір үзінді табылмады.</p>}
      {slot.state === "done" && slot.items.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption className="visually-hidden">{mode} режимінің нәтижесі</caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Үзінді</th>
                <th scope="col">{mode === "B" ? "C-да" : "B-да"}</th>
                <th scope="col">Балл</th>
              </tr>
            </thead>
            <tbody>
              {slot.items.map((p, i) => {
                const r = other.get(p.chunk_id);
                return (
                  <tr key={p.chunk_id}>
                    <td>{i + 1}</td>
                    <td>
                      <a href={sourceHref({ docId: p.doc_id, start: p.start, end: p.end, from: "lab" })}>{p.title || p.doc_id}</a>
                      <br />
                      <code>{p.chunk_id}</code>
                    </td>
                    <td>
                      {r === undefined ? (
                        <span className="muted">жоқ</span>
                      ) : r === i + 1 ? (
                        "сол орын"
                      ) : (
                        <span>
                          {r}-орын {mode === "C" ? (r > i + 1 ? `↑${r - i - 1}` : `↓${i + 1 - r}`) : ""}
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
      {slot.finishedAt && slot.startedAt && <p className="small muted" style={{ margin: 0 }}>Уақыт: {seconds(slot.finishedAt - slot.startedAt)}</p>}
    </div>
  );
}

function AnswerCompare() {
  const a = useLab((x) => x.answers);
  if (a.B.state === "idle" && a.C.state === "idle") return null;
  return (
    <section aria-labelledby="lab-ans-h">
      <div className="section-head">
        <h2 id="lab-ans-h">Жауаптар: B мен C</h2>
        <span className="small muted">Бір модель, бір промпт; тек іздеу стратегиясы өзгереді.</span>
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
      <h3 style={{ margin: 0 }}>{mode} режимі</h3>
      {slot.state === "idle" && <p className="muted">B аяқталғанша күтуде.</p>}
      {slot.state === "pending" && <Pending startedAt={slot.startedAt} label="Жауап есептелуде" />}
      {slot.state === "error" && slot.error && <ErrorPanel error={slot.error} />}
      {slot.state === "done" && slot.data && <AnswerSummary answer={slot.data} from="lab" />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function TrialSection() {
  const t = useLab((x) => x.trial);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const data = t.data;
  const found = data?.found ?? [];
  const given = useMemo(() => new Set(data?.answer.retrieved ?? []), [data]);
  const cited = useMemo(() => new Set(data?.answer.citations ?? []), [data]);
  const anyPending = t.ablations.some((a) => a.state === "pending");

  if (t.state === "idle") return null;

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
        <h2 id="lab-trial-h">C сынағы: негізді алып тастау</h2>
        {data && (
          <span className="small">
            Сынақ <code>{data.trial_id}</code> · {formatDateTime(t.startedAt)} · <Badge tone="neutral">Жаңа есептеу</Badge>
          </span>
        )}
      </div>
      {t.state === "pending" && (
        <div className="card">
          <Pending startedAt={t.startedAt} label="C режимінде толық сынақ (іздеу және жауап)" />
        </div>
      )}
      {t.state === "error" && t.error && (
        <ErrorPanel
          error={t.error}
          onRetry={() => t.question && void startTrial(t.question)}
          retryLabel={t.error.kind === "expired" ? "Жаңа сынақ бастау" : "Сынақты қайталау"}
        />
      )}
      {data && (
        <div className="stack">
          <div className="two-col">
            <div className="card stack">
              <h3 style={{ margin: 0 }}>Табылғандар (бекітілген, {found.length})</h3>
              <p className="small muted" style={{ margin: 0 }}>
                Модельге берілген үзінділердің ішінен алып тастайтындарын белгілеңіз. Бастапқы табылғандар тізімі өзгермейді;
                генератор белгіленген үзінділерді алмайды. Модельге берілмеген үзінділерді алып тастау жауапқа әсер етпейді,
                сондықтан оларды белгілеу мүмкін емес.
              </p>
              {data.answer.citations.length > 0 && (
                <div className="cluster small">
                  <span className="muted">Жауапта қолданылған баптың контекстегі барлық үзіндісін белгілеу:</span>
                  {data.answer.citations.map((doc) => (
                    <button key={doc} type="button" className="btn btn-small" aria-pressed={docSelected(doc)} onClick={() => toggleDoc(doc)}>
                      {doc}
                    </button>
                  ))}
                </div>
              )}
              <fieldset>
                <legend className="visually-hidden">Алып тасталатын үзінділер</legend>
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
                          <strong>
                            {i + 1}. {p.title || p.doc_id}
                          </strong>
                          <br />
                          <code>{p.chunk_id}</code>{" "}
                          {given.has(p.chunk_id) ? (
                            <span className="tag">Модельге берілді</span>
                          ) : (
                            <span className="tag tag-muted">Модельге берілмеді</span>
                          )}{" "}
                          {cited.has(p.doc_id) && <span className="tag">Жауапта қолданылды</span>}
                        </span>
                      </label>
                      <div className="cluster small" style={{ marginTop: 4 }}>
                        <SourceTags meta={p} showDates={false} />
                        <a href={sourceHref({ docId: p.doc_id, start: p.start, end: p.end, from: "lab" })}>Бапта ашу</a>
                      </div>
                      <details className="small">
                        <summary>Үзінді мәтіні</summary>
                        <p className="result-excerpt" style={{ WebkitLineClamp: "unset", display: "block" }} lang="kk">
                          {p.text}
                        </p>
                      </details>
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
                  Белгіленгендерсіз қайта жауап алу ({selected.size})
                </button>
                {selected.size > 0 && (
                  <button type="button" className="btn btn-ghost" onClick={() => setSelected(new Set())}>
                    Белгіні алу
                  </button>
                )}
              </div>
            </div>
            <div className="card stack">
              <h3 style={{ margin: 0 }}>Бастапқы жауап (толық контекст)</h3>
              <AnswerSummary answer={data.answer} from="lab" />
              {data.sent && <SentContext sent={data.sent} />}
            </div>
          </div>

          {t.ablations.map((a) => (
            <AblationResult key={a.id} ablation={a} original={data} onRestart={() => t.question && void startTrial(t.question)} />
          ))}
        </div>
      )}
    </section>
  );
}

function AblationResult({ ablation, original, onRestart }: { ablation: Ablation; original: TrialResult; onRestart: () => void }) {
  const excluded = new Set(ablation.exclude);
  const d = ablation.data;
  const foundSame =
    d !== undefined &&
    d.found.length === original.found.length &&
    d.found.every((p, i) => p.chunk_id === original.found[i]!.chunk_id && p.start === original.found[i]!.start && p.end === original.found[i]!.end);
  const leaked = d ? d.answer.retrieved.filter((x) => excluded.has(x)) : [];
  const citedExcluded = d ? d.answer.claims.flatMap((c) => c.evidence.map((e) => e.chunk_id)).filter((x) => excluded.has(x)) : [];
  const rows = d ? compareClaims(original.answer, d.answer) : [];
  const kept = rows.filter((r) => r.kind === "same").length;

  return (
    <article className="card stack" aria-label={`Алып тастау: ${ablation.exclude.join(", ")}`}>
      <div className="claim-head">
        <h3 style={{ margin: 0 }}>Алынғаннан кейінгі жауап</h3>
        <span className="small muted">{formatDateTime(ablation.startedAt)}</span>
      </div>
      <p className="small" style={{ margin: 0 }}>
        Алып тасталды: {ablation.exclude.map((x) => <code key={x}>{x} </code>)}
      </p>
      {ablation.state === "pending" && <Pending startedAt={ablation.startedAt} label="Қысқартылған контекстпен жауап" />}
      {ablation.state === "error" && ablation.error && (
        <ErrorPanel
          error={ablation.error}
          onRetry={ablation.error.kind === "expired" ? onRestart : () => void ablate(ablation.exclude)}
          retryLabel={ablation.error.kind === "expired" ? "Жаңа сынақ бастау" : "Қайталау"}
        />
      )}
      {d && (
        <>
          <ul className="plain-list small stack" aria-label="Тексерістер">
            <li>
              <Badge tone={foundSame ? "supported" : "conflict"}>{foundSame ? "Иә" : "Жоқ"}</Badge> Бастапқы табылғандар тізімі
              өзгермеген
            </li>
            <li>
              <Badge tone={leaked.length === 0 ? "supported" : "conflict"}>{leaked.length === 0 ? "Иә" : "Жоқ"}</Badge> Алынған
              үзінділер генераторға берілмеді{leaked.length ? `: ${leaked.join(", ")}` : ""}
            </li>
            <li>
              <Badge tone={citedExcluded.length === 0 ? "supported" : "conflict"}>{citedExcluded.length === 0 ? "Иә" : "Жоқ"}</Badge>{" "}
              Жаңа жауап алынған үзінділерге сілтеме жасамайды
            </li>
            <li>
              Тұжырымдар: сақталды {kept}, өзгерді {rows.length - kept} (жалпы {rows.length})
            </li>
          </ul>
          <div className="two-col">
            <div className="panel stack">
              <p className="eyebrow">Бастапқы</p>
              <AnswerSummary answer={original.answer} from="lab" highlight={excluded} />
            </div>
            <div className="panel stack">
              <p className="eyebrow">Алынғаннан кейін</p>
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
        Модельге берілген нақты мәтін: {sent.length} үзінді, {units} бірлік
      </summary>
      {sent.length === 0 ? (
        <p className="muted">Модельге ешбір үзінді берілмеді.</p>
      ) : (
        <ol className="plain-list stack">
          {sent.map((s) => (
            <li key={s.chunk_id} className="stack" style={{ gap: "var(--space-1)" }}>
              <p style={{ margin: 0 }}>
                <code>{s.chunk_id}</code>{" "}
                <span className={`tag${s.citable ? "" : " tag-muted"}`}>
                  {s.citable ? "Сілтеме жасауға болады" : "Тек мәнмәтін ретінде"}
                </span>
              </p>
              <ul className="plain-list stack" style={{ gap: "var(--space-1)" }}>
                {s.units.map((u) => (
                  <li key={`${u.start}-${u.end}`}>
                    <q className="law-quote" lang="kk">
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
