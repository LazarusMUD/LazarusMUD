import "./embedded/boot.js"; // first: the sandbox play page's in-memory storage and ticket, before anything reads storage
import "./page.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./screens/screens.css";
import { followLayoutSize } from "./layout/layoutSize.js";
import { applyIcon, loadIconId } from "./brand/appIcon.js";

applyIcon(loadIconId()); // the device's chosen app icon (client-brand-icons) before anything is added to a Home Screen
followLayoutSize(); // the page's layout size and shape, before the first render

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
