import type { ReactNode } from "react";
import type { ApiErrorInfo } from "../api/client";
import { errorText, type Tone } from "../lib/labels";
import { Icon } from "./Icon";

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`badge tone-${tone}`}>
      <Icon name={tone} size={14} />
      {children}
    </span>
  );
}

export function Banner({
  tone,
  title,
  children,
  role,
}: {
  tone: Tone;
  title: ReactNode;
  children?: ReactNode;
  role?: "alert" | "status";
}) {
  return (
    <div className={`banner tone-${tone}`} role={role}>
      <p className="banner-title">
        <Icon name={tone} />
        <span>{title}</span>
      </p>
      {children}
    </div>
  );
}

/** A technical failure. Visually and verbally distinct from any legal outcome. */
export function ErrorPanel({
  error,
  onRetry,
  retryLabel = "Қайталау",
  children,
}: {
  error: ApiErrorInfo;
  onRetry?: () => void;
  retryLabel?: string;
  children?: ReactNode;
}) {
  const t = errorText(error);
  const isTechnical = error.kind !== "aborted";
  return (
    <div className={`banner ${isTechnical ? "tone-error" : "tone-neutral"}`} role="alert" data-error-kind={error.kind}>
      <p className="banner-title">
        <Icon name={isTechnical ? "error" : "stop"} />
        <span>
          {isTechnical ? "Техникалық қате · " : ""}
          {t.title}
        </span>
      </p>
      <p>{t.body}</p>
      {isTechnical && (
        <p className="small muted">
          Код: <code>{error.code}</code>
          {error.status ? <> · HTTP {error.status}</> : null}
          {error.message ? <> · {error.message}</> : null}
        </p>
      )}
      {children}
      {onRetry && (
        <div className="cluster">
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            <Icon name="refresh" />
            {retryLabel}
          </button>
        </div>
      )}
    </div>
  );
}
