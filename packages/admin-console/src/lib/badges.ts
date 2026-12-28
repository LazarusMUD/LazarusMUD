// The Players › Reports nav badge must show even when Reports was never opened (SYS-platform-beta/console-react-port):
// load the same three counts at start and every 5 minutes, as the old console did (console.js, end of file).
import { fmtTime } from "./format";
import { loadBugData, loadIssuesData, loadRequestCount } from "./players-reports";

let started = false;

export async function loadReportBadges(): Promise<void> {
  await Promise.allSettled([loadIssuesData(), loadBugData(false, fmtTime), loadRequestCount()]);
}

/** Load the badges now and every 5 minutes while the page is visible (main.tsx calls this once). */
export function startReportBadges(): void {
  if (started) return;
  started = true;
  void loadReportBadges();
  setInterval(() => { if (!document.hidden) void loadReportBadges(); }, 5 * 60_000);
}
