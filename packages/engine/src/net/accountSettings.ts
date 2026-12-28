/**
 * SYS-platform-beta/account-settings + player-requests: helpers for the picker's Account tab and "Contact the sysop"
 * (mmud/docs/ideas/account-settings.md §2-3, wire contract §7). Host/client surface, not game content (ADR-0021).
 */
import { randomBytes } from "node:crypto";
import { COMMON_PASSWORDS } from "./commonPasswords.js";

/** The self-serve delete's grace (owner 2026-11-05). */
// cap: owner 2026-11-05 7-day self-serve delete
export const DELETE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
/** s298: the longest reply a sysop can send a player. */
// cap: input request reply text length
export const REQUEST_REPLY_MAX = 2000;
import { PASSWORD_MAX } from "@lazarus/protocol/accountLimits";
export { PASSWORD_MAX, REQUEST_CONTACT_MAX, REQUEST_TEXT_MAX } from "@lazarus/protocol/accountLimits";
/**
 * s302 (audit gap 4): the shortest new password. Existing shorter passwords keep working; only a new one is checked.
 * SYS-platform-beta/password-strength-nist (owner s407): 12, up from 8 (NIST SP 800-63B; no composition rules).
 */
// cap: owner s407 NIST SP 800-63B password strength
export const PASSWORD_MIN = 12;
/** s302 (audit gap 3): a sysop's temporary password works this long, and only to sign in and choose a new one. */
// cap: abuse temporary password lifetime
export const TEMP_PASSWORD_TTL_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The one check every new password passes (sign-up, change, recovery code, reset link): null when it is fine.
 * SYS-platform-beta/password-strength-nist: length only, no character-class rules; then refuse what an attacker tries
 * first: a common or breached password, the account's own name, one character repeated, or a plain run like 123456789012.
 */
export function newPasswordProblem(min: number, password: string, account?: string): string | null {
  if (password.length === 0) return "Enter a new password.";
  if (password.length < min) return `Use at least ${min} characters for the password.`;
  if (password.length > PASSWORD_MAX) return "That password is too long.";
  const lower = password.toLowerCase();
  if (account && lower.includes(account.toLowerCase()) && account.length >= 3) return "The password can't contain your account name.";
  if (COMMON_PASSWORDS.has(lower) || isRunOrRepeat(lower)) return "That password is too easy to guess. Try a few words that mean something only to you.";
  return null;
}

/** One character repeated, or each character one step up or down from the last (abcdef..., 9876..., digits wrap). */
function isRunOrRepeat(p: string): boolean {
  if (p.length < 2) return false;
  if ([...p].every((c) => c === p[0])) return true;
  const step = p.charCodeAt(1) - p.charCodeAt(0);
  if (step !== 1 && step !== -1) return false;
  for (let i = 2; i < p.length; i++) {
    const d = p.charCodeAt(i) - p.charCodeAt(i - 1);
    const wraps = step === 1 ? p[i - 1] === "9" && p[i] === "0" : p[i - 1] === "0" && p[i] === "9"; // ...7890, ...2109
    if (d !== step && !wraps) return false;
  }
  return true;
}
export const REQUEST_KINDS = ["account", "password", "player", "other"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_KIND_LABEL: Record<RequestKind, string> = {
  account: "account help",
  password: "password help",
  player: "report a player",
  other: "other",
};
/** The server setting that holds the generic request-notice webhook (`webhook` admin verb). */
export const REQUEST_WEBHOOK_KEY = "requestWebhook";
/** wording-polish (audit gap 22): the webhook's last post, `{ok, at, detail}` as JSON; cleared when the URL changes. */
export const REQUEST_WEBHOOK_LAST_KEY = "requestWebhookLast";

// No 0/O/1/I/L: read off a screen and typed back.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** A fresh recovery code, four groups of four: `ABCD-EFGH-JKMN-PQRS` (80 bits). */
export function newRecoveryCode(bytes: Buffer = randomBytes(16)): string {
  let out = "";
  for (let i = 0; i < 16; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (i % 4 === 3 && i < 15) out += "-";
  }
  return out;
}

/** What is hashed and compared: upper case, no blanks or dashes (a phone keyboard lower-cases, people drop the dashes). */
export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, "");
}

/**
 * A rough "browser on OS" from a User-Agent, for the account's devices list and each sign-in history row (the account and
 * the sysop's console see it; SYS-platform-beta/console-signin-device). Only this label is stored, never the user agent.
 * iOS browsers name themselves FxiOS / EdgiOS / CriOS beside "Safari".
 */
export function deviceLabel(ua: string | undefined): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\/|EdgiOS\/|EdgA\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox\/|FxiOS\//.test(ua) ? "Firefox"
    : /Chrome\/|CriOS\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : /node|undici/i.test(ua) ? "Script"
    : "Browser";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS"
    : /Android/.test(ua) ? "Android"
    : /Mac OS X|Macintosh/.test(ua) ? "macOS"
    : /Windows/.test(ua) ? "Windows"
    : /CrOS/.test(ua) ? "ChromeOS"
    : /Linux/.test(ua) ? "Linux"
    : "";
  return os ? `${browser} on ${os}` : browser;
}

export function isRequestKind(k: unknown): k is RequestKind {
  return typeof k === "string" && (REQUEST_KINDS as readonly string[]).includes(k);
}

/** The forwarded issue for a request: kind, account and text. The contact handle never leaves the DB (§3). */
export function formatRequestIssue(r: { id: number; kind: RequestKind; accountName: string; text: string; createdAt: string }): { title: string; body: string } {
  const first = r.text.split("\n")[0].trim().slice(0, 80) || "(no text)";
  return {
    title: `[request #${r.id}] ${REQUEST_KIND_LABEL[r.kind]}: ${first}`,
    body: `**Account** ${r.accountName} at ${r.createdAt} · kind: ${REQUEST_KIND_LABEL[r.kind]}\n\n> ${r.text.replace(/\n/g, "\n> ")}\n\n` +
      `_Contact details, if any, are on the admin console (requests show ${r.id})._\n\n` +
      "Answer and close it on the admin console (Players › Reports): that replies to the player and closes this issue. " +
      "Closing it here does neither.\n",
  };
}

/** The generic webhook body: a Discord channel webhook takes `content` as is. */
export function webhookNotice(r: { id: number; kind: RequestKind }): string {
  return JSON.stringify({ content: `New player request #${r.id}: ${REQUEST_KIND_LABEL[r.kind]}` });
}

/** SYS-platform-beta/webhook-test-post: the console's test line, in the same shape, so a passing test proves a real post. */
export function webhookTestNotice(game: string): string {
  return JSON.stringify({ content: `Test post from the sysop console of ${game}. No player sent a request.` });
}

/** A `fetch` subset for the webhook POST (the server's and the CLI's test post share it). */
export type WebhookPoster = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number }>;

/** One webhook POST, never thrown: ok, or the reason it failed ("HTTP 404" or the network error's text). */
export async function postWebhook(fetcher: WebhookPoster, url: string, body: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetcher(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    return { ok: res.ok, detail: res.ok ? "" : `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

/** A plain date for the grace notice, e.g. "2026-11-12". */
export function graceDate(iso: string): string {
  return iso.slice(0, 10);
}

/** SQLite's `datetime('now')` ("2026-11-05 21:33:00", UTC with no zone) as ISO UTC, so a browser doesn't read it as local time. */
export function isoUtc(t: string): string {
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t) ? `${t.replace(" ", "T")}Z` : t;
}
