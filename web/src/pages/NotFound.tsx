import { href } from "../lib/router";
import { t } from "../i18n";

export function NotFound({ what }: { what?: string }) {
  return (
    <div className="page page-narrow">
      <h1 tabIndex={-1} data-page-heading>
        {t("title.notFound")}
      </h1>
      <p>{what ?? t("notFound.body")}</p>
      <a className="btn btn-primary" href={href("/")}>
        {t("notFound.home")}
      </a>
    </div>
  );
}
