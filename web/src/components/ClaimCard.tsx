import { useState } from "react";
import type { Answer, ArticleSummary, Claim } from "../api/types";
import { claimStatus } from "../lib/labels";
import { t } from "../i18n";
import { Badge } from "./Status";
import { EvidenceItem } from "./Source";
import { FeedbackDialog } from "./Feedback";
import { Icon } from "./Icon";

export function claimDomId(version: number, index: number): string {
  return `claim-${version}-${index}`;
}

/** The status shown for a claim: a "supported" conclusion without a quote is not shown as confirmed. */
export function shownClaimStatus(claim: Claim) {
  const unbacked = claim.status === "supported" && claim.evidence.length === 0;
  return { unbacked, ...(unbacked ? claimStatus("unverified") : claimStatus(claim.status)) };
}

/** Parts the resident can clarify with a fact: no basis yet, or a conclusion that depends on a condition. */
export function needsClarification(claim: Claim): boolean {
  return claim.status === "missing" || claim.status === "conditional";
}

export function ClaimCard({
  claim,
  index,
  version,
  answer,
  from,
  target,
  articles,
  onOpenSource,
  onPreview,
  onRefinePart,
  selected = false,
  refined = false,
}: {
  claim: Claim;
  index: number;
  version: number;
  answer: Answer;
  from: (evIndex: number) => string;
  target: boolean;
  articles?: Record<string, ArticleSummary>;
  onOpenSource: () => void;
  onPreview: (index: number) => void;
  /** Only passed when the case supports a refinement and this part needs one. */
  onRefinePart?: () => void;
  /** This part is the one being clarified in the refinement form. */
  selected?: boolean;
  /** This version was created to clarify this part. */
  refined?: boolean;
}) {
  const [feedback, setFeedback] = useState(false);
  const st = shownClaimStatus(claim);
  const unbacked = st.unbacked;
  const retrieved = new Set(answer.retrieved);
  const partId = `${claimDomId(version, index)}-p`;

  return (
    <article
      id={claimDomId(version, index)}
      className={`claim tone-${st.tone}${target ? " is-target" : ""}${selected ? " is-selected" : ""}`}
      tabIndex={-1}
      aria-labelledby={`${claimDomId(version, index)}-t`}
    >
      <div className="claim-head">
        <span className="small muted">{t("part.n", { n: claim.section || index + 1 })}{claim.part && <> · <q id={partId} lang="kk" translate="no">{claim.part}</q></>}</span>
        <Badge tone={st.tone}>{st.label}</Badge>
        {selected && <span className="tag tag-focus">{t("claim.selected")}</span>}
        {refined && <span className="tag tag-focus">{t("claim.refinedHere")}</span>}
      </div>
      <p className="claim-text" id={`${claimDomId(version, index)}-t`} lang="kk" translate="no">
        {claim.text}
      </p>
      {(claim.status !== "supported" || unbacked) && <p className="claim-hint small muted">{st.hint}</p>}
      {unbacked && <p className="check-note">{t("claim.unbacked")}</p>}
      {claim.status === "conflict" && claim.evidence.length > 1 && (
        <p className="small">{t("claim.conflictHint")}</p>
      )}
      {claim.evidence.length > 0 && (
        <ul className="evidence-list">
          {claim.evidence.map((ev, i) => (
            <EvidenceItem
              key={`${ev.chunk_id}:${ev.start}:${ev.end}`}
              ev={ev}
              from={from(i)}
              inContext={answer.retrieved.length === 0 || retrieved.has(ev.chunk_id)}
              saved={articles?.[ev.doc_id]}
              onOpen={onOpenSource}
              previewKey={index + "." + i}
              onPreview={() => onPreview(i)}
            />
          ))}
        </ul>
      )}
      <div className={`claim-actions claim-foot-controls${onRefinePart || !claim.evidence.length ? "" : " compact-tools"}`}>
        {onRefinePart && (
          <button
            type="button"
            className="btn btn-small"
            aria-describedby={claim.part ? partId : undefined}
            onClick={onRefinePart}
          >
            {t("claim.refinePart")}
          </button>
        )}
        <button type="button" className="claim-feedback" aria-label={t("claim.report")} title={t("claim.report")} onClick={() => setFeedback(true)}>
          <Icon name="flag" size={16} />
        </button>
      </div>
      <FeedbackDialog open={feedback} onClose={() => setFeedback(false)} claim={claim} claimIndex={index} answer={answer} />
    </article>
  );
}
