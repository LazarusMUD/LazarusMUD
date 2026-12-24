/**
 * SYS-platform-beta/admin-console-issues-list (owner s286: read-only list + link). The admin console shows the tester
 * issues repo's open count and list (title, reporter, age, labels), each row linking to its GitHub issue; triage stays on
 * GitHub. Read-only: the token (fine-grained, Issues: read) lives in the console's env on the host, never in a page.
 */
import { log } from "@lazarus/protocol/log";

export interface IssueRow {
  number: number;
  title: string;
  url: string;
  /** The tester named in the forwarded body ("**Reported by** <name> at"), else the GitHub author. */
  reporter: string;
  createdAt: string;
  labels: string[];
}

export type IssuesResult =
  | { configured: false }
  | { configured: true; repo: string; ok: true; open: number; more: boolean; issues: IssueRow[]; alerts: IssueRow[]; fetchedAt: string }
  | { configured: true; repo: string; ok: false; error: string };

type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const PER_PAGE = 100;

/**
 * SYS-platform-beta/console-github-one-repo (owner s416): one repository holds every kind of issue. The tester list shows
 * only what testers filed by hand: forwarded bug reports (`tester-report`) and player requests (`request`) already have
 * their own lists in the game database, and watchdog alerts (`ops-alert`) show on the Overview.
 */
export const NOT_TESTER_ISSUE = ["request", "tester-report", "ops-alert"] as const;
export const ALERT_LABEL = "ops-alert";
const REPORTER = /^\*\*Reported by\*\* (.+?) at /m;

interface GhIssue {
  number: number; title: string; html_url: string; created_at: string; body?: string | null;
  user?: { login?: string } | null; labels?: Array<string | { name?: string }>; pull_request?: unknown;
}

export function toIssueRow(i: GhIssue): IssueRow {
  return {
    number: i.number,
    title: i.title,
    url: i.html_url,
    reporter: REPORTER.exec(i.body ?? "")?.[1] ?? i.user?.login ?? "?",
    createdAt: i.created_at,
    labels: (i.labels ?? []).map((l) => (typeof l === "string" ? l : l.name ?? "")).filter(Boolean),
  };
}

/** The open issues of `repo`, cached for `cacheMs` (GitHub's rate limit; the console polls). No token or repo = not configured. */
export function githubIssuesReader(opts: { repo?: string; token?: string; fetch?: FetchLike; cacheMs?: number; now?: () => number }): () => Promise<IssuesResult> {
  const { repo, token } = opts;
  if (!repo || !token) return async () => ({ configured: false });
  const doFetch: FetchLike = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const now = opts.now ?? (() => Date.now());
  const cacheMs = opts.cacheMs ?? 60_000;
  let cached: { at: number; result: IssuesResult } | null = null;
  return async () => {
    if (cached && now() - cached.at < cacheMs) return cached.result;
    let result: IssuesResult;
    try {
      const res = await doFetch(`https://api.github.com/repos/${repo}/issues?state=open&per_page=${PER_PAGE}&sort=created&direction=desc`, {
        headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
      });
      if (!res.ok) {
        log("warn", "issues_list_failed", { status: res.status });
        result = { configured: true, repo, ok: false, error: `GitHub answered HTTP ${res.status}` };
      } else {
        const raw = (await res.json()) as GhIssue[];
        // the issues API lists pull requests too
        const rows = raw.filter((i) => !i.pull_request).map(toIssueRow);
        const issues = rows.filter((r) => !NOT_TESTER_ISSUE.some((l) => r.labels.includes(l)));
        const alerts = rows.filter((r) => r.labels.includes(ALERT_LABEL));
        result = { configured: true, repo, ok: true, open: issues.length, more: raw.length >= PER_PAGE, issues, alerts, fetchedAt: new Date(now()).toISOString() };
      }
    } catch (err) {
      log("warn", "issues_list_failed", { error: String(err) });
      result = { configured: true, repo, ok: false, error: "GitHub could not be reached" };
    }
    cached = { at: now(), result };
    return result;
  };
}
