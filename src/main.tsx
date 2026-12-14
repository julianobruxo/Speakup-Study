import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { readUiPreference } from "./services/uiPreferences";
import "./index.css";

document.documentElement.dataset.animations =
  readUiPreference("ingles-em-jogo-animations") === "false" ? "off" : "on";
import App from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

