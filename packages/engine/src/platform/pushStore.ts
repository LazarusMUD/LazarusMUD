/**
 * SYS-platform-beta/console-pwa-push: the sysop's phones, kept on the host beside the watchdog state (`push.json`, 0600).
 * The console writes it (devices, switches, poll cursors); the watchdog only reads it and sends its own alerts, since
 * the game server (and the console) may be down when it needs to.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeVapidKeys, sendPush, type FetchLike, type PushMessage, type PushTarget, type VapidKeys } from "./webPush.js";

/** Each switched on its own in the console's Phone card. */
export const PUSH_EVENTS = {
  requests: "New player request",
  bugs: "New bug report",
  watchdog: "Game server down, restarted, or back",
  backups: "Backup failed or late",
  mail: "Mail not sent",
  issues: "New tester issue on GitHub",
  updates: "Update ready to install",
} as const;
export type PushEvent = keyof typeof PUSH_EVENTS;

export interface PushDevice extends PushTarget {
  id: string;
  /** What the phone said it is (its browser's name), so the list can tell two phones apart. */
  label: string;
  addedAt: string;
  lastOkAt?: string;
  lastError?: string;
  /** The phone sign-in (PhoneSignIn.id) that turned alerts on, if any: removing the device signs that phone out too. */
  signInId?: string;
}

/**
 * Audit (s341 security review): one paired phone's own console sign-in. Only a keyed hash of its cookie is kept, so the file
 * never holds a working sign-in. Removing it (or the phone's own Sign out) ends that phone's access at once.
 */
export interface PhoneSignIn {
  id: string;
  label: string;
  addedAt: string;
  /** HMAC-SHA256 (hex) of the cookie value, keyed by the desk's session secret: a new secret ends every phone too. */
  hash: string;
}

/** What the console last saw (PushPoll), so it pushes only what is new. Absent = not polled yet: the first poll only notes. */
export interface PushCursor {
  requestId: number;
  bugId: number;
  backupFailureAt: string | null;
  backupStale: boolean;
  offhostStale: boolean;
  mailIds: number[];
  issue: number;
}

export interface PushFile {
  vapid: VapidKeys;
  devices: PushDevice[];
  signIns?: PhoneSignIn[];
  events: Record<PushEvent, boolean>;
  cursor?: PushCursor;
  /** SYS-platform-beta/update-command: the release last announced, so each one is pushed once. */
  updateTag?: string;
  /** The VAPID `sub` the console last used (its https phone address), so the watchdog signs the same way. */
  subject?: string;
}

/** The VAPID subject when no phone address is known yet (a push service wants a mailto: or https: contact). */
export const FALLBACK_PUSH_SUBJECT = "mailto:sysop@lazarusmud.invalid";

export const pushFilePath = (stateDir: string) => join(stateDir, "push.json");

const allOn = () => Object.fromEntries(Object.keys(PUSH_EVENTS).map((k) => [k, true])) as Record<PushEvent, boolean>;

/** The file, or undefined when no phone was ever set up (the watchdog then sends nothing). */
export function readPushFile(path: string): PushFile | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const f = JSON.parse(readFileSync(path, "utf8")) as PushFile;
    return { ...f, devices: f.devices ?? [], signIns: f.signIns ?? [], events: { ...allOn(), ...f.events } };
  } catch {
    return undefined;
  }
}

/** The file, made with fresh VAPID keys on first use. */
export function loadPushFile(path: string): PushFile {
  return readPushFile(path) ?? { vapid: makeVapidKeys(), devices: [], signIns: [], events: allOn() };
}

export function writePushFile(path: string, f: PushFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(f, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

/**
 * Send `msg` for `event` to every phone, if that event is on. Returns the phones the push service says are gone
 * (the caller that owns the file drops them) and updates each device's last result in `f` (in memory).
 */
export async function pushToAll(
  f: PushFile,
  event: PushEvent | "test",
  msg: PushMessage,
  subject: string,
  opts: { fetch?: FetchLike; now?: () => number; only?: string } = {},
): Promise<{ sent: number; failed: number; gone: string[] }> {
  if (event !== "test" && !f.events[event]) return { sent: 0, failed: 0, gone: [] };
  const now = opts.now ?? Date.now;
  const out = { sent: 0, failed: 0, gone: [] as string[] };
  for (const d of f.devices) {
    if (opts.only && d.id !== opts.only) continue;
    const r = await sendPush(d, { tag: event, ...msg }, f.vapid, subject, { fetch: opts.fetch, now });
    if (r.ok) {
      out.sent++;
      d.lastOkAt = new Date(now()).toISOString();
      delete d.lastError;
    } else {
      out.failed++;
      d.lastError = r.error;
      if (r.gone) out.gone.push(d.id);
    }
  }
  return out;
}

/** One `push poll` answer (admin/cli.ts): the newest of each thing the console watches, from the game's DB (newest first). */
export interface PushPoll {
  requests: { lastId: number; newest: { id: number; account: string; kindLabel: string }[] };
  bugs: { lastId: number; newest: { id: number; from: string; text: string }[] };
  backup: { configured: boolean; failureAt: string | null; failureError: string | null; stale: boolean; offhostStale: boolean };
  mail: { problemIds: number[]; failed: number };
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/**
 * The messages for what changed since `prev`, and the new cursor. No `prev` = the first poll: note, send nothing (a
 * restart must not replay the whole queue). `issues` is the newest open tester issue numbers, or undefined when unknown.
 */
export function pushEventsFrom(
  prev: PushCursor | undefined,
  poll: PushPoll | undefined,
  issues: { number: number; title: string; reporter: string; labels?: string[] }[] | undefined,
): { cursor: PushCursor | undefined; events: { event: PushEvent; msg: PushMessage }[] } {
  // -1 = that source has not answered yet: its first answer only notes (a restart, or an engine that was down at start)
  const base: PushCursor = prev ?? { requestId: -1, bugId: -1, backupFailureAt: null, backupStale: false, offhostStale: false, mailIds: [], issue: -1 };
  const next: PushCursor = { ...base };
  const events: { event: PushEvent; msg: PushMessage }[] = [];
  const add = (event: PushEvent, title: string, body: string, card: string) => events.push({ event, msg: { title, body, card } });
  if (poll) {
    const reqs = poll.requests.newest.filter((r) => r.id > base.requestId);
    const reqNew = reqs.length;
    if (base.requestId >= 0 && poll.requests.lastId > base.requestId && reqNew) {
      const r = reqs[0]!;
      add("requests", reqNew === 1 ? "New player request" : `${reqNew} new player requests`, `From ${r.account} (${r.kindLabel})`, "/players/reports/requests");
    }
    next.requestId = Math.max(base.requestId, poll.requests.lastId, 0);
    const bugs = poll.bugs.newest.filter((b) => b.id > base.bugId);
    const bugNew = bugs.length;
    if (base.bugId >= 0 && poll.bugs.lastId > base.bugId && bugNew) {
      const b = bugs[0]!;
      add("bugs", bugNew === 1 ? "New bug report" : `${bugNew} new bug reports`, `${b.from}: ${b.text.split("\n")[0]!.slice(0, 120)}`, "/players/reports/bugs");
    }
    next.bugId = Math.max(base.bugId, poll.bugs.lastId, 0);
    const bk = poll.backup;
    const known = base.requestId >= 0; // the backup and mail fields came with the same poll as the ids
    if (bk.configured && known) {
      if (bk.failureAt && bk.failureAt !== base.backupFailureAt) add("backups", "Backup failed", bk.failureError ?? "The last backup did not finish.", "/server/backups");
      else if (bk.stale && !base.backupStale) add("backups", "Backups are late", "No new backup in twice the time between backups.", "/server/backups");
      if (bk.offhostStale && !base.offhostStale) add("backups", "Off-host copy is late", "The backups have not been copied off this computer lately.", "/server/backups");
    }
    if (bk.configured) {
      next.backupFailureAt = bk.failureAt;
      next.backupStale = bk.stale;
      next.offhostStale = bk.offhostStale;
    }
    const fresh = poll.mail.problemIds.filter((id) => !base.mailIds.includes(id));
    if (fresh.length && known) add("mail", "Mail not sent", `${plural(fresh.length, "A mail", "mails")} could not be sent. Players › Notices › Sent & problems has the reason.`, "/players/notices/sent");
    next.mailIds = poll.mail.problemIds;
  }
  if (issues) {
    // s341 (owner's iPad, a 4th push in the watchdog test): a watchdog alert (`ops-alert`) or a forwarded bug report
    // (`tester-report`) already has its own push (the watchdog's, the bugs switch's); only issues opened on GitHub count.
    const own = (i: { labels?: string[] }) => !!i.labels?.some((l) => l === "ops-alert" || l === "tester-report");
    const newer = issues.filter((i) => i.number > base.issue && !own(i));
    if (newer.length && base.issue >= 0) {
      const i = newer.reduce((a, b) => (b.number > a.number ? b : a));
      add("issues", newer.length === 1 ? "New tester issue" : `${newer.length} new tester issues`, `#${i.number} ${i.title} (${i.reporter})`, "/players/reports/issues");
    }
    next.issue = Math.max(base.issue, 0, ...issues.map((i) => i.number));
  }
  return { cursor: poll || issues ? next : prev, events };
}
