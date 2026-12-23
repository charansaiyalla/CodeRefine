// Global styles first, so page styles (imported by each page) can override them.
import "./styles/theme.css";
import "./styles/base.css";
import "./styles/ui.css";
import "./styles/layout.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);
