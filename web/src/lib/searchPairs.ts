import { api } from "../api/client";

export type Mode = "B" | "C";
export type Noise = "lat" | "nokz" | "typo";
export type Hit = { doc_id: string; start: number; end: number };
export type Variant = { question: string } & Record<Mode, Hit[]>;
export type Pair = { id: string; noise: Noise; targets: string[]; clean: Variant; noisy: Variant };
export type Dataset = {
  format: string; snapshot: string; gold_sha256: string; search_sha256: string;
  titles: Record<string, string>; pairs: Pair[];
};
export const modes = ["B", "C"] as const;
export const noiseNames: Record<Noise, string> = { lat: "Латынша жазу", nokz: "Қазақ әріптерін алмастыру", typo: "Теру қатесі" };

export async function readPairs(signal: AbortSignal): Promise<Dataset> {
  const response = await fetch("./examples/search-pairs.json", { signal });
  if (!response.ok) throw new Error(String(response.status));
  const data: Dataset = await response.json();
  if (data.format !== "dalel-search-pairs/1" || !Array.isArray(data.pairs)) throw new Error("format");
  return data;
}

export interface SearchRow {
  key: "clean" | "noisy";
  mode: Mode;
  question: string;
  hits: (Hit & {chunk_id: string})[];
}

export async function searchPair(clean: string, noisy: string, signal: AbortSignal, onRow?: (row: SearchRow) => void) {
  const rows = [];
  for (const [key, question] of [["clean", clean], ["noisy", noisy]] as const) {
    for (const mode of modes) {
      const result = await api.search(question, mode, 10, signal);
      const hits = [];
      const seen = new Set<string>();
      for (const item of result.items) {
        if (seen.has(item.doc_id)) continue;
        seen.add(item.doc_id);
        hits.push({doc_id: item.doc_id, chunk_id: item.chunk_id, start: item.start, end: item.end});
        if (hits.length === 5) break;
      }
      const row = {key, mode, question, hits};
      rows.push(row);
      onRow?.(row);
    }
  }
  return rows;
}
