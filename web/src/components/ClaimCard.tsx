import { useState } from "react";
import type { Answer, ArticleSummary, Claim } from "../api/types";
import { claimStatus } from "../lib/labels";
import { Badge } from "./Status";
import { EvidenceItem } from "./Source";
import { FeedbackDialog } from "./Feedback";
import { Icon } from "./Icon";

export function claimDomId(version: number, index: number): string {
  return `claim-${version}-${index}`;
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
  onRefine,
}: {
  claim: Claim;
  index: number;
  version: number;
  answer: Answer;
  from: (evIndex: number) => string;
  target: boolean;
  articles?: Record<string, ArticleSummary>;
  onOpenSource: () => void;
  onRefine?: () => void;
}) {
  const [feedback, setFeedback] = useState(false);
  // A "supported" conclusion without a quote is not shown as confirmed.
  const unbacked = claim.status === "supported" && claim.evidence.length === 0;
  const st = unbacked ? claimStatus("unverified") : claimStatus(claim.status);
  const retrieved = new Set(answer.retrieved);

  return (
    <article
      id={claimDomId(version, index)}
      className={`claim tone-${st.tone}${target ? " is-target" : ""}`}
      tabIndex={-1}
      aria-labelledby={`${claimDomId(version, index)}-t`}
    >
      <div className="claim-head">
        <Badge tone={st.tone}>{st.label}</Badge>
        <span className="small muted">{index + 1}-бөлік</span>
      </div>
      {claim.part && (
        <p className="claim-part">
          Сұрақтың бөлігі: <q>{claim.part}</q>
        </p>
      )}
      <p className="claim-text" id={`${claimDomId(version, index)}-t`}>
        {claim.text}
      </p>
      <p className="small muted">{st.hint}</p>
      {unbacked && <p className="check-note">Сервер бұл тұжырымды расталды деп белгіледі, бірақ дәйексөз бермеді.</p>}
      {claim.status === "conflict" && claim.evidence.length > 1 && (
        <p className="small">Төмендегі нормаларды қатар оқыңыз: олардың қайсысы сіздің жағдайыңызға қолданылатыны мән-жайға байланысты.</p>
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
            />
          ))}
        </ul>
      )}
      <div className="claim-actions">
        {onRefine && (claim.status === "conditional" || claim.status === "missing") && (
          <button type="button" className="btn btn-small" onClick={onRefine}>
            Мән-жайды нақтылау
          </button>
        )}
        <button type="button" className="btn btn-small btn-ghost" onClick={() => setFeedback(true)}>
          <Icon name="flag" size={16} />
          Қате туралы хабарлау
        </button>
      </div>
      <FeedbackDialog open={feedback} onClose={() => setFeedback(false)} claim={claim} claimIndex={index} answer={answer} />
    </article>
  );
}
