import { describe, expect, it } from "vitest";
import type { Answer, Claim, Evidence, TrialResult } from "../../src/api/types";
import { evidenceImpact } from "../../src/lib/evidenceImpact";
import { trialReport } from "../../src/lib/trialReport";
import examples from "../../../contracts/examples.json";

const base = examples.answer as Answer;
const ev = base.claims[0]!.evidence[0]!;
const next: Evidence = { ...ev, chunk_id: "DEMO:2#0", doc_id: "DEMO:2" };
const claim = (section: number, evidence: Evidence[], part: string): Claim =>
  ({ section, evidence, part, status: evidence.length ? "supported" : "missing", text: part });

describe("actual cited spans across a trial", () => {
  it("aligns reworded and reordered answers by section, retaining a second citation to the same question", () => {
    const full = { ...base, claims: [claim(1, [ev, next, ev], "first"), claim(2, [ev], "second")] };
    const reduced = { ...base, claims: [claim(2, [], "reworded"), claim(1, [next], "different")] };
    const [one, two] = evidenceImpact(full, new Set([ev.chunk_id]), reduced);
    expect(one).toMatchObject({ status: "mixed", remaining: [next], lost: [ev], after: [next] });
    expect(two).toMatchObject({ status: "removed", after: [], afterStatuses: ["missing"] });
  });
  it("preserves unaligned legacy parts without crediting a citation to the wrong assertion", () => {
    const legacy = { ...base, claims: base.claims.map((c) => ({ ...c, section: undefined })) };
    const rows = evidenceImpact(legacy, new Set(), { ...legacy, claims: [{ ...legacy.claims[0]!, part: "Жаңа" }] });
    expect(rows[0]?.after).toEqual([]);
    expect(rows.at(-1)).toMatchObject({ part: "Жаңа", status: "uncited", after: [ev] });
  });
});

describe("offline trial report", () => {
  const full: TrialResult = { trial_id: "trial", answer: { ...base, question: "Мысал <бап> & сұрақ?" },
    found: examples.search.items, sent: [{ chunk_id: ev.chunk_id, citable: true, units: [ev] }] };
  it("contains both runs, literal quote, its source and local links without executing question markup", () => {
    const html = trialReport(full, { ...full, sent: [], answer: { ...full.answer, claims: [], retrieved: [] } }, [ev.chunk_id]);
    expect(html).toContain("Мысал &lt;бап&gt; &amp; сұрақ?");
    expect(html).toContain('href="#full-0"');
    expect(html).toContain("Үзінді мәтінімен дәл сәйкес келеді.");
    expect(html).toContain("Модельге берілген нақты мәтін");
    expect(html).not.toContain("<script");
    expect(html).toContain("Алынғаннан кейінгі жауап");
    expect(html).toContain("Модельге берілмеді");
    expect(() => trialReport(full, { ...full, trial_id: "another" }, [])).toThrow();
  });
  it("flags a quote that differs from the retrieved passage", () => {
    const other = { ...full, found: full.found.map((p) => ({ ...p, text: "" })) };
    expect(trialReport(other, other, [])).toContain("Мәтіннің сәйкестігі расталмады.");
  });
});
