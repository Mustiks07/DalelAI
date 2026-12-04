// Apply the saved preference before the first paint, including on offline reload.
try {
  const theme = localStorage.getItem("dalel.theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch { /* Use the system palette when storage is unavailable. */ }
// Apply the saved interface language before the first paint (Kazakh by default).
try {
  const language = localStorage.getItem("dalel.language");
  if (language === "kk" || language === "ru") document.documentElement.lang = language;
} catch { /* Kazakh for this tab when storage is unavailable. */ }
