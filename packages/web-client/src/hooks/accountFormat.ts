import { PASSWORD_MAX, REQUEST_CONTACT_MAX, REQUEST_TEXT_MAX } from "@lazarus/protocol/accountLimits";
import type { RequestKind } from "./useGameConnection.js";

/** The longest request text and contact handle the server takes (account-settings.md §7). */
export { REQUEST_CONTACT_MAX, REQUEST_TEXT_MAX };
/** Sign-up sets no minimum, so neither do the change and recover forms (the server takes 1-128, account-settings.md §7). */
// cap: source mmud/docs/ideas/account-settings.md section 7: sign-up sets no minimum above 1, so neither do change and recover
export const MIN_PASSWORD = 1;
export const MAX_PASSWORD = PASSWORD_MAX;

/** `short` is the name used where the long label would be too much, such as the "My requests" list. */
export const REQUEST_KINDS: { kind: RequestKind; label: string; short?: string }[] = [
  { kind: "account", label: "Account Help" },
  { kind: "password", label: "I Lost My Password and My Recovery Code", short: "Password Help" },
  { kind: "player", label: "Report a Player" },
  { kind: "other", label: "Other" },
];

export function kindLabel(kind: string): string {
  if (kind === "bug") return "Bug Report";
  const k = REQUEST_KINDS.find((x) => x.kind === kind);
  return k ? (k.short ?? k.label) : kind;
}

/** "2026-11-12 08:30 UTC" for an ISO string or epoch ms; "never" for null. */
export function fmtDate(t: string | number | null | undefined): string {
  if (t === null || t === undefined) return "never";
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return String(t);
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 22" (UTC, like the other dates here); the year is added when it is not the current year: "Dec 22, 2027". */
export function fmtMonthDay(t: number, now: number = Date.now()): string {
  const d = new Date(t);
  const base = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  return d.getUTCFullYear() === new Date(now).getUTCFullYear() ? base : `${base}, ${d.getUTCFullYear()}`;
}

/** The line under a kept device: "Kept signed in until Dec 22"; null when the device is not kept. */
export function keptLine(keptUntil: number | null | undefined, now: number = Date.now()): string | null {
  return typeof keptUntil === "number" ? `Kept signed in until ${fmtMonthDay(keptUntil, now)}` : null;
}

/** Just the date part: "2026-11-12". */
export function fmtDay(t: string | number): string {
  return fmtDate(t).slice(0, 10);
}

/** Played time from minutes: "45m", "2h 05m". */
export function fmtMinutes(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Why a form can't be sent yet, or null. Shared by the change-password and recover forms. */
export function passwordProblem(next: string, confirm: string): string | null {
  if (next.length < MIN_PASSWORD) return "Enter a new password.";
  if (next.length > MAX_PASSWORD) return "That password is too long.";
  if (next !== confirm) return "The new passwords don't match.";
  return null;
}
