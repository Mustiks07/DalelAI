import type { Tone } from "../lib/labels";

// Inline icons: no icon font, no network, identical on every system.
const PATHS: Record<string, string> = {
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
