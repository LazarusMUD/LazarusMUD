// Server › Backups and Updates: the words around backup health, the schedule, and the update / restore step lists
// (ported from the old console.js backupLines, scheduleMeans, paintBackupEncrypt, backupShown, paintUpdate).
import { plural } from "./format";
import { wallOf } from "./zone";
import { isBool, isNum, isStr, lit, nul, opt, optNul, shape, type Guard } from "./reply";

/** engine platform/backups.ts BackupHealth plus the `backup status` additions (adminCommands.ts: daily, weekly, defaults, offhostMode, key state). */
export interface BackupHealth {
  configured: boolean;
  count?: number;
  newestAt?: string | null;
  oldestAt?: string | null;
  intervalMin: number;
  keep: number;
  daily?: number;
  weekly?: number;
  stale?: boolean;
  failure?: { at: string; error: string } | null;
  offhostAt?: string | null;
  offhostStale?: boolean;
  offhostLate?: boolean;
  offhostMode?: "encrypted" | "plain" | string | null;
  /** The old key file's path while an old host still has it (backup-identity-off-engine); null once moved off. */
  keyFile?: string | null;
  /** Where the backup key is: none made yet, still on this computer, or kept by the sysop. */
  keyState?: "none" | "on-host" | "kept";
  publicKey?: string | null;
  localEncrypt?: boolean;
  defaults?: { intervalMin: number; keep: number };
}
/** `backup status`. */
export const isBackupHealth: Guard<BackupHealth> = shape({
  configured: isBool, count: opt(isNum), newestAt: optNul(isStr), oldestAt: optNul(isStr), intervalMin: isNum, keep: isNum,
  daily: opt(isNum), weekly: opt(isNum), stale: opt(isBool), failure: optNul(shape({ at: isStr, error: isStr })),
  offhostAt: optNul(isStr), offhostStale: opt(isBool), offhostLate: opt(isBool), offhostMode: optNul(isStr),
  keyFile: optNul(isStr), keyState: opt(lit("none", "on-host", "kept")), publicKey: optNul(isStr), localEncrypt: opt(isBool),
  defaults: opt(shape({ intervalMin: isNum, keep: isNum })),
});
export interface Part { text: string; bad?: boolean; /** A link after the text (the guide's how-to). */ href?: string; link?: string }

/** The guide section with the one command that sets up the off-site backup (a host script, so the guide is the place). */
export const OFFSITE_GUIDE = "/guide/#offsite-backups";

/** How long ago, as the Backups card words it ("12 min", "5 h", "3 d"). */
export function ageShort(iso: string, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} d`;
}

/** One line about the newest backup and one about the off-host copy; bad when late, failed or never copied off. */
export function backupLines(h: BackupHealth, now = Date.now()): { main: Part[]; off: Part[]; note: string } {
  if (!h.configured) return { main: [{ text: "Off. No backup folder is set. Run the installer again to set one.", bad: true }], off: [], note: "" };
  const main: Part[] = [];
  const count = h.count ?? 0;
  if (!count) main.push({ text: "No backup yet. Press Back Up Now to make one.", bad: true });
  else {
    const line = `Last backup ${ageShort(h.newestAt!, now)} ago. ${plural(count, "backup")} kept${count > 1 ? `, the oldest from ${ageShort(h.oldestAt!, now)} ago` : ""}. The game server makes one every ${plural(h.intervalMin, "minute")}.`;
    main.push(h.stale ? { text: `${line} The next backup is overdue, so check Server › Activity & Logs.`, bad: true } : { text: line });
  }
  if (h.failure) main.push({ text: ` The last backup failed ${ageShort(h.failure.at, now)} ago: ${h.failure.error}`, bad: true });
  const off: Part = h.offhostAt
    ? (h.offhostLate ? { text: `Last off-site backup ${ageShort(h.offhostAt, now)} ago, and the daily off-site backup has not run since. Check that it still runs, or run it again.`, bad: true, href: OFFSITE_GUIDE, link: "How the off-site backup runs" }
      : h.offhostStale ? { text: `Last off-site backup ${ageShort(h.offhostAt, now)} ago, older than every recent backup kept here. Run the off-site backup again.`, bad: true }
      : { text: `Last off-site backup ${ageShort(h.offhostAt, now)} ago.` })
    : { text: "No off-site backup yet, so one disk failure would lose the game and all its backups. To set it up, run one command on this computer: the link below shows how.", bad: true, href: OFFSITE_GUIDE, link: "How to set up the off-site backup" };
  // what the off-site copies are (the marker the copy job leaves), and where the key is (backup-identity-off-engine)
  const mode = h.offhostMode === "encrypted" ? "Off-site backups are encrypted." : h.offhostMode === "plain" ? "Off-site backups are not encrypted." : "";
  const keyNote = h.keyState === "none" ? " There is no backup key yet, so no encrypted copy is made. Make the key on the Backup Key card."
    : h.keyState === "on-host" ? " The backup key is still on this computer. Move it off on the Backup Key card." : "";
  return { main, off: [off], note: (mode + keyNote).trim() };
}

export interface Schedule { intervalMin: number; keep: number; daily: number; weekly: number }
export const scheduleOf = (h: BackupHealth): Schedule => ({ intervalMin: h.intervalMin, keep: h.keep, daily: h.daily ?? 0, weekly: h.weekly ?? 0 });

/** What a schedule means, one short sentence per fact (s421 cold read: one sentence of arithmetic was too dense). */
/** The schedule as one plain sentence plus the total (s427 cold read: four lines of arithmetic was too much). */
export function scheduleSentences(s: Schedule): string[] {
  const span = (min: number) => (min >= 48 * 60 ? `${Math.round(min / 1440)} days` : `${Math.round(min / 6) / 10} hours`);
  const tiers = [s.daily ? `one a day for ${plural(s.daily, "day")}` : "", s.weekly ? `one a week for ${plural(s.weekly, "week")}` : ""].filter(Boolean);
  return [`Kept: every backup from about the last ${span(s.keep * s.intervalMin)}${tiers.length ? `, then ${tiers.join(" and ")}` : ""}. At most ${plural(s.keep + s.daily + s.weekly, "backup")}.`];
}
export const scheduleMeans = (s: Schedule): string => scheduleSentences(s).join(" ");
export function scheduleLine(h: BackupHealth): string[] {
  if (!h.configured) return ["Backups are off, so there is no schedule. Set a backup folder first."];
  const d = h.defaults;
  return [...scheduleSentences(scheduleOf(h)), ...(d ? [`Pressing Reset to Default sets a backup every ${plural(d.intervalMin, "minute")} and keeps ${d.keep}. It also turns daily and weekly backups off.`] : [])];
}

export function encryptLine(h: BackupHealth): string {
  if (!h.configured) return "Backups are off. Set a backup folder first.";
  return h.localEncrypt
    ? `${h.keyState === "none" ? "Encryption is on, but there is no backup key yet, so the backups here are not encrypted yet." : "The backups here are encrypted. Without the key, no backup can be read."}${h.offhostMode === "plain" ? " The off-site backup is set to copy plain backups, so it finds nothing to copy. Set it up again without --plain." : ""}`
    : `The backups here are not encrypted.${h.offhostMode === "plain" ? " The off-site ones are not either." : h.offhostAt ? " The off-site ones are." : " Off-site backups are encrypted unless you set them up with --plain."}`;
}

/** The schedule fields' labels, the `backup schedule` words and the loaded value, in the order they are sent. */
export const SCHEDULE_FIELDS = [
  { word: "interval", label: "Backup Interval", field: "intervalMin", min: 5, max: 1440, unit: "minutes", example: "60", hint: "How often a backup is made, from 5 to 1440 minutes." },
  { word: "keep", label: "Recent Backups", field: "keep", min: 1, max: 1000, unit: "kept", example: "48", hint: "How many of the newest backups stay. Older ones are deleted." },
  { word: "daily", label: "Daily Backups", field: "daily", min: 0, max: 366, unit: "days", example: "7", hint: "The last backup of each day also stays, for this many days. 0 turns it off." },
  { word: "weekly", label: "Weekly Backups", field: "weekly", min: 0, max: 520, unit: "weeks", example: "4", hint: "The last backup of each week also stays, for this many weeks. 0 turns it off." },
] as const;

/** Save Schedule's arguments, or the refusal for the first field that is not a whole number. */
export function scheduleArgs(values: Record<string, string>): { args: string[] } | { error: string } {
  const args: string[] = [];
  for (const f of SCHEDULE_FIELDS) {
    const v = (values[f.word] ?? "").trim();
    if (!/^\d+$/.test(v)) return { error: `${f.label}: enter a whole number.` };
    args.push(f.word, v);
  }
  return { args };
}
/** True when the new schedule keeps fewer backups than the loaded one. */
export const keepsFewer = (h: BackupHealth | null, values: Record<string, string>): boolean =>
  !!h && (Number(values.keep) < h.keep || Number(values.daily) < (h.daily ?? 0) || Number(values.weekly) < (h.weekly ?? 0));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A backup's time as the list shows it and the restore asks for: `13 Nov 20:56`, in the console's time zone. */
export function backupShown(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const w = wallOf(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${w.d} ${MONTHS[w.mo - 1]} ${two(w.h)}:${two(w.mi)}`;
}

/** A finished restore's or Make Live's words once the game has been opened since: the sentence that says it is shut goes (`closedText`). */
export const openedText = (text: string, closedText: string): string => `${text.replace(` ${closedText}`, "")} The game has been opened since.`;

export const STEP_MARK: Record<string, string> = { waiting: "Waiting", running: "Running", done: "Done", failed: "Failed", skipped: "Skipped" };
/** `progress`: a running step's whole percent where the work reports one (deploy/update.mjs "Prepare the new version"). */
export interface Step { name: string; state: string; detail?: string; progress?: number }
export const isStep: Guard<Step> = shape({ name: isStr, state: isStr, detail: opt(isStr), progress: opt(isNum) });
/** " (n%)" for a running step that reports its progress (SYS-platform-beta/prepare-progress-percent), else "". */
export const stepPercent = (s: Step): string => (s.state === "running" && typeof s.progress === "number" ? ` (${s.progress}%)` : "");
