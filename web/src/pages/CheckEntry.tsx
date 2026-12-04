import { useEffect } from "react";
import { href, navigate } from "../lib/router";
import { useCases } from "../state/session";
import { t } from "../i18n";

export function CheckEntry() {
  const cases = useCases();
  const record = cases.find(item => item.versions.some(v => v.answer.data));
  const version = record?.versions.slice().reverse().find(v => v.answer.data);
  const target = record && version ? href(`/case/${record.id}/audit`, { v: version.index }) : null;
  useEffect(() => { if (target) navigate(target, { replace: true }); }, [target]);
  if (target) return null;
  return <section className="page page-narrow">
    <h1 data-page-heading tabIndex={-1}>{t("title.check")}</h1>
    <p>{t("check.lead")}</p>
    <div className="cluster"><a className="btn btn-primary" href={href("/")}>{t("crumb.newQuestion")}</a>
      <a className="btn" href={href("/session")}>{t("check.openSaved")}</a></div>
  </section>;
}
