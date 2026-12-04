import { href } from "../lib/router";

export function NotFound({ what }: { what?: string }) {
  return (
    <div className="page page-narrow">
      <h1 tabIndex={-1} data-page-heading>
        Бет табылмады
      </h1>
      <p>{what ?? "Мұндай бет жоқ."}</p>
      <a className="btn btn-primary" href={href("/")}>
        Басты бетке
      </a>
    </div>
  );
}
