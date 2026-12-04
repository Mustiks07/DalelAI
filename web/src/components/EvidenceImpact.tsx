import { useId } from "react";
import { t, type Key } from "../i18n";
import type { Answer, Evidence } from "../api/types";
import { evidenceImpact } from "../lib/evidenceImpact";
import { sourceHref } from "./Source";

const labels: Record<"kept" | "mixed" | "removed" | "uncited", Key> = {
  kept: "impact.kept", mixed: "impact.mixed", removed: "impact.removed", uncited: "impact.uncited",
};

function Citations({ items }: { items: Evidence[] }) {
  return <ul className="impact-links">{items.map((e) => (
    <li key={JSON.stringify([e.chunk_id, e.start, e.end])}>
      <a href={sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from: "lab" })}>
        {e.doc_id} · {e.start}–{e.end}
      </a>
    </li>
  ))}</ul>;
}

export function EvidenceImpact({ original, excluded, revised, onSelect }: {
  original: Answer;
  excluded: ReadonlySet<string>;
  revised?: Answer;
  onSelect?: (chunks: Set<string>) => void;
}) {
  const id = useId();
  const rows = evidenceImpact(original, excluded, revised);
  const given = new Set(original.retrieved);
  return <section className="card stack" aria-labelledby={id}>
    <h3 id={id}>{revised ? t("impact.revisedHeading") : t("impact.heading")}</h3>
    {!revised && <p className="small muted">{t("impact.hint")}</p>}
    <ol className="impact-list">{rows.map((row) => {
      const chunks = new Set([...row.remaining, ...row.lost].map((e) => e.chunk_id).filter((c) => given.has(c)));
      return <li key={row.key}>
        <strong lang="kk" translate="no">{row.part}</strong>
        <p className="small impact-status" data-impact={row.status}>{t(labels[row.status as keyof typeof labels])}</p>
        {row.remaining.length > 0 && <><span className="small">{t("impact.remaining")}</span><Citations items={row.remaining} /></>}
        {row.lost.length > 0 && <><span className="small">{t("impact.lost")}</span><Citations items={row.lost} /></>}
        {revised && (row.after.length > 0
          ? <><span className="small">{t("impact.after")}</span><Citations items={row.after} /></>
          : <p className="small">{row.afterStatuses.includes("missing") ? t("impact.modelMissing") : t("impact.noLink")}</p>)}
        {onSelect && chunks.size > 0 && <button type="button" className="btn btn-small"
          onClick={() => onSelect(chunks)}>{t("impact.selectPart")}</button>}
      </li>;
    })}</ol>
  </section>;
}
