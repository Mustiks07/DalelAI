import { useId, useRef, useState } from "react";
import type { Claim, TrialResult } from "../api/types";
import { groupClaims } from "../lib/evidenceImpact";
import { claimStatus } from "../lib/labels";
import { t, useLang } from "../i18n";
import { Badge } from "./Status";
import { sourceHref } from "./Source";
import "./trialProjection.css";

export function TrialProjection({original, revised, excluded, archivedSha, from}: {
  original: TrialResult; revised: TrialResult; excluded: string[]; archivedSha?: string; from: string;
}) {
  useLang();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const groups = groupClaims(original.answer, revised.answer);
  const [index, setIndex] = useState(0);
  const group = groups[index];
  if (!group) return null;
  function open() {
    const affected = groups.findIndex(g => g.before.some(c => c.evidence.some(e => excluded.includes(e.chunk_id))));
    setIndex(Math.max(0, affected));
    dialog.current?.showModal();
  }
  return <>
    <button type="button" className="btn" aria-haspopup="dialog" onClick={open} ref={trigger}>{t("project.open")}</button>
    <dialog ref={dialog} className="trial-projection" aria-labelledby={titleId} onClose={()=>trigger.current?.focus()}>
      <div className="project-wrap">
        <header className="project-head">
          <div><p className="eyebrow">{archivedSha ? t("four.eyebrow", {sha: archivedSha.slice(0,7)}) : t("lab.fresh")}</p>
            <h2 id={titleId}>{t("project.title")}</h2></div>
          <button type="button" className="btn" onClick={()=>dialog.current?.close()}>{t("project.close")}</button>
        </header>
        <div className="project-context"><span>{t("lab.removed")}</span> {excluded.map(id=><code key={id}>{id}</code>)}</div>
        <div className="project-nav" role="group" aria-label={t("project.parts")}>{groups.map((g,i)=>
          <button key={g.key} type="button" className="btn" aria-pressed={index===i} onClick={()=>setIndex(i)}>{t("project.part",{n:i+1})}</button>)}</div>
        <h3 className="project-question" lang="kk" translate="no">{group.part}</h3>
        <div className="project-pair" key={group.key}>
          <ProjectedClaims title={t("lab.originalAnswer")} claims={group.before} excluded={[]} from={from}/>
          <ProjectedClaims title={t("lab.reducedAnswer")} claims={group.after} excluded={excluded} from={from}/>
        </div>
      </div>
    </dialog>
  </>;
}

function ProjectedClaims({title, claims, excluded, from}: {title: string; claims: Claim[]; excluded: string[]; from: string}) {
  return <section className="project-side">
    <h4>{title}</h4>
    {claims.length===0 && <p>{t("project.noClaim")}</p>}
    {claims.map((claim,i)=>{
      const status = claimStatus(claim.status);
      return <div className="project-claim" key={i}>
        <Badge tone={status.tone}>{status.label}</Badge>
        <p lang="kk" translate="no">{claim.text}</p>
        {claim.evidence.map((e,j)=><details className="project-source" key={j}>
          <summary>{e.doc_id} · {t("project.quote")}</summary>
          {excluded.includes(e.chunk_id) && <p className="banner tone-conflict">{t("project.excludedCited")}</p>}
          <blockquote lang="kk" translate="no">{e.quote}</blockquote>
          <a target="_blank" rel="noopener" href={sourceHref({docId:e.doc_id,start:e.start,end:e.end,from})}>{t("incoming.openRange")} ↗</a>
        </details>)}
      </div>;
    })}
  </section>;
}
