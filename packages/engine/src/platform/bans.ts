/**
 * SYS-platform-beta/sysop-accounts-view (audit gaps 6, 16): timed bans. A ban is either until lifted or for a whole
 * number of days (1-3650); the end is stored as an ISO time and an expired ban is lifted on the next ban read
 * (`PlayerDatabase.bans.liftExpiredBans`).
 */

// cap: input longest ban
export const BAN_DAYS_MAX = 3650;

/** A valid day count, or null for "until lifted"; throws on anything else. */
export function banDays(v: unknown): number | null {
  if (v === undefined || v === null || v === "" || v === 0) return null;
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > BAN_DAYS_MAX) throw new Error(`ban days: a whole number from 1 to ${BAN_DAYS_MAX}`);
  return n;
}

/** The ISO end of a ban of `days` starting at `now` (ms); null for until lifted. */
export function banUntil(days: number | null, now: number): string | null {
  return days === null ? null : new Date(now + days * 86_400_000).toISOString();
}

/** Pulls a `--days N` pair out of CLI words; the rest stays in order (the reason). */
export function takeDaysFlag(words: readonly string[]): { days: number | null; rest: string[] } {
  const rest = [...words];
  const i = rest.indexOf("--days");
  if (i < 0) return { days: null, rest };
  const [, value] = rest.splice(i, 2);
  return { days: banDays(value ?? "?"), rest };
}

/**
 * SYS-platform-beta/ban-and-revoke-messaging (audit gap 15): what a banned player is told at sign-in and when a ban
 * hangs them up. An account ban and an address ban read differently (an address ban can hit someone who only shares
 * the network); a timed ban says when it ends; the reason shows only when the sysop chose so for that ban (owner s307);
 * the sysop's appeal line (`BAN_APPEAL_KEY`, e.g. an address or "ask in #help") says where to ask, since a banned
 * player cannot sign in to send a request.
 */
export const BAN_APPEAL_KEY = "ban.appeal";
// cap: input ban appeal text length
export const MAX_BAN_APPEAL = 120;

/** A clean appeal line: no control characters, single blanks, trimmed; null when longer than MAX_BAN_APPEAL. */
export function cleanAppeal(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > MAX_BAN_APPEAL ? null : t;
}

/** "2026-11-12 14:00 UTC" from an ISO time. */
export function banEndWords(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export const sentence = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);

export function banText(
  kind: "account" | "address",
  ban: { reason: string; until: string | null; showReason: boolean },
  appeal: string,
): string {
  const until = ban.until ? ` until ${banEndWords(ban.until)}` : "";
  const lines = [kind === "account" ? `The sysop has banned this account${until}.` : `The sysop has blocked sign-ins from your IP address${until}.`];
  const reason = ban.reason.trim();
  if (ban.showReason && reason) lines.push(`Reason: ${sentence(reason)}`);
  if (appeal) lines.push(`To appeal: ${appeal}`);
  return lines.join(" ");
}

/**
 * Audit gap 8: why a remembered sign-in stopped working, told to the device that presents it. The key is stored with
 * the revoked token (`session_revocations`); `banned` is resolved at read time (the ban text while the ban holds).
 */
export type RevokeReason = keyof typeof REVOKE_TEXT | "banned";
export const REVOKE_TEXT = {
  sysopRevoke: "The sysop signed this account out of every device. Please sign in again.",
  sysopReset: "The sysop reset this account's password. Sign in with the temporary password they give you.",
  sysopWipe: "The sysop removed this account's character. Please sign in again.",
  signedOutElsewhere: "This device was signed out from another device. Please sign in again.",
  passwordChanged: "This account's password was changed. Sign in with the new password.",
  recoveryUsed: "This account's password was reset with a recovery code. Sign in with the new password.",
  mailReset: "This account's password was reset by email. Sign in with the new password.",
  deletionScheduled: "This account is set to be deleted. Sign in to cancel the deletion.",
} as const;
