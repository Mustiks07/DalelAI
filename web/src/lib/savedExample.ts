import {getCase, importReport, session} from "../state/session";

export const SAVED_EXAMPLE_ID = "holiday-demo" as const;

export async function openSavedExample() {
  const current = getCase(SAVED_EXAMPLE_ID);
  if (current) return {id: current.id, version: current.versions[0]!.index};
  const response = await fetch("./examples/holiday-case.json");
  if (!response.ok) throw new Error("Saved example unavailable");
  const item = importReport("holiday-case.json", await response.text(), SAVED_EXAMPLE_ID);
  session.persistNow();
  return item;
}
