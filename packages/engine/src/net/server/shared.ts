/**
 * SYS-platform-beta/server-ts-split-import-cycle: the platform texts, limits and small helpers that net/server.ts and its
 * split modules (net/server/*.ts) both use. A leaf: it imports nothing from net/server.ts, so the split modules no longer
 * import back from it. net/server.ts re-exports every name, so other importers are unchanged.
 */
import { createHash } from "node:crypto";
import type { BotAttackedResponse } from "../../data/database.js";
import type { WebhookPoster } from "../accountSettings.js";
import { LAG_PING_MS } from "@lazarus/protocol/lagMeter";
import { limitKey as ipLimitKey } from "@lazarus/protocol/limitKey";
import { s16 } from "../../util/int16.js";

/**
 * Characters that show nothing but hide or reorder what stands beside them, as regex class text: the soft hyphen, the Arabic
 * letter mark, zero-width space, direction marks, embeddings and isolates, line and paragraph separators, invisible operators,
 * the byte-order mark, interlinear marks. Not the two joiners (U+200C, U+200D): emoji, Persian and Indic words need them.
 * Right-to-left letters set their own direction and need none of these.
 */
export const HIDDEN_CHARS = "\\u00AD\\u061C\\u180E\\u200B\\u200E\\u200F\\u2028-\\u202E\\u2060-\\u206F\\uFEFF\\uFFF9-\\uFFFB";
/** Those, and the invisible tag letters (a flag emoji that uses them falls back to the plain flag). */
const HIDDEN = new RegExp(`[${HIDDEN_CHARS}\\u{E0000}-\\u{E007F}]`, "gu");
/** A joiner with no letter or emoji to join: after ASCII or at the start. Looked for once the others are gone, so none of them can shield it. */
const LOOSE_JOINER = /(?<![^\x00-\x7f])[\u200C\u200D]+/gu;
const dropHidden = (text: string): string => text.replace(HIDDEN, "").replace(LOOSE_JOINER, "");

/** Typed text of several lines (a bug report, a request): tabs and line breaks stay, every other control or hidden character goes. */
export function cleanFreeText(text: string): string {
  return dropHidden(text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ""));
}

/**
 * C0 controls, DEL and the C1 range (8-bit CSI/OSC/ST included): never part of typed input. Also the Unicode private-use
 * area, which carries the engine's own palette marks (player/palette.ts): typed, they would colour other screens. And the hidden characters above (SYS-platform-beta/typed-hidden-characters).
 */
export function stripControlChars(text: string, keepTab = false): string {
  return dropHidden(text.replace(keepTab ? /[\x00-\x08\x0a-\x1f\x7f-\x9f\uE000-\uF8FF]/g : /[\x00-\x1f\x7f-\x9f\uE000-\uF8FF]/g, ""));
}

/** A link with no pong for this long has missed a lag ping and a round trip's grace: dead (ws-resume-fast-first-try). */
export const STALE_PONG_MS = LAG_PING_MS + 2_000;

/** Platform (not vanilla) sign-in replies. One text for unknown name and wrong password: no account enumeration. */
export const LOGIN_FAILED = "The account name or password is wrong. Check both, then try again.";

export const KICKED_TEXT = "The sysop disconnected you.";

/** The picker asked to create with every slot full (host text: CHARSLOTS is host policy, ADR-0024). */
export const NO_FREE_SLOT_TEXT = "Every character slot on this account is in use.";

/**
 * The suicide password as the DLL reads it: `echsec('*',8)` takes 8 characters at most, the handler compares MARGV[0]
 * with SAMEAS (case-insensitive). Stored hashed, so the word is lower-cased before hashing.
 */
export function suicideWord(line: string): string {
  return (line.slice(0, 8).trim().split(/\s+/)[0] ?? "").toLowerCase();
}

/** `stop`: the operator's timed Stop engine (SYS-platform-beta/stop-restart-warnings): the game stays down after. */
export const restartNotice = (seconds: number, stop = false, reset = false) => {
  const min = Math.ceil(seconds / 60);
  const when = seconds >= 60 ? `${min} minute${min === 1 ? "" : "s"}` : `${seconds} second${seconds === 1 ? "" : "s"}`;
  if (reset) return `*** The server will restart in ${when} to reset the world. Every character will be deleted. Your account stays. ***`;
  return `*** The server will ${stop ? "shut down" : "restart"} in ${when}. ***`;
};

export const RESTART_CANCELLED_TEXT = "*** The scheduled restart has been cancelled. ***";
/** SYS-platform-beta/reset-world: said in the restart's place when the countdown carried a reset, and when another countdown replaces it. */
export const RESET_CANCELLED_TEXT = "*** The world reset has been cancelled. Your characters stay. ***";
export const STOP_CANCELLED_TEXT = "*** The scheduled shutdown has been cancelled. ***";
/** A restart verb older than this was queued while the server was down: dropped, not run on a fresh boot (audit gap 37). */
// cap: engineering restart-verb snapshot age
export const RESTART_VERB_MAX_AGE_MS = 3 * 60_000;

/** A6 (SYS-platform-beta/auth-mail-quota-by-address): one address's mails as asked for by one requester (IPv4, or IPv6 /64). */
export const mailPairKey = (addrKey: string, ip: string): string => `${addrKey}|ip:${ipLimitKey(ip)}`;

/** A2: the account-wide lock's challenge, to a device that has not signed in to this account (`challenge: true`). */
export const ACCOUNT_CHALLENGE_TEXT = "This account has had many wrong passwords. Complete the check below, then try again.";

/** s302 (audit gap 3): a sysop's temporary password, once its time is up. */
export const TEMP_PASSWORD_EXPIRED = "That temporary password has expired. Ask the sysop for a new one.";
export const MUST_CHANGE_PASSWORD = "Choose a new password first. Open Account, then press Change Password.";
/** privacy-story: the gate's refusal; the picker shows the notice and its checkbox instead of the character list. */
export const PRIVACY_REQUIRED_TEXT = "Read the privacy notice and tick the box on the character list to play.";

/** The Account panel's email actions, which also work in the game (the signed-in socket). */
export const EMAIL_ACTIONS = new Set(["setEmail", "confirmEmail", "resendEmailCode", "cancelEmailChange", "setNotices", "removeEmail"]);
export const CODE_SIGN_IN_AGAIN = "Sign in again to confirm your email address.";
export const CODE_DEAD_TEXT = "That code has run out. Start again to get a new one.";

export const CODE_NO_ADDRESS = "Enter your email address first.";
export const MAIL_LIMITED = "Too many emails in a short time. Try again later.";
export const VERIFY_LINK_GONE = "That link no longer works. Sign in to get a code by email.";
export const NAME_TAKEN = "That account name is already taken. Choose another.";
export const INVITE_INVALID = "That invite code is not valid.";
/**
 * SYS-platform-beta/ws-resume-token-spent-race: a resume spends its token and sends the next in `session`; a link that dies in
 * between leaves the client holding the spent one. For this long, that spent token resumes once more, while the token that
 * replaced it has never been used (the client never got it). Kept in memory: a restart ends every window.
 */
// cap: engineering resume retry grace
export const RESUME_RETRY_GRACE_MS = 60_000;

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** The webhook POST (a `fetch` subset; tests inject one). */
export type WebhookFetch = WebhookPoster;

export { s16 };

/** One active bot on the console's bots page (net/server/offline.ts `botList`). */
export interface BotListRow {
  account: string;
  name: string | null;
  level: number | null;
  race: string | null;
  className: string | null;
  /** The governor's stored cap (ADR-0031 d4, platform/bots/governor.ts); null until it is first worked out. */
  cap: number | null;
  state: "playing" | "entering" | "resting" | "waiting" | "queued" | "off" | "none";
  /** ISO time a resting bot may come back. */
  restUntil: string | null;
  homeTz: string;
  attacked: BotAttackedResponse;
  createdAt: string;
}

/**
 * SYS-platform-beta/bots-session-path: a bot rests this long between sessions, so one stopped by low HP or a death doesn't
 * come straight back in. Host pacing of an addition (no vanilla rule); SYS-platform-beta/bots-schedule replaces it.
 */
// cap: internal bot rest between runs
export const BOT_REST_MS = 30 * 60_000;

/**
 * SYS-platform-beta/bots-quit-no-lap-in-reach: how long a bot without a plan stays where it is before it plans again. Each wait
 * that brings no run longer than itself doubles the next, up to `BOT_REST_MS`.
 */
// cap: engineering a plan takes the planner up to about 2 s, so a stuck bot asks for a thirtieth of that at the very most
export const BOT_PLAN_WAIT_MS = 60_000;
