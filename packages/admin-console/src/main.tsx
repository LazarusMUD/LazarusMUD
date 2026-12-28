// The admin console page (SYS-platform-beta/console-react-port). Served by packages/engine/src/platform/adminConsole.ts
// under a strict CSP: no inline script, no inline <style>, no innerHTML with data.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { go } from "./app/router";
import { startReportBadges } from "./lib/badges";
import { startShared } from "./lib/store";
// The pages are lazy chunks (app/pages.ts); their shared sheets load here, ahead of console.css, in the order they had
// when every page was in this chunk, so the cascade is unchanged (client-bundle-lazy-chunks).
import "./styles/players.css";
import "./styles/server.css";
import "./styles/console.css";

startShared();
startReportBadges();
// A tap on a push notification while the console is open (consolePush.ts SERVICE_WORKER posts { card }).
navigator.serviceWorker?.addEventListener("message", (e: MessageEvent<{ card?: string }>) => {
  const card = e.data?.card;
  if (card) go(card.startsWith("/") ? card : `/${card}`);
});
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
