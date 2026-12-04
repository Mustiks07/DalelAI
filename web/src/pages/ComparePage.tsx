import { useId } from "react";
import { t, type Key } from "../i18n";
import { tx } from "../i18n/tx";
import { useCase, type CaseRecord, type CaseVersion } from "../state/session";
import { compareClaims, setDiff, type CompareRow } from "../lib/compare";
import { wordDiff } from "../lib/diff";
import { answerStatus, claimStatus, versionLabel } from "../lib/labels";
import { href, navigate, type Route } from "../lib/router";
import { DiffText } from "../components/DiffText";
import { Badge, Banner } from "../components/Status";
import { NotFound } from "./NotFound";

const ROW: Record<CompareRow["kind"], { label: Key; tone: "supported" | "conditional" | "missing" | "neutral" }> = {
  same: { label: "compare.same", tone: "neutral" },
  changed: { label: "compare.changed", tone: "conditional" },
  added: { label: "compare.added", tone: "supported" },
  removed: { label: "compare.removed", tone: "missing" },
};

export function ComparePage({ route }: { route: Route }) {
  const c = useCase(route.path[1]);
  if (!c) return <NotFound what={t("compare.notInSession")} />;
  if (c.versions.length < 2)
    return <NotFound what={t("compare.needTwo")} />;
  const pick = (key: string, fallback: CaseVersion) => c.versions.find((v) => v.index === Number(route.params.get(key))) ?? fallback;
  const a = pick("a", c.versions[0]!);
  const b = pick("b", c.versions[c.versions.length - 1]!);
  return <Compare c={c} a={a} b={b} />;
}

function Compare({ c, a, b }: { c: CaseRecord; a: CaseVersion; b: CaseVersion }) {
  const id = useId();
  const A = a.answer.data;
  const B = b.answer.data;
  const rows = A && B ? compareClaims(A, B) : [];
  const changed = rows.filter((r) => r.kind !== "same").length;
  const kept = rows.length - changed;
  const cites = A && B ? setDiff(A.citations, B.citations) : null;
  const select = (key: "a" | "b", value: string) =>
    navigate(href(`/case/${c.id}/compare`, { a: key === "a" ? value : a.index, b: key === "b" ? value : b.index }), { replace: true });

  return (
    <div className="page">
      <p className="eyebrow">{t("case.versionsNav")}</p>
      <h1 tabIndex={-1} data-page-heading>
        {t("title.compare")}
      </h1>
      <div className="toolbar">
        {(["a", "b"] as const).map((key) => (
          <div className="field" key={key} style={{ minWidth: "12rem" }}>
            <label htmlFor={`${id}-${key}`}>{key === "a" ? t("compare.earlier") : t("compare.newer")}</label>
            <select
              id={`${id}-${key}`}
              className="select"
              value={(key === "a" ? a : b).index}
              onChange={(e) => select(key, e.target.value)}
            >
              {c.versions.map((v) => (
                <option key={v.index} value={v.index}>
                  {versionLabel(v.index, v.basedOn)}
                </option>
              ))}
            </select>
          </div>
        ))}
        <a className="btn btn-ghost" href={href(`/case/${c.id}`, { v: b.index })} style={{ alignSelf: "end" }}>
          {t("reader.back.answer")}
        </a>
      </div>

      <section className="card" aria-labelledby={`${id}-sit`}>
        <h2 id={`${id}-sit`}>{t("compare.situation")}</h2>
        <p className="situation" lang="kk" translate="no">
          <DiffText tokens={wordDiff(a.question, b.question)} />
        </p>
        <p className="small muted" style={{ marginBottom: 0 }}>
          {tx("compare.legend", { struck: <del className="diff-del">{t("compare.struck")}</del>, a: versionLabel(a.index, a.basedOn),
            marked: <ins className="diff-add">{t("compare.marked")}</ins>, b: versionLabel(b.index, b.basedOn) })}
        </p>
      </section>

      {(!A || !B) && (
        <Banner tone="missing" title={t("compare.notReady")}>
          <p className="small">{t("compare.notReadyBody")}</p>
        </Banner>
      )}

      {A && B && (
        <>
          <div className="section-head">
            <h2>{t("compare.claims")}</h2>
            <span className="small" role="status">
              {t("compare.stats", { changed, kept })}{" "}
              {answerStatus(A.status).label} → {answerStatus(B.status).label}
            </span>
          </div>
          <ol className="plain-list stack">
            {rows.map((r, i) => (
              <li key={i} className={`claim tone-${ROW[r.kind].tone === "neutral" ? "neutral" : ROW[r.kind].tone}`}>
                <div className="claim-head">
                  <Badge tone={ROW[r.kind].tone}>{t(ROW[r.kind].label)}</Badge>
                  <span className="small muted" lang="kk" translate="no">{(r.after ?? r.before)!.part}</span>
                </div>
                <div className="two-col">
                  <Side label={versionLabel(a.index, a.basedOn)} c={c} v={a} index={r.beforeIndex} claim={r.before} other={r.after} side="before" />
                  <Side label={versionLabel(b.index, b.basedOn)} c={c} v={b} index={r.afterIndex} claim={r.after} other={r.before} side="after" />
                </div>
              </li>
            ))}
          </ol>
          {cites && (
            <section className="panel small" style={{ marginTop: "var(--space-5)" }} aria-label={t("compare.citeChanges")}>
              <h2 style={{ fontSize: "var(--step-0)" }}>{t("summary.articles")}</h2>
              <p>
                {t("compare.kept")} {cites.kept.length ? cites.kept.map((d) => <code key={d}>{d} </code>) : t("summary.none")}
                <br />
                {t("compare.citeAdded")} {cites.added.length ? cites.added.map((d) => <code key={d}>{d} </code>) : t("summary.none")}
                <br />
                {t("compare.citeRemoved")} {cites.removed.length ? cites.removed.map((d) => <code key={d}>{d} </code>) : t("summary.none")}
              </p>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Side({
  label,
  c,
  v,
  index,
  claim,
  other,
  side,
}: {
  label: string;
  c: CaseRecord;
  v: CaseVersion;
  index?: number;
  claim?: CompareRow["before"];
  other?: CompareRow["before"];
  side: "before" | "after";
}) {
  if (!claim || index === undefined)
    return (
      <div className="panel small">
        <p className="eyebrow">{label}</p>
        <p className="muted" style={{ margin: 0 }}>
          {t("compare.noSuchPart")}
        </p>
      </div>
    );
  const st = claimStatus(claim.status);
  const tokens = other ? wordDiff(side === "before" ? claim.text : other.text, side === "before" ? other.text : claim.text) : null;
  return (
    <div className="panel">
      <p className="eyebrow">{label}</p>
      <p style={{ marginBottom: "var(--space-2)" }}>
        <Badge tone={st.tone}>{st.label}</Badge>
      </p>
      <p style={{ fontWeight: 550 }} lang="kk" translate="no">{tokens ? <DiffText tokens={tokens} show={side} /> : claim.text}</p>
      <p className="small" style={{ margin: 0 }}>
        {claim.evidence.length ? (
          <>
            {t("compare.basis")}{" "}
            {claim.evidence.map((e) => (
              <code key={`${e.chunk_id}:${e.start}`}>{e.chunk_id} </code>
            ))}
            ·{" "}
            <a href={href(`/case/${c.id}`, { v: v.index, claim: index })}>
              {t("compare.more")}
            </a>
          </>
        ) : (
          <span className="muted">{t("part.noQuote")}</span>
        )}
      </p>
    </div>
  );
}
