// What Players › Reports (tester issues, bug reports, player requests), the Overview tiles and the nav badges read: the
// shapes, the loaders, and the pure rules (what state a report is in, how many are waiting). Ported from console.js
// loadBugs / loadRequests / loadIssues.
import { api, cli, cliAs } from "./api";
import { cliJson, cliJsonAs, firstLine } from "./players-api";
import { arrOf, checked, isBool, isNum, isStr, lit, looseObj, nul, opt, optNul, shape, type Guard } from "./reply";
import { setBadge } from "./store";

export interface BugRow {
  id: number;
  created_at: string;
  player_name?: string | null;
  account_name?: string | null;
  text: string;
  closed_at?: string | null;
  closed_by?: string | null;
  forwarded_url?: string | null;
  forward_tried_at?: string | null;
  forward_error?: string | null;
  reply?: string | null;
  issue_sync?: string | null;
  snapshot?: {
    /** `light`: SYS-platform-beta/bug-report-light-state (engine platform/bugReports.ts `lightPart`). */
    room?: { name?: string; key?: string | number; light?: { level?: number; base?: number; label?: string; canSee?: boolean } };
    build?: string;
    tick?: number;
    client?: { userAgent?: string; queued?: boolean; writtenAt?: string; automation?: BugAutomation };
    recentInput?: string[];
  } & Record<string, unknown>;
}
type BugSnapshot = NonNullable<BugRow["snapshot"]>;
export const isBugRow: Guard<BugRow> = shape({
  id: isNum, created_at: isStr, player_name: optNul(isStr), account_name: optNul(isStr), text: isStr, closed_at: optNul(isStr),
  closed_by: optNul(isStr), forwarded_url: optNul(isStr), forward_tried_at: optNul(isStr), forward_error: optNul(isStr), reply: optNul(isStr),
  issue_sync: optNul(isStr),
  snapshot: opt(looseObj<BugSnapshot>()), // a nested report snapshot the page reads field by field with optional chaining
});
/** SYS-platform-beta/bug-report-automation-state: what the reporter's page was running (engine platform/bugReports.ts `automationPart`). */
export interface BugAutomation {
  travel?: { running?: boolean; kind?: string; target?: string; lap?: number; note?: string; trip?: boolean; notice?: string } | null;
  travelBlocked?: string | null;
  runner?: { running?: boolean; path?: string; lap?: number; step?: number; note?: string } | null;
  autoCombat?: { on?: boolean; note?: string } | null;
  inCombat?: boolean;
  resting?: boolean;
  roomDark?: boolean;
  tooDark?: number;
  monstersHere?: number;
  party?: { size?: number; leading?: boolean } | null;
}
/** engine admin/adminCommands.ts `requests list` / `show` / `unsent` (rows.ts PlayerRequestRow; `issueSync` is "" when in sync). */
export interface RequestRow {
  id: number;
  createdAt: string;
  account: string;
  kind: string;
  kindLabel?: string;
  text: string;
  status: "open" | "closed";
  closedAt?: string | null;
  contact?: string | null;
  forwardedUrl?: string | null;
  issueSync?: string | null;
  reply?: string | null;
  note?: string | null;
}
export const isRequestRow: Guard<RequestRow> = shape({
  id: isNum, createdAt: isStr, account: isStr, kind: isStr, kindLabel: opt(isStr), text: isStr, status: lit("open", "closed"),
  closedAt: optNul(isStr), contact: optNul(isStr), forwardedUrl: optNul(isStr), issueSync: optNul(isStr), reply: optNul(isStr), note: optNul(isStr),
});
/** engine admin/adminCommands.ts `bugs status` (lastPass is platform/bugReports.ts BugForwardStatus; its error is null when none). */
export interface BugsStatus {
  github?: boolean;
  erasedIssues?: number;
  lastPass?: { at: string; failed?: number; error?: string | null; closedFromGitHub?: number } | null;
}
export const isBugsStatus: Guard<BugsStatus> = shape({
  github: opt(isBool), erasedIssues: opt(isNum),
  lastPass: optNul(shape({ at: isStr, failed: opt(isNum), error: optNul(isStr), closedFromGitHub: opt(isNum) })),
});
export interface Unsent { unforwarded: RequestRow[]; owed: RequestRow[] }
const isUnsent: Guard<Unsent> = shape({ unforwarded: arrOf(isRequestRow), owed: arrOf(isRequestRow) });
export interface IssuesReply {
  configured: boolean;
  ok?: boolean;
  error?: string;
  repo?: string;
  open?: number;
  more?: boolean;
  issues?: { number: number; url: string; title: string; reporter: string; createdAt: string; labels: string[] }[];
  /** Open watchdog alerts (label ops-alert), kept off the tester list (console-github-one-repo). */
  alerts?: { number: number; url: string; title: string; createdAt: string }[];
}
const isIssuesReply: Guard<IssuesReply> = shape({
  configured: isBool, ok: opt(isBool), error: opt(isStr), repo: opt(isStr), open: opt(isNum), more: opt(isBool),
  issues: opt(arrOf(shape({ number: isNum, url: isStr, title: isStr, reporter: isStr, createdAt: isStr, labels: arrOf(isStr) }))),
  alerts: opt(arrOf(shape({ number: isNum, url: isStr, title: isStr, createdAt: isStr }))),
});

/** A bug report's state cell: words, a tone, and the GitHub link when it has one. */
export interface BugStateView { text: string; tone?: "muted" | "bad"; href?: string; title?: string }
export function bugState(r: BugRow, github: boolean, when: (iso: string) => string): BugStateView {
  if (r.closed_at) return { text: `Closed ${when(r.closed_at)}${r.closed_by === "github" ? " on GitHub" : ""}`, tone: "muted" };
  if (r.forwarded_url) return { text: "On GitHub", href: r.forwarded_url };
  if (!github) return { text: "Open" };
  if (r.forward_tried_at) return { text: `Not on GitHub: sending failed ${when(r.forward_tried_at)}. The server tries again every hour.`, tone: "bad", title: r.forward_error ?? "" };
  return { text: "Not on GitHub yet", tone: "bad" };
}

/** One line of the Bug reports table: a bug report, or a player request that has not reached GitHub. */
export interface ReportRow {
  key: string;
  type: "bug" | "request";
  id: number;
  at: string;
  who: string;
  text: string;
  state: BugStateView;
}

export interface BugData {
  github: boolean;
  status: BugsStatus | null;
  bugs: BugRow[];
  unsent: Unsent;
  rows: ReportRow[];
  open: number;
  waiting: number;
  erased: number;
  /** The nav badge: with GitHub what did not reach it, without it the reports not dealt with. */
  badge: number;
}

/** Combine the lists into table rows and the counts the card and the nav badge show (old loadBugs). */
export function buildBugData(status: BugsStatus | null, bugsIn: BugRow[], unsent: Unsent, when: (iso: string) => string): BugData {
  const github = status ? !!status.github : true;
  const bugs = Array.isArray(bugsIn) ? bugsIn : [];
  const rows: ReportRow[] = [
    ...bugs.slice().reverse().map((r): ReportRow => ({
      key: `bug-${r.id}`, type: "bug", id: r.id, at: r.created_at, who: r.player_name ?? r.account_name ?? "?",
      text: firstLine(r.text), state: bugState(r, github, when),
    })),
    ...unsent.unforwarded.map((r): ReportRow => ({
      key: `req-u-${r.id}`, type: "request", id: r.id, at: r.createdAt, who: r.account, text: firstLine(r.text),
      state: { text: "Not on GitHub", tone: "bad" },
    })),
    ...unsent.owed.map((r): ReportRow => ({
      key: `req-o-${r.id}`, type: "request", id: r.id, at: r.createdAt, who: r.account, text: firstLine(r.text),
      state: { text: `GitHub issue still to be ${r.issueSync === "open" ? "reopened" : "closed"}`, tone: "bad" },
    })),
  ];
  const open = bugs.filter((r) => !r.closed_at).length;
  const erased = status?.erasedIssues ?? 0;
  const waiting = github ? bugs.filter((r) => !r.closed_at && !r.forwarded_url).length + unsent.unforwarded.length + unsent.owed.length + erased : 0;
  return { github, status, bugs, unsent, rows, open, waiting, erased, badge: github ? waiting : open };
}

/** Load everything the GitHub card shows; sets the nav badge (not when `all`: closed ones do not change it). */
export async function loadBugData(all: boolean, when: (iso: string) => string): Promise<BugData> {
  let st: BugsStatus | null = null;
  try {
    const s = await cli("bugs", "status");
    st = s && typeof s === "object" ? checked(s, isBugsStatus, "bugs status") : null;
  } catch { /* an older build has no such verb */ }
  const github = st ? !!st.github : true;
  const list = await cliAs(nul(arrOf(isBugRow)), "bugs", "list", ...(all ? [] : ["--undealt"]));
  let unsent: Unsent = { unforwarded: [], owed: [] };
  if (github) {
    try { unsent = await cliJsonAs(isUnsent, "requests", "unsent", "--json"); } catch { /* an older build has no such verb */ }
  }
  const data = buildBugData(st, list ?? [], unsent, when);
  if (!all) setBadge("bugs", data.badge);
  return data;
}

/** The open player requests (sets the nav badge). */
export async function loadRequestCount(): Promise<number | null> {
  try {
    const q = await cliJson("requests", "list", "--open", "--json");
    const n = Array.isArray(q) ? q.length : 0;
    setBadge("requests", n);
    return n;
  } catch {
    return null;
  }
}

/** The open tester issues from GitHub (sets the nav badge when GitHub is set up and answered). */
export async function loadIssuesData(): Promise<IssuesReply> {
  const r = await api(isIssuesReply, "/api/issues");
  if (!r.configured) setBadge("issues", undefined);
  else if (r.ok) setBadge("issues", r.open ?? 0);
  return r;
}
