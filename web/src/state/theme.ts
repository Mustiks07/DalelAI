import { Store, useStore } from "./store";

export type ThemeChoice = "system" | "light" | "dark";
const KEY = "dalel.theme"; // a display preference only, no personal data

function initial(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    /* storage disabled */
  }
  return "system";
}

export const theme = new Store<ThemeChoice>(initial());

export function applyTheme(choice: ThemeChoice): void {
  document.documentElement.dataset.theme = choice;
}

export function setTheme(choice: ThemeChoice): void {
  theme.set(choice);
  applyTheme(choice);
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    /* ignore */
  }
}

export function useTheme(): ThemeChoice {
  return useStore(theme, (t) => t);
}
