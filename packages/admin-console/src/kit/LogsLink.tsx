// "Check Logs." in a result or toast becomes a link to Server › Activity & Logs (the old console's linkCheckLogs, as
// real markup: focusable, no CSS highlight API needed).
import type { ReactNode } from "react";
import { go } from "../app/router";

export function withLogsLink(text: string): ReactNode {
  const parts = text.split(/(Check Logs\.)/);
  if (parts.length === 1) return text;
  return parts.map((p, i) => (p === "Check Logs."
    ? <span key={i}>Check <button type="button" className="logs-link" onClick={() => go("/server/activity/logs")}>Logs</button>.</span>
    : p));
}
