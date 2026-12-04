import type { Tone } from "../lib/labels";

// Inline icons: no icon font, no network, identical on every system.
const PATHS: Record<string, string> = {
  chat: "M3 3.5h14v10H8l-5 3v-13z",
  layers: "M2 7l8-4 8 4-8 4-8-4zm1 4l7 3.5 7-3.5m-14 4l7 3 7-3",
  time: "M10 2.5a7.5 7.5 0 100 15 7.5 7.5 0 000-15zM10 5v5l3 2",
  lab: "M7 2.5h6m-5 0v5.8l-5 7.8q-.8 1.6 1.1 1.6h11.8q1.9 0 1.1-1.6l-5-7.8V2.5M6 12h8",
  lock: "M4.5 8.5h11v9h-11zM7 8V6a3 3 0 016 0v2",
  calendar: "M3 5h14v12H3zM3 8.5h14M6 3v4m8-4v4",
  rings: "M7.2 5a5 5 0 100 10 5 5 0 000-10zm5.7 0a5 5 0 100 10 5 5 0 000-10z",
  sun: "M10 5a5 5 0 100 10 5 5 0 000-10zM10 1v1m0 16v1M1 10h1m16 0h1M3.5 3.5l1 1m11 11l1 1m-13 0l1-1m11-11l1-1",
  letters: "M2.5 16l4.7-12L12 16M4 12h6.5m3.5-2h4l-4.5 6H18",
  supported: "M4 10.5l4 4 8-9",
  conditional: "M10 3v14M10 10h6M10 10L5 15M10 10L5 5",
  missing: "M5 10h.01M10 10h.01M15 10h.01",
  conflict: "M4 7h11l-3-3M16 13H5l3 3",
  unverified: "M7.5 7.5a2.5 2.5 0 115 .5c0 1.5-2.5 2-2.5 3.5M10 15h.01",
  error: "M10 3l8 14H2L10 3zM10 8v4M10 14.5h.01",
  neutral: "M10 2.5a7.5 7.5 0 100 15 7.5 7.5 0 000-15zM10 9v5M10 6.2h.01",
  back: "M12 4l-6 6 6 6",
  open: "M8 4H4v12h12v-4M11 3h6v6M17 3l-8 8",
  print: "M5 8V3h10v5M5 14H3V8h14v6h-2M6 12h8v5H6z",
  download: "M10 3v10M6 9l4 4 4-4M4 16h12",
  search: "M8.5 14a5.5 5.5 0 110-11 5.5 5.5 0 010 11zM13 13l4 4",
  flag: "M5 17V3M5 4h9l-2 3 2 3H5",
  refresh: "M16 10a6 6 0 11-2-4.5M16 3v4h-4",
  stop: "M6 6h8v8H6z",
};

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS | Tone; size?: number }) {
  const d = PATHS[name] ?? PATHS.neutral;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "missing" ? 3 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flex: "none" }}
    >
      <path d={d} />
    </svg>
  );
}

export function Logo() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="14" fill="var(--brand)" />
      <path d="M18 16h10v6h-4v20h4v6H18zM46 16H36v6h4v20h-4v6h10z" fill="var(--paper)" />
      <rect x="27" y="28" width="10" height="8" rx="2" fill="var(--gold)" />
    </svg>
  );
}
