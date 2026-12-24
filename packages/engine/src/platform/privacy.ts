/**
 * SYS-platform-beta/privacy-story (mmud/docs/ideas/platform-audit.md, owner s322/s323): the privacy notice's settings, the
 * acceptance it asks for, and the idle-account erase.
 *
 * - The notice names an operator and a contact (sysop settings, `PRIVACY_OPERATOR_KEY` / `PRIVACY_CONTACT_KEY`). Sign-up needs a
 *   tick on it; an account that has not accepted `PRIVACY_NOTICE_VERSION` is asked once on its next sign-in, and again only
 *   when the version moves (bump it whenever the notice's facts change: `web-client/src/pages/PrivacyPage.tsx`).
 *   A backup schedule that keeps backups longer than the notice ever said also moves it (`privacyNoticeVersion`).
 * - Idle erase (`PRIVACY_IDLE_YEARS_KEY`, years, 0 = off, the default) needs the email pack: only accounts with a verified
 *   address are ever erased, after warnings 30, 7 and 1 day before. Any sign-in clears the clock (`setLastSignIn`).
 *   `idleStep` is the whole decision; the server's host pass carries it out.
 */
import type { PlayerDatabase } from "../data/database.js";
import type { BackupSchedule } from "./backups.js";

/** Bump when the notice's facts change; every account is then asked again on its next sign-in. */
// 2 (s430, SYS-platform-beta/console-signin-device): the notice names the device name kept per sign-in and per remembered device.
// 3 (s519, SYS-platform-beta/load-telemetry-privacy-line, owner pick): the notice names the hourly play totals, kept for good.
// 4 (s522, SYS-platform-beta/account-stay-signed-in): the notice names the "Keep me signed in" cookies and their stored hash.
// Not bumped (s537, SYS-platform-beta/bug-report-output-filtered): the notice now says forwarded reports leave out others' chat
// and the local snapshot loses it after 30 days. Less is kept and shared, so, as with a shorter backup schedule, nobody is asked again.
// 5 (s537, SYS-platform-beta/privacy-notice-stores): the notice names both logs that hold IPs (game and connection server), the
// events that write one, and the logs that hold none.
// Not bumped (s711, SYS-platform-beta/log-ip-retention-window, owner pick A + "no re-agree"): the notice now says only the
// game server's log file keeps whole addresses, for 14 days at most, and every other log only their end. Less is kept.
// 6 (s658, SYS-platform-beta/test-telemetry-runner-stops, owner decision): the hourly-totals bullet became a category statement
// ("anonymous play statistics"), so a new count never needs a new version.
// POLICY (owner s658): from 6 on, a new count-only statistic (no name, address, account or typed text; counts by the hour) is
// covered by that category and NEVER bumps this version. Bump only when the notice starts to hold a new kind of data that can
// identify a person. Not bumped (s829, client-privacy-discord-relay-line, owner: "Just add it but don't bump the version"): the
// notice now says that if the sysop turns on the Discord gossip relay, your gossip lines and first name go to its Discord channel.
// The backup-retention re-ask (`privacyNoticeVersion` below) is the one other trigger and is unchanged.
export const PRIVACY_NOTICE_VERSION = 6;

/** The longest backup age (hours) the notice has stated, and how many times that grew (privacy-retention-reask). */
export const PRIVACY_RETENTION_MARK_KEY = "privacy.retentionMaxHours";
export const PRIVACY_RETENTION_BUMPS_KEY = "privacy.retentionBumps";

/** About how old the oldest backup the schedule keeps can be, in hours (0 = no backups). Matches the notice's wording. */
export function backupMaxAgeHours(s: BackupSchedule | null): number {
  if (!s) return 0;
  return Math.max((s.keep * s.intervalMin) / 60, s.daily * 24, s.weekly * 7 * 24);
}

/**
 * SYS-platform-beta/privacy-retention-reask (owner s361): the notice version an account must have accepted. It is the code's
 * `PRIVACY_NOTICE_VERSION` plus one for each time the backup schedule in force (console or engine.env) came to keep backups
 * longer than the notice ever said before. A shorter schedule just changes the text: nobody is asked again, and the mark stays
 * at the longest age stated, so going back up to it asks nobody either. The first read with backups on records the mark
 * without a bump (so turning backups on for the first time asks nobody); with backups off nothing is read or stored.
 */
export function privacyNoticeVersion(db: PlayerDatabase, schedule: BackupSchedule | null): number {
  const settings = db.settings.serverSettings();
  let bumps = Number(settings[PRIVACY_RETENTION_BUMPS_KEY] ?? 0) || 0;
  if (!schedule) return PRIVACY_NOTICE_VERSION + bumps; // no automatic backups: nothing to state, nothing stored
  const hours = backupMaxAgeHours(schedule);
  const rawMark = settings[PRIVACY_RETENTION_MARK_KEY];
  if (rawMark === undefined || !Number.isFinite(Number(rawMark))) {
    db.settings.setServerSetting(PRIVACY_RETENTION_MARK_KEY, String(hours));
  } else if (hours > Number(rawMark)) {
    bumps++;
    db.settings.setServerSetting(PRIVACY_RETENTION_BUMPS_KEY, String(bumps));
    db.settings.setServerSetting(PRIVACY_RETENTION_MARK_KEY, String(hours));
  }
  return PRIVACY_NOTICE_VERSION + bumps;
}

export const PRIVACY_OPERATOR_KEY = "privacy.operator";
export const PRIVACY_CONTACT_KEY = "privacy.contact";
export const PRIVACY_IDLE_YEARS_KEY = "privacy.idleYears";
// cap: input privacy text length
export const MAX_PRIVACY_TEXT = 120;
// cap: input idle-years setting bound
export const MAX_IDLE_YEARS = 20;
/**
 * SYS-platform-beta/privacy-wording-wider-circle (owner s568): an optional note for a test server, shown first on the notice
 * (e.g. "This is a test server. Everything on it is wiped at the public launch."). Not a version bump: it only
 * ever promises less kept, as with a shorter backup schedule.
 */
export const PRIVACY_TEST_NOTE_KEY = "privacy.testNote";
// cap: input privacy note length
export const MAX_PRIVACY_NOTE = 500;

/** One line, control bytes out, at most `MAX_PRIVACY_TEXT` characters (null = too long). */
export function cleanPrivacyText(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > MAX_PRIVACY_TEXT ? null : t;
}

/** The test-server note: one paragraph, control bytes out, at most `MAX_PRIVACY_NOTE` characters (null = too long). */
export function cleanPrivacyNote(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > MAX_PRIVACY_NOTE ? null : t;
}

export interface PrivacySettings {
  operator: string;
  contact: string;
  /** 0 = idle accounts are never erased. */
  idleYears: number;
  /** The sysop's test-server note; empty = none. */
  testNote: string;
}

export function privacySettings(db: PlayerDatabase): PrivacySettings {
  const s = db.settings.serverSettings();
  const years = Number.parseInt(s[PRIVACY_IDLE_YEARS_KEY] ?? "0", 10);
  return {
    operator: s[PRIVACY_OPERATOR_KEY] ?? "",
    contact: s[PRIVACY_CONTACT_KEY] ?? "",
    idleYears: Number.isInteger(years) && years > 0 && years <= MAX_IDLE_YEARS ? years : 0,
    testNote: s[PRIVACY_TEST_NOTE_KEY] ?? "",
  };
}

/** The refusal for an idle-years value, or null when it may be stored. Turning it on needs the email pack (owner s323). */
export function idleYearsRefusal(years: number, emailPackOn: boolean): string | null {
  if (!Number.isInteger(years) || years < 0 || years > MAX_IDLE_YEARS) return `Years must be a whole number from 0 to ${MAX_IDLE_YEARS}. 0 turns deletion off.`;
  if (years > 0 && !emailPackOn) return "Turn Email on first. The server only deletes accounts it can warn by mail.";
  return null;
}

// cap: engineering time unit
const DAY_MS = 86_400_000;
/** The warnings, in days before the erase; stage n (1-based) is `IDLE_WARN_DAYS[n - 1]`. */
export const IDLE_WARN_DAYS = [30, 7, 1] as const;

/** `iso` plus whole calendar years (UTC). */
export function addYears(iso: string, years: number): Date {
  // `created_at` is SQLite's `datetime('now')` ("2026-11-07 20:54:52", UTC); sign-in times are ISO
  const d = new Date(iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d;
}

export interface IdleAccount {
  /** Last sign-in, else when the account was made (ISO). */
  lastActive: string;
  /** The erase time the first warning promised (ISO), or null before any warning. */
  idleEraseAt: string | null;
  /** Warnings sent so far, 0-3. */
  warned: number;
}

export type IdleStep =
  | { kind: "none" }
  | { kind: "warn"; stage: 1 | 2 | 3; eraseAt: string }
  | { kind: "erase" };

/**
 * What the idle pass does to one warnable account now. The erase is never earlier than `years` after the last sign-in and never
 * sooner than 30 days after the first warning (an account already past due when the sysop turns this on gets the full 30 days).
 * A warning the pass missed (server down) is sent late rather than skipped: the erase waits a day after the last warning.
 */
export function idleStep(a: IdleAccount, years: number, now: Date): IdleStep {
  const t = now.getTime();
  if (a.idleEraseAt === null) {
    const due = addYears(a.lastActive, years).getTime();
    if (t < due - IDLE_WARN_DAYS[0] * DAY_MS) return { kind: "none" };
    return { kind: "warn", stage: 1, eraseAt: new Date(Math.max(due, t + IDLE_WARN_DAYS[0] * DAY_MS)).toISOString() };
  }
  const at = new Date(a.idleEraseAt).getTime();
  if (t >= at) {
    if (a.warned >= 3) return { kind: "erase" };
    return { kind: "warn", stage: 3, eraseAt: new Date(t + IDLE_WARN_DAYS[2] * DAY_MS).toISOString() };
  }
  const left = at - t;
  const stage: 1 | 2 | 3 = left <= IDLE_WARN_DAYS[2] * DAY_MS ? 3 : left <= IDLE_WARN_DAYS[1] * DAY_MS ? 2 : 1;
  if (a.warned >= stage) return { kind: "none" };
  return { kind: "warn", stage, eraseAt: a.idleEraseAt };
}

/** "2026-12-07" from an ISO time: the day the mail and the console name. */
export const idleDay = (iso: string): string => iso.slice(0, 10);

/** The console's Privacy card / CLI `privacy`. */
export interface PrivacyStatus extends PrivacySettings {
  version: number;
  emailPack: boolean;
  /** The setting is stored but cannot run (the pack is off). */
  idleBlocked: boolean;
  accounts: number;
  accepted: number;
  warned: { account: string; eraseOn: string; warnings: number }[];
  /** Accounts idle past `idleYears` that the pass skips: no verified address (0 while the setting is off). */
  unwarnable: number;
}

export function privacyStatus(db: PlayerDatabase, emailPackOn: boolean, now: Date, schedule: BackupSchedule | null = null): PrivacyStatus {
  const p = privacySettings(db);
  const version = privacyNoticeVersion(db, schedule);
  const counts = db.privacyCounts(version);
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - p.idleYears);
  const report = p.idleYears > 0 ? db.idleReport(cutoff.toISOString()) : { warned: [], unwarnable: 0 };
  return {
    ...p, version, emailPack: emailPackOn, idleBlocked: p.idleYears > 0 && !emailPackOn,
    accounts: counts.accounts, accepted: counts.accepted,
    warned: report.warned.map((w) => ({ account: w.account_name, eraseOn: idleDay(w.idle_erase_at), warnings: w.idle_warned })),
    unwarnable: report.unwarnable,
  };
}
