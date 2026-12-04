import { codePointLength } from "./codepoints";

// The API validates the trimmed query in Unicode code points (Python len).
export const MAX_QUESTION = 1800;
export function questionLengthError(text: string): string {
  const count = codePointLength(text.trim());
  return count > MAX_QUESTION ? `Сұрақта ${count} таңба бар. Сұрақты ${MAX_QUESTION} таңбаға дейін қысқартыңыз.` : "";
}
