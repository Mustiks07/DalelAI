import type { DiffToken } from "../lib/diff";

export function DiffText({ tokens, show = "both" }: { tokens: DiffToken[]; show?: "both" | "before" | "after" }) {
  return (
    <>
      {tokens.map((t, i) => {
        if (t.op === "same") return <span key={i}>{t.text}</span>;
        if (t.op === "add") {
          if (show === "before") return null;
          return (
            <ins key={i} className="diff-add">
              <span className="visually-hidden">[қосылды: </span>
              {t.text}
              <span className="visually-hidden">]</span>
            </ins>
          );
        }
        if (show === "after") return null;
        return (
          <del key={i} className="diff-del">
            <span className="visually-hidden">[алынды: </span>
            {t.text}
            <span className="visually-hidden">]</span>
          </del>
        );
      })}
    </>
  );
}
