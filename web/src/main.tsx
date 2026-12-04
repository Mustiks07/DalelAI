import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/workspace.css";
import "./styles/print.css";
import { App } from "./App";
import { applyTheme, theme } from "./state/theme";
import { startHealthPolling } from "./state/health";
import { applyLanguage, language } from "./i18n";

applyTheme(theme.get());
applyLanguage(language.get());
startHealthPolling();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
