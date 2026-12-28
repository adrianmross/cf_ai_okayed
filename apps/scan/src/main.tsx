import "./styles.css";
import { followSystemTheme } from "@okayed/design/lib/theme";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { stayFresh } from "./fresh";

followSystemTheme();
stayFresh();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
