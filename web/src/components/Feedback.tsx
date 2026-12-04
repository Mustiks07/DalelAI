import { useId, useMemo, useState } from "react";
import type { Answer, Claim } from "../api/types";
import { copyText, downloadJson, stamp } from "../lib/download";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

const REASONS = [
  { id: "wrong_article", label: "Басқа бап керек еді" },
  { id: "misunderstood", label: "Сұрағым дұрыс түсінілмеді" },
  { id: "quote_not_supporting", label: "Дәйексөз тұжырымды растамайды" },
  { id: "other", label: "Басқа себеп" },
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
  const [done, setDone] = useState<string | null>(null);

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
      <h2 id={titleId}>Қате туралы хабарлау</h2>
      <p className="small">
        Дәлел бұл хабарламаны желіге өзі жібермейді. Файлды жүктеп алыңыз немесе мәтінін көшіріп, оны команда
        өкіліне не сарапшыға өзіңіз беріңіз.
      </p>
      <fieldset>
        <legend>Не дұрыс емес?</legend>
        {REASONS.map((r) => (
          <label key={r.id} className="choice">
            <input type="radio" name="reason" value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} />
            <span>{r.label}</span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor={`${titleId}-comment`}>Түсініктеме (міндетті емес)</label>
        <textarea
          id={`${titleId}-comment`}
          className="textarea"
          style={{ minHeight: "5rem" }}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <span className="hint">Жеке деректеріңізді (аты-жөні, ЖСН, мекенжай) жазбаңыз.</span>
      </div>
      <label className="choice">
        <input type="checkbox" checked={withQuestion} onChange={(e) => setWithQuestion(e.target.checked)} />
        <span>
          Сұрағымның мәтінін қосу
          <span className="hint" style={{ display: "block" }}>
            Әдепкі бойынша сіздің мән-жайыңыз хабарламаға кірмейді.
          </span>
        </span>
      </label>
      <div className="field">
        <span className="label" id={`${titleId}-preview`}>
          Хабарламаға дәл осы деректер кіреді:
        </span>
        <pre className="preview" aria-labelledby={`${titleId}-preview`} tabIndex={0}>
          {text}
        </pre>
      </div>
      {done && (
        <p role="status" className="small" style={{ color: "var(--supported-ink)" }}>
          {done}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={close}>
          Жабу
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => setDone((await copyText(text)) ? "Мәтін көшірілді." : "Көшіру мүмкін болмады: файлды жүктеңіз.")}
        >
          Мәтінді көшіру
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            const name = `dalel-feedback-${stamp()}.json`;
            downloadJson(name, payload);
            setDone(`Файл жүктелді: ${name}`);
          }}
        >
          <Icon name="download" />
          Файлды жүктеу
        </button>
      </div>
    </Dialog>
  );
}
