/**
 * SYS-platform-beta/tester-intake: what a tester's bug report carries and where it goes.
 *
 * A report is a hypothesis to reproduce, never proof (ADR-0010). So besides the tester's words it carries what the
 * server knew at that moment: the character (whole `Player`, safely serialised), the room and who/what was in it,
 * the session's recent output and input, the tick, and the build. Every report is stored in the player DB first
 * (`bug_reports`, durable, no network needed); forwarding to an issue tracker is optional and best-effort.
 */
import type { Player } from "../types/player.js";
import type { WorldState } from "../world/state.js";
import type { BugReportMessage } from "@lazarus/protocol/messages";
import { type GameData, type RoomTemplate, roomKey } from "../types/templates.js";
import { canSee, getLightLabel, getLightLevel } from "../commands/light.js";
import { log } from "@lazarus/protocol/log";
import type { LogEvent } from "@lazarus/protocol/logEvents";
import { publicRepoMessage } from "./settingsTests.js";

// cap: input bug report text length
export const BUG_TEXT_MAX = 4000;
// cap: input client log lines in a bug report
const CLIENT_LINES_MAX = 150;

export interface BugSnapshot {
  build: string;
  tick: number;
  serverTime: string;
  account: { id: number | null; name: string | null };
  character: Record<string, unknown> | null;
  room: Record<string, unknown> | null;
  recentInput: string[];
  recentOutput: string[];
  /**
   * SYS-platform-beta/bug-report-output-filtered (owner s537): the reporter's own and system lines, safe to forward: every line of
   * another player's chat left out (session.ts `recentOwnOutput`) and other players' names shown as `[player]`. Absent on reports
   * filed before s537.
   */
  ownOutput?: string[];
  client: Record<string, unknown>;
}

/** JSON-safe copy: Maps -> objects, Sets -> arrays, cycles and functions dropped, depth-capped. */
export function toPlain(value: unknown, depth = 6, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== "object") {
    return typeof value === "function" || typeof value === "symbol" ? undefined : value;
  }
  if (seen.has(value)) return "[cycle]";
  if (depth <= 0) return "[depth]";
  seen.add(value);
  if (value instanceof Map) {
    return Object.fromEntries([...value].map(([k, v]) => [String(k), toPlain(v, depth - 1, seen)]));
  }
  if (value instanceof Set) return [...value].map((v) => toPlain(v, depth - 1, seen));
  if (Array.isArray(value)) return value.map((v) => toPlain(v, depth - 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const plain = toPlain(v, depth - 1, seen);
    if (plain !== undefined) out[k] = plain;
  }
  return out;
}

/** Character fields that never leave the server, not even hashed (reports may be forwarded to a tracker). */
const SECRET_FIELDS = ["suicidePassword"];

function redactCharacter(c: Record<string, unknown>): Record<string, unknown> {
  for (const f of SECRET_FIELDS) if (f in c) c[f] = c[f] ? "[set]" : "";
  return c;
}

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
export const stripAnsi = (s: string) => s.replace(ANSI, "");

/**
 * SYS-platform-beta/bug-report-automation-state: the page's drivers when the report was written (web-client
 * components/bugReportAutomation.ts). Only these keys, each of its type, are kept; the strings (a note, a target) go through the
 * same name scrub as the forwarded output, so "waiting for Zed" reads "waiting for [player]". Anything else is dropped.
 */
function automationPart(raw: unknown, names: string[]): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const a = raw as Record<string, unknown>;
  // cap: input bug report field length
  const text = (v: unknown, max = 120) => (typeof v === "string" ? shareableOutput([v.slice(0, max)], names)[0] : undefined);
  const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : undefined);
  const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const t = obj(a.travel);
  const r = obj(a.runner);
  const c = obj(a.autoCombat);
  const p = obj(a.party);
  return {
    travel: t
      ? { running: bool(t.running), kind: text(t.kind, 20), target: text(t.target, 80), lap: int(t.lap), note: text(t.note), trip: bool(t.trip), notice: text(t.notice) }
      : null,
    travelBlocked: text(a.travelBlocked) ?? null,
    runner: r ? { running: bool(r.running), path: text(r.path, 80), lap: int(r.lap), step: int(r.step), note: text(r.note) } : null,
    autoCombat: c ? { on: bool(c.on), note: text(c.note) } : null,
    inCombat: bool(a.inCombat),
    resting: bool(a.resting),
    roomDark: bool(a.roomDark),
    tooDark: int(a.tooDark),
    monstersHere: int(a.monstersHere),
    party: p ? { size: int(p.size), leading: bool(p.leading) } : null,
  };
}

function clientPart(client: BugReportMessage["client"], names: string[] = []): Record<string, unknown> {
  if (!client || typeof client !== "object") return {};
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
  const lines = Array.isArray(client.recentLines)
    ? client.recentLines.slice(-CLIENT_LINES_MAX).map((l) => stripAnsi(String(l)).slice(0, 400))
    : undefined;
  // A report written while the game was unreachable and sent on reconnect (SYS-platform-beta/bug-report-offline): when the
  // player wrote it, by their own clock. Anything that is not a readable time is dropped, never stored as typed.
  const written = typeof client.writtenAt === "string" ? Date.parse(client.writtenAt.slice(0, 40)) : NaN;
  const queued = client.queued === true && Number.isFinite(written);
  return {
    ...(queued ? { queued: true, writtenAt: new Date(written).toISOString() } : {}),
    skin: str(client.skin, 40),
    viewport: str(client.viewport, 20),
    userAgent: str(client.userAgent, 300),
    build: str(client.build, 60),
    recentLines: lines,
    ...(client.automation !== undefined ? { automation: automationPart(client.automation, names) } : {}),
  };
}

/**
 * SYS-platform-beta/bug-report-light-state: the light the reporter saw, as `light` (no args) works it out: the room's level with
 * every carried and spell light in it (commands/light.ts `getLightLevel`), its `light` label, and whether they could see.
 * Their own lit source is already in the character part (`activeLightSlot`, `equippedLightValue`).
 */
function lightPart(player: Player, room: RoomTemplate, world: WorldState, gameData: GameData) {
  const level = getLightLevel(player, room, world, gameData);
  return { level, base: room.lightLevel, label: getLightLabel(level), canSee: canSee(level) };
}

export function buildSnapshot(args: {
  build: string;
  tick: number;
  serverTime: string;
  accountId: number | null;
  accountName: string | null;
  player: Player | null;
  world: WorldState;
  /** SYS-platform-beta/bug-report-light-state: with it, the room part carries the light the reporter saw (`room.light`). */
  gameData?: GameData;
  recentInput: string[];
  recentOutput: string[];
  /** The session's output less other players' chat (session.ts `recentOwnOutput`). */
  recentOwnOutput?: string[];
  /** Every stored character's name (database.ts `characterNames`), hidden as well as the online ones: a player who left still shows up. */
  knownNames?: string[];
  client: BugReportMessage["client"];
}): BugSnapshot {
  const { player, world } = args;
  const others = otherNames(world, player, args.knownNames ?? []);
  let room: Record<string, unknown> | null = null;
  if (player) {
    const r = world.getRoom(player.room);
    room = {
      key: roomKey(player.room),
      name: r?.template.name,
      players: r ? [...r.players].map((id) => world.getPlayer(id)?.name ?? id) : [],
      monsters: world.monstersInRoom(player.room).map((m) => toPlain(m, 3)),
      groundItems: toPlain(r?.groundItems ?? [], 3),
      groundCurrency: toPlain(r?.groundCurrency ?? null, 2),
      doorStates: toPlain(r?.doorStates ?? null, 3),
      ...(r && args.gameData ? { light: lightPart(player, r.template, world, args.gameData) } : {}),
    };
  }
  return {
    build: args.build,
    tick: args.tick,
    serverTime: args.serverTime,
    account: { id: args.accountId, name: args.accountName },
    character: player ? redactCharacter(toPlain(player) as Record<string, unknown>) : null,
    room,
    recentInput: args.recentInput,
    recentOutput: args.recentOutput.map(stripAnsi),
    ...(args.recentOwnOutput
      ? { ownOutput: shareableOutput(args.recentOwnOutput, others) }
      : {}),
    client: clientPart(args.client, others),
  };
}

/** Every other character's given and family name (online, and stored): the words `shareableOutput` hides. */
function otherNames(world: WorldState, me: Player | null, stored: string[]): string[] {
  const mine = new Set(me ? me.name.split(/\s+/) : []); // a shared family name stays: it is the reporter's too
  const names = new Set<string>();
  for (const full of [...world.allPlayers().filter((p) => !me || p.id !== me.id).map((p) => p.name), ...stored]) {
    if (me && full === me.name) continue;
    for (const part of full.split(/\s+/)) if (part.length >= 2 && !mine.has(part)) names.add(part);
  }
  return [...names];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * SYS-platform-beta/bug-report-output-filtered: the forwardable copy of the reporter's own and system lines. ANSI is stripped and
 * every other character's name (whole word, as the game capitalises it) becomes `[player]`: a line such as a named arrival
 * (line 1) keeps what happened without saying who. Other players' chat never reaches this copy (the session leaves it out when it records).
 */
export function shareableOutput(lines: string[], names: string[]): string[] {
  const plain = lines.map(stripAnsi);
  if (names.length === 0) return plain;
  const re = new RegExp(`\\b(?:${names.map(escapeRe).join("|")})\\b`, "g");
  return plain.map((l) => l.replace(re, "[player]"));
}

/** SYS-platform-beta/bug-report-other-speech: the local snapshot keeps other players' speech (output, screen lines, room names) this long. */
// cap: storage bug-report speech kept 30 days
export const BUG_SPEECH_KEEP_DAYS = 30;

/** The snapshot with the parts that carry other players' speech and names emptied (the purge's result). */
export function scrubSnapshotSpeech(snapshot: BugSnapshot): BugSnapshot {
  const room = snapshot.room && Array.isArray(snapshot.room.players) ? { ...snapshot.room, players: [] } : snapshot.room;
  return { ...snapshot, recentOutput: [], room, client: { ...snapshot.client, recentLines: [] } };
}

export interface StoredBugReport {
  id: number;
  createdAt: string;
  accountName: string | null;
  playerName: string | null;
  text: string;
  snapshot: BugSnapshot;
}

// cap: input issue body size, under GitHub's 65536 limit
const ISSUE_BODY_MAX = 60_000;

/** The issue a report becomes: the tester's words up top, the snapshot folded below. */
export function formatIssue(r: StoredBugReport): { title: string; body: string } {
  const firstLine = r.text.split("\n")[0].trim().slice(0, 80) || "(no description)";
  const title = `[tester #${r.id}] ${firstLine}`;
  const s = r.snapshot;
  const room = s.room ? `${s.room.name ?? "?"} (${s.room.key})` : "not in game";
  const fence = (label: string, text: string) => `<details><summary>${label}</summary>\n\n\`\`\`\n${text}\n\`\`\`\n</details>\n`;
  let body =
    `**Reported by** ${r.playerName ?? r.accountName ?? "unknown"} at ${r.createdAt} · build \`${s.build}\` · tick ${s.tick}\n` +
    (s.client.queued && typeof s.client.writtenAt === "string" ? `**Written while offline at** ${s.client.writtenAt} (the player's clock)\n` : "") +
    `**Room** ${room}\n\n` +
    `> ${r.text.replace(/\n/g, "\n> ")}\n\n` +
    "_A tester report is a hypothesis to reproduce, not proof (ADR-0010). Triage to an F-### or `no-finding`._\n\n" +
    // SYS-platform-beta/bug-report-other-speech + bug-report-output-filtered (owner s537): only the reporter's own and system
    // lines leave the server. Other players' chat, the client's screen lines and other players' names stay in bug_reports.
    (s.ownOutput
      ? `_The reporter's own and system lines; other players' chat and names stay on the server (bug_reports row ${r.id})._\n\n` +
        fence("Recent output (own and system lines)", s.ownOutput.join("\n"))
      : `_The reporter's own typed lines only; the server's output, the screen text and the other players' names stay on the server (bug_reports row ${r.id})._\n\n`) +
    fence("Recent input", s.recentInput.join("\n")) +
    fence("Client", JSON.stringify({ ...s.client, recentLines: undefined }, null, 2));
  const roomOut = s.room ? { ...s.room, players: Array.isArray(s.room.players) ? `${s.room.players.length} in the room` : undefined } : s.room;
  const tail = fence("Character + room state (JSON)", JSON.stringify({ character: s.character, room: roomOut }, null, 1));
  body += tail;
  if (body.length > ISSUE_BODY_MAX) {
    body = body.slice(0, ISSUE_BODY_MAX - 200) + `\n\n…truncated; the full snapshot is bug_reports row ${r.id}.\n`;
  }
  return { title, body };
}

/** The GitHub comment that goes with a request's close/reopen (s298). */
export function issueSyncComment(state: "open" | "closed", reply: string): string {
  if (state === "open") return "Reopened on the admin console.";
  return reply ? `Answered on the admin console:\n\n${reply}` : "Closed on the admin console.";
}

/** bug-report-lifecycle: the longest reply the sysop can send the reporter. */
// cap: input bug reply text length
export const BUG_REPLY_MAX = 2000;
/** server_settings: the last forward pass (`BugForwardStatus` JSON), and when GitHub was last asked for closed issues. */
export const BUG_FORWARD_STATUS_KEY = "bug_forward_status";
export const BUG_ISSUES_CHECKED_KEY = "bug_issues_checked_at";
/**
 * s435 bug-report-live-check: GitHub's closed-issue list can lag a close by seconds, and the host clock can run ahead of
 * GitHub's (18 s seen on the beta), so a pass that stamps its own start time could skip a close forever. Each pass asks
 * from this long before the last stamp; a close seen twice is harmless (only an open report matches).
 */
// cap: engineering GitHub close-poll lookback, delay 18 s seen on beta
export const BUG_ISSUES_LOOKBACK_MS = 15 * 60_000;

/** The `since` a closed-issue poll asks GitHub for: the last stamp minus the look-back. */
export function closedIssuesSinceFrom(checkedAt: string): string {
  const t = Date.parse(checkedAt);
  return Number.isNaN(t) ? checkedAt : new Date(t - BUG_ISSUES_LOOKBACK_MS).toISOString();
}

/** What the last forward pass did, for the console card. */
export interface BugForwardStatus {
  at: string;
  configured: boolean;
  forwarded: number;
  failed: number;
  closedFromGitHub: number;
  /** The last failure, in plain words (no env names). */
  error: string | null;
}

/** The GitHub comment that goes with closing a dealt-with bug report's issue from the console. */
export function bugIssueCloseComment(reply: string): string {
  return reply ? `Dealt with on the admin console. The reporter was told:\n\n${reply}` : "Dealt with on the admin console.";
}

/** A plain-English reason for a refused GitHub call, said to a sysop (audit gap 27); names where to fix it (s339, console-settings). */
export function githubHttpReason(status: number): string {
  if (status === 401 || status === 403) return `GitHub refused the key (HTTP ${status}); replace the token on the GitHub card in the console (Server › Settings › Integrations)`;
  if (status === 404) return "GitHub could not find the repository (HTTP 404); check the repository on the GitHub card in the console (Server › Settings › Integrations)";
  return `GitHub answered HTTP ${status}`;
}

export interface BugForwarder {
  /** Resolves to the created issue's URL, or null when forwarding failed (the report stays stored either way). */
  forward(report: StoredBugReport): Promise<string | null>;
  /** Why the last call failed, in plain words (bug-report-lifecycle); null after a success or when unknown. */
  lastError?(): string | null;
  /** bug-report-lifecycle: html_urls of tester-report issues closed since `since` (ISO); null when GitHub failed. */
  closedIssuesSince?(since: string): Promise<string[] | null>;
  /** SYS-platform-beta/player-requests: a pre-formatted issue with the `request` label. Same contract: URL or null. */
  forwardRequest?(issue: { id: number; title: string; body: string }): Promise<string | null>;
  /** s298: comment (optional) then open/close the issue at `url` (an html_url ending /issues/N). True on success. */
  setIssueState?(url: string, state: "open" | "closed", comment?: string): Promise<boolean>;
  /**
   * deletion-cleanup (audit gap 19): the account that filed the issue at `url` was erased: replace its title and text
   * with ERASED_ISSUE_TITLE / ERASED_ISSUE_BODY and close it. True on success (a deleted issue, 404/410, counts).
   */
  scrubIssue?(url: string): Promise<boolean>;
}

export const ERASED_ISSUE_TITLE = "Erased account's report";
export const ERASED_ISSUE_BODY =
  "The account that filed this was erased, so its report has been removed here. Comments added later are not changed; " +
  "this issue's edit history still holds the old text (delete the issue on GitHub to remove that too).";

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** One GitHub call may take this long; the forward pass runs in the engine, so a slow GitHub never holds the console. */
// cap: engineering GitHub call timeout
const GITHUB_CALL_TIMEOUT_MS = 20_000;
/** How long a seen-private repository is trusted before the forwarder asks GitHub again. */
// cap: engineering private-repo recheck interval
const PRIVATE_RECHECK_MS = 60 * 60_000;

/**
 * GitHub Issues forwarder. Needs a fine-grained token limited to Issues: read/write on the one repo.
 * Labels: `bug`, `tester-report`.
 */
export function githubForwarder(opts: { repo: string; token: string; fetch?: FetchLike; now?: () => number }): BugForwarder {
  const rawFetch: FetchLike = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const now = opts.now ?? (() => Date.now());
  let lastError: string | null = null;
  /** bug-report-repo-must-be-private: when the repository was last seen private (re-asked after PRIVATE_RECHECK_MS). */
  let privateSeenAt: number | null = null;
  /** Every call is time-limited and remembers why it failed. A failure is a warning, never an error: the forward pass
   *  retries it and the console shows it, and an error-level line would make the watchdog file an alert, often through
   *  the same refused key (audit gap 25). */
  const doFetch: FetchLike = async (url, init) => {
    try {
      const res = await rawFetch(url, { ...init, signal: AbortSignal.timeout(GITHUB_CALL_TIMEOUT_MS) });
      lastError = res.ok ? null : githubHttpReason(res.status);
      return res;
    } catch (err) {
      lastError = `GitHub could not be reached (${String(err instanceof Error ? err.message : err).slice(0, 120)})`;
      throw err;
    }
  };
  const headers = (): Record<string, string> => ({
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${opts.token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
  });
  /** SYS-platform-beta/bug-report-repo-must-be-private (review): nothing is posted unless GitHub says the repository is private. */
  const isPrivate = async (): Promise<boolean> => {
    if (privateSeenAt !== null && now() - privateSeenAt < PRIVATE_RECHECK_MS) return true;
    try {
      const res = await doFetch(`https://api.github.com/repos/${opts.repo}`, { method: "GET", headers: headers() });
      if (!res.ok) return false;
      const info = (await res.json().catch(() => ({}))) as { private?: unknown };
      if (info.private === true) {
        privateSeenAt = now();
        return true;
      }
      privateSeenAt = null;
      lastError = publicRepoMessage("GitHub", opts.repo);
      return false;
    } catch {
      return false;
    }
  };
  const post = async (title: string, body: string, labels: string[], id: number, event: LogEvent): Promise<string | null> => {
    if (!(await isPrivate())) {
      log("warn", event, { id, error: lastError });
      return null;
    }
    try {
      const res = await doFetch(`https://api.github.com/repos/${opts.repo}/issues`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ title, body, labels }),
      });
      if (!res.ok) {
        log("warn", event, { id, status: res.status });
        return null;
      }
      const json = (await res.json()) as { html_url?: string };
      return json.html_url ?? null;
    } catch (err) {
      log("warn", event, { id, error: lastError });
      return null;
    }
  };
  return {
    lastError: () => lastError,
    async closedIssuesSince(since) {
      const urls: string[] = [];
      try {
        for (let page = 1; page <= 10; page++) {
          const q = `state=closed&labels=tester-report&since=${encodeURIComponent(since)}&per_page=100&page=${page}`;
          const res = await doFetch(`https://api.github.com/repos/${opts.repo}/issues?${q}`, { method: "GET", headers: headers() });
          if (!res.ok) {
            log("warn", "bug_issue_poll_failed", { status: res.status });
            return null;
          }
          const items = (await res.json()) as Array<{ html_url?: string; pull_request?: unknown }>;
          for (const i of items) if (i.html_url && !i.pull_request) urls.push(i.html_url);
          if (items.length < 100) break;
        }
        return urls;
      } catch {
        log("warn", "bug_issue_poll_failed", { error: lastError });
        return null;
      }
    },
    async forward(report) {
      const { title, body } = formatIssue(report);
      return post(title, body, ["bug", "tester-report"], report.id, "bug_forward_failed");
    },
    async forwardRequest(issue) {
      return post(issue.title, issue.body, ["request"], issue.id, "request_forward_failed");
    },
    async scrubIssue(url) {
      const n = /\/issues\/(\d+)\/?$/.exec(url)?.[1];
      if (!n) return true; // not an issue link: nothing on GitHub to scrub
      try {
        const res = await doFetch(`https://api.github.com/repos/${opts.repo}/issues/${n}`, {
          method: "PATCH",
          headers: headers(),
          body: JSON.stringify({ title: ERASED_ISSUE_TITLE, body: ERASED_ISSUE_BODY, state: "closed", state_reason: "not_planned" }),
        });
        if (res.status === 404 || res.status === 410) return true; // already deleted
        if (!res.ok) log("warn", "issue_scrub_failed", { issue: n, status: res.status });
        return res.ok;
      } catch {
        log("warn", "issue_scrub_failed", { issue: n, error: lastError });
        return false;
      }
    },
    async setIssueState(url, state, comment) {
      const n = /\/issues\/(\d+)\/?$/.exec(url)?.[1];
      if (!n) return false;
      const base = `https://api.github.com/repos/${opts.repo}/issues/${n}`;
      try {
        if (comment) {
          const c = await doFetch(`${base}/comments`, { method: "POST", headers: headers(), body: JSON.stringify({ body: comment }) });
          if (!c.ok) {
            log("warn", "issue_comment_failed", { issue: n, status: c.status });
            return false;
          }
        }
        const res = await doFetch(base, {
          method: "PATCH",
          headers: headers(),
          body: JSON.stringify(state === "closed" ? { state, state_reason: "completed" } : { state }),
        });
        if (!res.ok) log("warn", "issue_state_failed", { issue: n, status: res.status });
        return res.ok;
      } catch {
        log("warn", "issue_state_failed", { issue: n, error: lastError });
        return false;
      }
    },
  };
}
