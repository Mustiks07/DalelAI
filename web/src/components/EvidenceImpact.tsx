import { useId } from "react";
import type { Answer, Evidence } from "../api/types";
import { evidenceImpact } from "../lib/evidenceImpact";
import { sourceHref } from "./Source";

const labels = {
  kept: "Бастапқы сілтемелер сақталады",
  mixed: "Бастапқы сілтемелердің бір бөлігі қалады",
  removed: "Бастапқы сілтемелердің бәрі алынады",
  uncited: "Бастапқы жауапта сілтеме жоқ",
};

function Citations({ items }: { items: Evidence[] }) {
  return <ul className="impact-links">{items.map((e) => (
    <li key={JSON.stringify([e.chunk_id, e.start, e.end])}>
      <a href={sourceHref({ docId: e.doc_id, start: e.start, end: e.end, from: "lab" })}>
        {e.doc_id} · {e.start}–{e.end}
      </a>
    </li>
  ))}</ul>;
}

export function EvidenceImpact({ original, excluded, revised, onSelect }: {
  original: Answer;
  excluded: ReadonlySet<string>;
  revised?: Answer;
  onSelect?: (chunks: Set<string>) => void;
}) {
  const id = useId();
  const rows = evidenceImpact(original, excluded, revised);
  const given = new Set(original.retrieved);
  return <section className="card stack" aria-labelledby={id}>
    <h3 id={id}>{revised ? "Қайта жауапта қолданылған негіздер" : "Қай тұжырымның сілтемесі алынады?"}</h3>
    {!revised && <p className="small muted">Үзіндіні таңдағанда әр сұраққа қатысты сілтемелер бірден жаңарады. Модельді қайта іске қосудың қажеті жоқ.</p>}
    <ol className="impact-list">{rows.map((row) => {
      const chunks = new Set([...row.remaining, ...row.lost].map((e) => e.chunk_id).filter((c) => given.has(c)));
      return <li key={row.key}>
        <strong>{row.part}</strong>
        <p className="small impact-status" data-impact={row.status}>{labels[row.status as keyof typeof labels]}</p>
        {row.remaining.length > 0 && <><span className="small">Қалатын дәйексөздер</span><Citations items={row.remaining} /></>}
        {row.lost.length > 0 && <><span className="small">Алынатын дәйексөздер</span><Citations items={row.lost} /></>}
        {revised && (row.after.length > 0
          ? <><span className="small">Жаңа жауаптың дәйексөздері</span><Citations items={row.after} /></>
          : <p className="small">{row.afterStatuses.includes("missing") ? "Модель бұл бөлікке негіз жетпейтінін көрсетті." : "Қайта жауапта осы бөлікке сілтеме көрсетілмеді."}</p>)}
        {onSelect && chunks.size > 0 && <button type="button" className="btn btn-small"
          onClick={() => onSelect(chunks)}>Тек осы бөліктің үзінділерін белгілеу</button>}
      </li>;
    })}</ol>
  </section>;
}
