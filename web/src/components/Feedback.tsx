import { useId, useMemo, useState } from "react";
import { t, type Key } from "../i18n";
import type { Answer, Claim } from "../api/types";
import { copyText, downloadJson, stamp } from "../lib/download";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

const REASONS = [
  { id: "wrong_article" }, { id: "misunderstood" }, { id: "quote_not_supporting" }, { id: "other" },
] as const;

export const FEEDBACK_FORMAT = "dalel-feedback/1";

/**
 * Error report next to a concrete conclusion. The API has no feedback route, so the
 * only real channel is a file (or the clipboard) the resident hands over themselves.
 * Nothing is sent over the network. The question text is attached only on request.
 */
export function FeedbackDialog({
  open,
  onClose,
  claim,
  claimIndex,
  answer,
}: {
  open: boolean;
  onClose: () => void;
  claim: Claim;
  claimIndex: number;
  answer: Answer;
}) {
  const titleId = useId();
  const [reason, setReason] = useState<(typeof REASONS)[number]["id"]>("wrong_article");
  const [comment, setComment] = useState("");
  const [withQuestion, setWithQuestion] = useState(false);
  // Kept as a key with values, translated when shown, so a language switch re-labels it.
  const [done, setDone] = useState<{ key: Key; vars?: Record<string, string> } | null>(null);

  const payload = useMemo(
    () => ({
      format: FEEDBACK_FORMAT,
      created_at: new Date().toISOString(),
      reason,
      comment: comment.trim() || null,
      claim: {
        index: claimIndex,
        text: claim.text,
        status: claim.status,
        evidence: claim.evidence.map(({ doc_id, chunk_id, start, end }) => ({ doc_id, chunk_id, start, end })),
        ...(withQuestion ? { part: claim.part } : {}),
      },
      answer: {
        mode: answer.mode,
        status: answer.status,
        retrieved: answer.retrieved,
        citations: answer.citations,
        snapshot: answer.snapshot,
        latency_s: answer.latency_s,
        llm_calls: answer.llm_calls,
      },
      question: withQuestion ? answer.question : null,
      client: "dalel-web/0.1.0",
    }),
    [reason, comment, withQuestion, claim, claimIndex, answer],
  );
  const text = JSON.stringify(payload, null, 2);

  const close = () => {
    setDone(null);
    onClose();
  };

  return (
    <Dialog open={open} onClose={close} labelledBy={titleId}>
      <h2 id={titleId}>{t("claim.report")}</h2>
      <p className="small">
        {t("feedback.lead")}
      </p>
      <fieldset>
        <legend>{t("feedback.what")}</legend>
        {REASONS.map((r) => (
          <label key={r.id} className="choice">
            <input type="radio" name="reason" value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} />
            <span>{t(`feedback.reason.${r.id}`)}</span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor={`${titleId}-comment`}>{t("feedback.comment")}</label>
        <textarea
          id={`${titleId}-comment`}
          className="textarea"
          style={{ minHeight: "5rem" }}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <span className="hint">{t("feedback.noPersonal")}</span>
      </div>
      <label className="choice">
        <input type="checkbox" checked={withQuestion} onChange={(e) => setWithQuestion(e.target.checked)} />
        <span>
          {t("feedback.withQuestion")}
          <span className="hint" style={{ display: "block" }}>
            {t("feedback.withQuestionHint")}
          </span>
        </span>
      </label>
      <div className="field">
        <span className="label" id={`${titleId}-preview`}>
          {t("feedback.preview")}
        </span>
        <pre className="preview" aria-labelledby={`${titleId}-preview`} tabIndex={0} translate="no">
          {text}
        </pre>
      </div>
      {done && (
        <p role="status" className="small" style={{ color: "var(--supported-ink)" }}>
          {t(done.key, done.vars)}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={close}>
          {t("feedback.close")}
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => setDone({ key: (await copyText(text)) ? "feedback.copied" : "feedback.copyFailed" })}
        >
          {t("feedback.copy")}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            const name = `dalel-feedback-${stamp()}.json`;
            downloadJson(name, payload);
            setDone({ key: "feedback.downloaded", vars: { name } });
          }}
        >
          <Icon name="download" />
          {t("feedback.download")}
        </button>
      </div>
    </Dialog>
  );
}
