import type { DiffToken } from "../lib/diff";
import { t, useLang } from "../i18n";

export function DiffText({ tokens, show = "both" }: { tokens: DiffToken[]; show?: "both" | "before" | "after" }) {
  // The diffed text is the resident's own; only the hidden markers follow the interface language.
  const lang = useLang();
  return (
    <>
      {tokens.map((token, i) => {
        if (token.op === "same") return <span key={i}>{token.text}</span>;
        if (token.op === "add") {
          if (show === "before") return null;
          return (
            <ins key={i} className="diff-add">
              <span className="visually-hidden" lang={lang}>{t("diff.added")}</span>
              {token.text}
              <span className="visually-hidden">]</span>
            </ins>
          );
        }
        if (show === "after") return null;
        return (
          <del key={i} className="diff-del">
            <span className="visually-hidden" lang={lang}>{t("diff.removed")}</span>
            {token.text}
            <span className="visually-hidden">]</span>
          </del>
        );
      })}
    </>
  );
}
