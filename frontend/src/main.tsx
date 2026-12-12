// Must stay first: it defines the Node globals Mesh expects before any import
// that touches them runs.
import "./polyfills";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./styles.css";

const container = document.getElementById("root");
if (container === null) throw new Error("index.html is missing the #root element.");

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
