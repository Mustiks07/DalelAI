import { useEffect, useState } from "react";
import type { ArticleSummary } from "../api/types";
import { useCase, buildReportFile, type CaseRecord, type CaseVersion } from "../state/session";
import { loadArticle } from "../state/articles";
import { answerStatus, claimStatus, formatDate, formatDateTime, actStatus, seconds, versionLabel } from "../lib/labels";
import { wordDiff } from "../lib/diff";
import { downloadJson, stamp } from "../lib/download";
import { back, href, type Route } from "../lib/router";
import { DiffText } from "../components/DiffText";
import { Banner } from "../components/Status";
import { Icon, Logo } from "../components/Icon";
import { sourceHref } from "../components/Source";
import { NotFound } from "./NotFound";
import { t } from "../i18n";

function summaryOf(a: ArticleSummary): ArticleSummary {
  const { doc_id, act_id, act_title_ru, article, title, act_status, repealed_article, valid_from, valid_until } = a;
  return { doc_id, act_id, act_title_ru, article, title, act_status, repealed_article, valid_from, valid_until };
}

/** Metadata of every cited article: from the saved file first, then from the local API. */
function useArticleSummaries(c: CaseRecord, v: CaseVersion): { map: Record<string, ArticleSummary>; missing: string[]; loading: boolean } {
  const ids = new Set<string>([...(v.answer.data?.citations ?? [])]);
  for (const claim of v.answer.data?.claims ?? []) for (const e of claim.evidence) ids.add(e.doc_id);
  const key = [...ids].sort().join("|");
  const [state, setState] = useState<{ map: Record<string, ArticleSummary>; missing: string[]; loading: boolean }>({
    map: { ...(c.articles ?? {}) },
    missing: [],
    loading: true,
  });
  useEffect(() => {
    let alive = true;
    const saved = c.articles ?? {};
    Promise.all(
      [...ids].map((id) =>
        saved[id] ? Promise.resolve([id, saved[id]] as const) : loadArticle(id).then((a) => [id, summaryOf(a)] as const, () => [id, null] as const),
      ),
    ).then((pairs) => {
      if (!alive) return;
      const map: Record<string, ArticleSummary> = {};
      const missing: string[] = [];
      for (const [id, a] of pairs) {
        if (a) map[id] = a;
        else missing.push(id);
      }
      setState({ map, missing, loading: false });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, c.id]);
  return state;
}

export function ReportPage({ route }: { route: Route }) {
  const c = useCase(route.path[1]);
  if (!c) return <NotFound what={t("report.notInSession")} />;
  const v = c.versions.find((x) => x.index === Number(route.params.get("v"))) ?? c.versions[c.versions.length - 1]!;
  if (v.answer.state !== "done" || !v.answer.data)
    return <NotFound what={t("report.needAnswer")} />;
  return <Report c={c} v={v} />;
}

function Report({ c, v }: { c: CaseRecord; v: CaseVersion }) {
  const answer = v.answer.data!;
  const { map, missing, loading } = useArticleSummaries(c, v);
  const [generatedAt] = useState(() => new Date());
  // The sheet below is a Kazakh document: its labels use "kk" whatever the screen language.
  const st = answerStatus(answer.status, "kk");
  const previous = v.basedOn !== null ? c.versions.find((x) => x.index === v.basedOn) : undefined;
  const open = answer.claims
    .map((claim, i) => ({ claim, i }))
    .filter(({ claim }) => claim.status !== "supported" || claim.evidence.length === 0);
  const [saved, setSaved] = useState<string | null>(null);

  const saveFile = () => {
    const name = `dalel-anyqtama-${stamp()}.json`;
    downloadJson(name, buildReportFile(c, v.index, map));
    setSaved(name);
  };

  return (
    <div className="page">
      <div className="no-print stack" style={{ marginBottom: "var(--space-5)" }}>
        <p className="eyebrow">{t("report.preview")}</p>
        <h1 tabIndex={-1} data-page-heading>
          {t("title.report")}
        </h1>
        <p className="lead">
          {t("report.lead")} {t("report.documentLanguage")}
        </p>
        <div className="cluster">
          <button type="button" className="btn btn-primary" onClick={() => window.print()} disabled={loading}>
            <Icon name="print" />
            {t("report.print")}
          </button>
          <button type="button" className="btn" onClick={saveFile} disabled={loading}>
            <Icon name="download" />
            {t("report.saveJson")}
          </button>
          <a className="btn" href={href(`/case/${c.id}/audit`, { v: v.index })}>{t("case.action.audit")}</a>
          <a className="btn" href={href(`/case/${c.id}/letter`, { v: v.index })}>
            {t("case.action.letter")}
          </a>
          <button type="button" className="btn btn-ghost" onClick={() => back(href(`/case/${c.id}`, { v: v.index }))}>
            <Icon name="back" />
            {t("reader.back.answer")}
          </button>
        </div>
        <p className="small muted">
          {t("report.fileNote")}
        </p>
        {saved && (
          <p role="status" className="small" style={{ color: "var(--supported-ink)" }}>
            {t("feedback.downloaded", { name: saved })}
          </p>
        )}
        {missing.length > 0 && (
          <Banner tone="missing" title={t("report.titlesMissing")}>
            <p className="small">
              {t("report.titlesMissingBody", { ids: missing.join(", ") })}
            </p>
          </Banner>
        )}
      </div>

      <article className="report-sheet" aria-label={t("report.sheet")} lang="kk" translate="no">
        <header className="report-head">
          <div className="brand" style={{ margin: 0 }}>
            <Logo />
            <span>
              <span className="brand-name">Дәлел</span>
              <span className="brand-tag">Қазақстан заңдары бойынша анықтама</span>
            </span>
          </div>
          <div className="small" style={{ textAlign: "right" }}>
            <div>Жасалған уақыты: {formatDateTime(generatedAt.toISOString())}</div>
            <div>
              Жауап алынған: {formatDateTime(v.answer.finishedAt ?? v.createdAt)}
            </div>
            <div>
              Анықтама: <code>{c.id}-{v.index + 1}</code>
            </div>
          </div>
        </header>

        <h2 className="report-title">Құқықтық анықтама</h2>

        <section className="report-section">
          <h3>1. Жағдай (өз сөзіңізбен)</h3>
          <p className="situation">{v.question}</p>
          {previous && (
            <p className="small">
              Бұл — {versionLabel(v.index, v.basedOn, "kk")}. {versionLabel(previous.index, previous.basedOn, "kk")} нұсқасынан өзгерісі:{" "}
              <DiffText tokens={wordDiff(previous.question, v.question)} />
            </p>
          )}
        </section>

        <section className="report-section">
          <h3>2. Қысқа жауап</h3>
          <p>
            <strong>{st.label}.</strong> {answer.answer}
          </p>
        </section>

        <section className="report-section">
          <h3>3. Тұжырымдар және заңнан дәйексөздер</h3>
          <ol className="report-claims">
            {answer.claims.map((claim, i) => {
              const cs = claim.status === "supported" && !claim.evidence.length ? claimStatus("unverified", "kk") : claimStatus(claim.status, "kk");
              return (
                <li key={i}>
                  <p className="small" style={{ marginBottom: 2 }}>
                    Сұрақтың бөлігі: «{claim.part}»
                  </p>
                  <p style={{ marginBottom: 4 }}>
                    <strong>{claim.text}</strong> <span className="report-status">[{cs.label}]</span>
                  </p>
                  {claim.evidence.map((e) => {
                    const a = map[e.doc_id];
                    return (
                      <div key={`${e.chunk_id}:${e.start}`} className="report-quote">
                        <blockquote className="quote">{e.quote}</blockquote>
                        <p className="small" style={{ margin: "4px 0 0" }}>
                          {a ? (
                            <>
                              {a.title} · <span lang="ru">{a.act_title_ru}</span> · {actStatus(a.act_status, "kk")}
                              {a.repealed_article ? " · бап алып тасталған" : ""} ·{" "}
                            </>
                          ) : null}
                          <a href={sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from: `report.${c.id}.${v.index}` })}>
                            <code>{e.chunk_id}</code>
                          </a>
                          , таңбалар {e.start}–{e.end}
                        </p>
                      </div>
                    );
                  })}
                </li>
              );
            })}
          </ol>
          {answer.claims.length === 0 && <p>Жауапта жеке тұжырымдар жоқ.</p>}
        </section>

        <section className="report-section">
          <h3>4. Ашық қалған сұрақтар</h3>
          {open.length === 0 ? (
            <p>Барлық бөлікке дәйексөзі бар негіз табылды.</p>
          ) : (
            <ul>
              {open.map(({ claim, i }) => (
                <li key={i}>
                  «{claim.part}» — {claimStatus(claim.status, "kk").label.toLowerCase()}. {claimStatus(claim.status, "kk").hint}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="report-section">
          <h3>5. Дереккөздер</h3>
          {answer.citations.length === 0 ? (
            <p>Жауапта бап қолданылмады.</p>
          ) : (
            <ul>
              {answer.citations.map((id) => {
                const a = map[id];
                return (
                  <li key={id}>
                    <code>{id}</code>
                    {a && (
                      <>
                        {" "}
                        — {a.title}, <span lang="ru">{a.act_title_ru}</span>. {actStatus(a.act_status, "kk")}
                        {a.repealed_article ? ", бап алып тасталған" : ""}. Күшіне енген күні: {formatDate(a.valid_from, "kk")}
                        {a.valid_until ? `, аяқталған күні: ${formatDate(a.valid_until, "kk")}` : ""}.
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="report-section small">
          <h3>6. Техникалық мәліметтер</h3>
          <p>
            Нұсқа: {versionLabel(v.index, v.basedOn, "kk")} · іздеу режимі {answer.mode} · уақыты {seconds(answer.latency_s * 1000, "kk")} ·
            модельге сұрау: {answer.llm_calls} · модельге берілген үзінділер: {answer.retrieved.join(", ") || "жоқ"}.
          </p>
          <p>
            Корпус нұсқасы (снимок): <code>{answer.snapshot}</code>. Корпус: Big Data and Blockchain Technologies ҒЗО, Astana IT
            University, KazLegalQA негізіндегі конкурстық жинақ, CC BY 4.0.
          </p>
        </section>

        <footer className="report-foot small">
          Бұл анықтама ақпараттық сипатта және заң кеңесі емес. Әр тұжырымды көрсетілген дәйексөз және бап мәтіні бойынша
          тексеріңіз. Корпуста жоқ мән-жай мен нормалар бағаланбаған.
        </footer>
      </article>
    </div>
  );
}
