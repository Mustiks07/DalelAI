import type { Answer } from "../api/types";
import { t } from "../i18n";
import { answerStatus, claimStatus, seconds } from "../lib/labels";
import { Badge } from "./Status";
import { sourceHref } from "./Source";

/** Compact answer for side-by-side expert comparison. */
export function AnswerSummary({ answer, from, highlight }: { answer: Answer; from: string; highlight?: Set<string> }) {
  const st = answerStatus(answer.status);
  return (
    <div className="stack">
      <div className={`banner tone-${st.tone}`}>
        <p className="banner-title">
          <Badge tone={st.tone}>{st.label}</Badge>
        </p>
        {answer.status === "partial" && (
          <p className="small">{t("summary.partial")}</p>
        )}
        {answer.abstain && <p className="small">{t("summary.abstain")}</p>}
      </div>
      {answer.answer && <p style={{ margin: 0 }} lang="kk" translate="no">{answer.answer}</p>}
      <ol className="plain-list stack small">
        {answer.claims.map((c, i) => {
          const cs = c.status === "supported" && !c.evidence.length ? claimStatus("unverified") : claimStatus(c.status);
          return (
            <li key={i} className={`claim tone-${cs.tone}`} style={{ padding: "var(--space-3)" }}>
              <div className="claim-head" style={{ marginBottom: 4 }}>
                <Badge tone={cs.tone}>{cs.label}</Badge>
              </div>
              <p className="muted" style={{ marginBottom: 4 }} lang="kk" translate="no">
                «{c.part}»
              </p>
              <p style={{ marginBottom: 4, fontWeight: 550 }} lang="kk" translate="no">{c.text}</p>
              {c.evidence.length > 0 && (
                <p style={{ margin: 0 }}>
                  {t("summary.quote")}{" "}
                  {c.evidence.map((e) => (
                    <a key={`${e.chunk_id}:${e.start}`} href={sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from })}>
                      <code>{e.chunk_id}</code>{" "}
                    </a>
                  ))}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <dl className="meta">
        <dt>{t("summary.given")}</dt>
        <dd>
          {answer.retrieved.length
            ? answer.retrieved.map((id) => (
                <code key={id} style={highlight?.has(id) ? { background: "var(--del-bg)" } : undefined}>
                  {id}{" "}
                </code>
              ))
            : t("summary.none")}
        </dd>
        <dt>{t("summary.articles")}</dt>
        <dd>{answer.citations.length ? answer.citations.map((id) => <code key={id}>{id} </code>) : t("summary.none")}</dd>
        <dt>{t("case.meta.time")}</dt>
        <dd>{seconds(answer.latency_s * 1000)}</dd>
        <dt>{t("case.meta.calls")}</dt>
        <dd>{answer.llm_calls}</dd>
      </dl>
    </div>
  );
}
