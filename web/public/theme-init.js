// Apply the saved preference before the first paint, including on offline reload.
try {
  const theme = localStorage.getItem("dalel.theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch { /* Use the system palette when storage is unavailable. */ }
