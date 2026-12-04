import { useEffect } from "react";
import { href, navigate } from "../lib/router";
import { useCases } from "../state/session";

export function CheckEntry() {
  const cases = useCases();
  const record = cases.find(item => item.versions.some(v => v.answer.data));
  const version = record?.versions.slice().reverse().find(v => v.answer.data);
  const target = record && version ? href(`/case/${record.id}/audit`, { v: version.index }) : null;
  useEffect(() => { if (target) navigate(target, { replace: true }); }, [target]);
  if (target) return null;
  return <section className="page page-narrow">
    <h1 data-page-heading tabIndex={-1}>Дәйексөздерді тексеру</h1>
    <p>Тексеру үшін жауап алыңыз немесе сақталған анықтаманы ашыңыз.</p>
    <div className="cluster"><a className="btn btn-primary" href={href("/")}>Жаңа сұрақ</a>
      <a className="btn" href={href("/session")}>Сақталған анықтаманы ашу</a></div>
  </section>;
}
