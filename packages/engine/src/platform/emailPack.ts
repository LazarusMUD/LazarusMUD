/**
 * SYS-platform-beta/email-pack (mmud/docs/ideas/email-pack.md §5): the pure helpers shared by the server and the admin CLI.
 * Addresses, hashed single-use link tokens, the unsubscribe token, the mail bodies, the status JSON and the notice sender.
 * Host/account surface (ADR-0021). Mail text never carries a password, a recovery code, a character name or game content.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { PlayerDatabase } from "../data/database.js";
import type { Mailer, MailMessage } from "./mailer.js";

export const EMAIL_PACK_KEY = "emailPack";
export const EMAIL_CONTACT_KEY = "emailContact";
export const EMAIL_SYSOP_KEY = "emailSysop";
export const EMAIL_UNSUB_SECRET_KEY = "emailUnsubSecret";
/** SYS-platform-beta/one-account-per-email (owner s390): "on" = a confirmed address may be on one account only. */
export const EMAIL_ONE_PER_KEY = "emailOnePerAddress";
/** Verify and reset links last an hour. */
// cap: abuse email link lifetime
export const EMAIL_LINK_TTL_MS = 60 * 60 * 1000;
// cap: input email address length, RFC 5321 path limit
export const EMAIL_MAX = 254;
export const NOTICE_BATCH = 20;
// cap: engineering pause between notice emails
export const NOTICE_PAUSE_MS = 2000;
/** The longest notice body (the console form's limit too). */
// cap: input notice body length
export const NOTICE_BODY_MAX = 20_000;

export const LINK_DEAD_TEXT = "That link no longer works. It may have expired or been used already. Ask for a new one.";
export const FORGOT_TEXT = "If that address is confirmed on an account, a reset link is on its way.";

/** Trimmed, lower-cased, <= 254 chars, one `@`, a dot in the domain, no spaces or control characters; null when invalid. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  if (e.length === 0 || e.length > EMAIL_MAX) return null;
  if (/[\s\x00-\x1f\x7f-\x9f<>,;"'\\()[\]]/.test(e)) return null;
  const parts = e.split("@");
  if (parts.length !== 2) return null;
  const [local, domain] = parts;
  if (!local || local.length > 64 || !domain) return null;
  if (!/^[^.][^@]*\.[^.@]+$/.test(domain) || domain.includes("..") || domain.startsWith("-")) return null;
  return e;
}

/** `a…@d…com`: the first character of the local part and of the domain, then its last label. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "…";
  const domain = email.slice(at + 1);
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  return `${email[0]}…@${domain[0] ?? ""}…${tld}`;
}

export const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");

/** A link token: 32 random bytes, base64url. Only `hash` is stored. */
export function newLinkToken(bytes: Buffer = randomBytes(32)): { token: string; hash: string } {
  const token = bytes.toString("base64url");
  return { token, hash: sha256Hex(token) };
}

/** The unsubscribe-token secret, made on first use. It lives in server_settings and is never listed by any verb. */
export function unsubSecret(db: PlayerDatabase): string {
  let secret = db.settings.serverSettings()[EMAIL_UNSUB_SECRET_KEY];
  if (!secret) {
    secret = randomBytes(32).toString("base64url");
    db.settings.setServerSetting(EMAIL_UNSUB_SECRET_KEY, secret);
  }
  return secret;
}

const unsubMac = (secret: string, accountId: number, email: string): string =>
  createHmac("sha256", secret).update(`${accountId}:${email}`).digest("base64url");

/** `<accountId>.<hmac>`: needs no row, and dies when the address changes. */
export function unsubscribeToken(secret: string, accountId: number, email: string): string {
  return `${accountId}.${unsubMac(secret, accountId, email)}`;
}

/** The account id the token names, when its mac matches that account's CURRENT address; else null. */
export function checkUnsubscribeToken(db: PlayerDatabase, token: string): number | null {
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const account = db.findAccountById(Number(m[1]));
  if (!account?.email) return null;
  const want = Buffer.from(unsubMac(unsubSecret(db), account.id, account.email));
  const got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got) ? account.id : null;
}

export const linkFor = (base: string, kind: "reset" | "unsubscribe", token: string): string => `${base}/#${kind}=${token}`;

/**
 * SYS-platform-beta/email-pack-notice-job: the one-click unsubscribe address (RFC 8058) a mail program POSTs to. A GET (a
 * person, or a link scanner) only redirects to the client's `#unsubscribe=` page; nothing changes until the POST.
 */
export const ONE_CLICK_PATH = "/unsubscribe";
export const oneClickFor = (base: string, token: string): string => `${base}${ONE_CLICK_PATH}?t=${encodeURIComponent(token)}`;

/** s299: every mail names the game (the mailer's name: MAIL_FROM's display name, else the link host). */
const GAME = "the game";
const para = (text: string): string => `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>`;

/**
 * SYS-platform-beta/email-code-signup (owner s408): the 6-digit code that confirms an address at sign-up, at a sign-in that
 * still needs one, and on an address change. The subject carries the code so a phone's preview shows it.
 */
export function codeMail(to: string, code: string, purpose: EmailCodePurpose, game = GAME): MailMessage {
  const lead = purpose === "change"
    ? `Someone asked to use this address for an account on ${game}. We hope that was you.`
    : `Someone is signing up or signing in on ${game} with this address. We hope that was you.`;
  const tail = "The code works for 15 minutes. If this was not you, ignore this mail and nothing changes.";
  return {
    to, subject: `${code} is your ${game} code`,
    text: `${lead}\n\nYour code: ${code}\n\n${tail}\n`,
    html: `${para(lead)}<p>Your code: <strong style="font-size:1.4em;letter-spacing:0.1em">${code}</strong></p>${para(tail)}`,
  };
}

export type EmailCodePurpose = "signup" | "signin" | "change";
/** A code lives 15 minutes; its ticket an hour (Send a new code works within it). 5 wrong tries kill the code. */
// cap: abuse email code lifetime
export const EMAIL_CODE_TTL_MS = 15 * 60_000;
// cap: abuse email ticket lifetime
export const EMAIL_TICKET_TTL_MS = 60 * 60_000;
// cap: abuse email code attempts
export const EMAIL_CODE_TRIES = 5;

/** A fresh code: 6 digits, uniform (`randomInt`), with its per-row salt and the stored hash. */
export function newEmailCode(): { code: string; salt: string; hash: string } {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  return { code, salt, hash: emailCodeHash(salt, code) };
}

export const emailCodeHash = (salt: string, code: string): string => sha256Hex(`${salt}:${code}`);

/** Constant-time check of a typed code; spaces and dashes are ignored, anything else that isn't 6 digits fails. */
export function emailCodeMatches(salt: string, hash: string, typed: unknown): boolean {
  const code = String(typed ?? "").replace(/[\s-]/g, "");
  const want = Buffer.from(hash, "hex");
  const got = Buffer.from(emailCodeHash(salt, /^\d{6}$/.test(code) ? code : "x"), "hex");
  return want.length === got.length && timingSafeEqual(want, got) && /^\d{6}$/.test(code);
}

/** One mail for an address; a link per account on it, each named by its account (never a character name). */
export function resetMail(to: string, links: { account: string; link: string }[], game = GAME): MailMessage {
  const textLinks = links.map((l) => `Account ${l.account}:\n${l.link}`).join("\n\n");
  const htmlLinks = links.map((l) => `<p>Account ${escapeHtml(l.account)}: <a href="${escapeHtml(l.link)}">Choose a new password</a></p>`).join("");
  const lead = `Someone asked to reset the password of ${links.length > 1 ? "the accounts" : "the account"} on ${game} that ${links.length > 1 ? "use" : "uses"} this address.`;
  return {
    to, subject: `Reset your ${game} password`,
    text: `${lead}\n\nChoose a new password here:\n${textLinks}\n\nEach link works once, for 1 hour.\n\nIf this was not you, ignore this mail. Your password has not changed.\n`,
    html: `${para(lead)}${htmlLinks}<p>Each link works once, for 1 hour. If this was not you, ignore this mail. Your password has not changed.</p>`,
  };
}

/** s299: after a reset by mail, so a stolen mailbox does not go unnoticed. */
export function passwordChangedMail(to: string, account: string, game = GAME): MailMessage {
  const lead = `The password of your account ${account} on ${game} was just changed with a reset link sent to this address.`;
  const before = "If that was you, there is nothing to do. If it was not, someone can read your mail. Secure your mailbox first. Then use ";
  const after = " with your recovery code on the sign-in page to choose a new password. Then tell the sysop.";
  return {
    to, subject: `Your ${game} password was changed`,
    text: `${lead}\n\n${before}Forgot password?${after}\n`,
    html: `${para(lead)}<p>${escapeHtml(before)}<b><i>Forgot password?</i></b>${escapeHtml(after)}</p>`,
  };
}

/** s302 (audit gap 10): a recovery code was used, so a stolen code does not go unnoticed. */
export function recoveryUsedMail(to: string, account: string, game = GAME): MailMessage {
  const lead = `The password of your account ${account} on ${game} was just changed with its recovery code.`;
  const before = "If that was you, there is nothing to do. If it was not, someone has your recovery code. Use ";
  const after = " on the sign-in page to choose a new password. Then tell the sysop.";
  return {
    to, subject: `Your ${game} password was changed`,
    text: `${lead}\n\n${before}Email me a reset link${after}\n`,
    html: `${para(lead)}<p>${escapeHtml(before)}<b><i>Email me a reset link</i></b>${escapeHtml(after)}</p>`,
  };
}

/** s302 (audit gap 17): the account's deletion was scheduled, cancelled (by the player or the sysop) or carried out. */
export function deletionMail(
  to: string, account: string,
  what: { kind: "scheduled"; on: string } | { kind: "cancelled"; bySysop: boolean } | { kind: "erased"; bySysop?: boolean; idle?: boolean }
    | { kind: "idle"; on: string; years: number },
  game = GAME,
): MailMessage {
  let subject: string;
  let lead: string;
  let tail: string;
  if (what.kind === "scheduled") {
    subject = `Your ${game} account is scheduled for deletion`;
    lead = `Your account ${account} on ${game} and all its characters will be deleted on ${what.on}.`;
    tail = "If that was you, there is nothing to do. To keep the account, sign in before then and press Cancel Deletion. " +
      "If it was not you, someone has your password. Sign in, press Cancel Deletion, change your password, and tell the sysop.";
  } else if (what.kind === "idle") {
    // SYS-platform-beta/privacy-story: the 30/7/1-day warnings before an idle account is erased (service mail, never opt-in).
    subject = `Your ${game} account will be deleted on ${what.on}`;
    lead = `Nobody has signed in to your account ${account} on ${game} for ${what.years === 1 ? "a year" : `${what.years} years`}. ` +
      `Accounts left unused that long are deleted, so this account and all its characters will be deleted on ${what.on}.`;
    tail = "To keep the account, sign in before then. Any sign-in keeps it and cancels the deletion. " +
      "If you no longer want it, there is nothing to do.";
  } else if (what.kind === "cancelled") {
    subject = `Your ${game} account will not be deleted`;
    lead = `The deletion of your account ${account} on ${game} was cancelled${what.bySysop ? " by the sysop" : ""}. Nothing is deleted.`;
    tail = "If that was you, there is nothing to do. If it was not, sign in and check your account.";
  } else {
    subject = `Your ${game} account was deleted`;
    lead = what.idle
      ? `Your account ${account} on ${game} and all its characters were deleted, because nobody signed in to it after our warnings.`
      : `Your account ${account} on ${game} and all its characters were deleted${what.bySysop ? " by the sysop" : ""}.`;
    tail = what.idle
      ? "This mail is the last one you will get about the account."
      : what.bySysop
      ? "This mail is the last one you will get about the account. If you want to know why, ask the sysop."
      : "This mail is the last one you will get about the account. If you did not ask for this, tell the sysop.";
  }
  return { to, subject, text: `${lead}\n\n${tail}\n`, html: `${para(lead)}${para(tail)}` };
}

/** s299: to the OLD confirmed address when the player changes or removes it. */
export function addressChangedMail(to: string, account: string, removed: boolean, game = GAME): MailMessage {
  const lead = removed
    ? `This address was removed from your account ${account} on ${game}.`
    : `Your account ${account} on ${game} now uses a different email address. Mail for the account no longer comes here.`;
  const tail = "If that was you, there is nothing to do. If it was not, sign in and change your password, and tell the sysop.";
  return { to, subject: `Your ${game} email address was ${removed ? "removed" : "changed"}`, text: `${lead}\n\n${tail}\n`, html: `${para(lead)}${para(tail)}` };
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The notice: the sysop's plain text, HTML as that text escaped into paragraphs, the unsubscribe link on both. */
export function noticeMail(to: string, subject: string, body: string, unsubLink: string, game = GAME, oneClick?: string): MailMessage {
  const paras = body.trim().split(/\n{2,}/).map((p) => para(p)).join("");
  const why = `You get this because you asked ${game} for notices by email.`;
  const back = "You can turn them back on any time with the Account button on the game's character list.";
  return {
    to, subject,
    text: `${body.trim()}\n\n--\n${why}\nTo stop these mails, open this link: ${unsubLink}\n${back}\n`,
    html: `${paras}<hr>${para(why)}<p><a href="${escapeHtml(unsubLink)}">Stop these mails</a>. ${escapeHtml(back)}</p>`,
    // With a one-click address, mail programs show their own Unsubscribe button and POST to it (RFC 8058).
    headers: oneClick
      ? { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
      : { "List-Unsubscribe": `<${unsubLink}>` },
  };
}

/** To the sysop: the request, and where to answer it. */
export function contactMail(to: string, r: { id: number; kind: string; accountName: string; text: string }, game = GAME): MailMessage {
  const where = "Answer it in the admin console: Players › Reports. Replying to this mail does not reach the player.";
  return {
    to, subject: `${game}: player request #${r.id} (${r.kind})`,
    text: `Request #${r.id}\nKind: ${r.kind}\nAccount: ${r.accountName}\n\n${r.text}\n\n--\n${where}\n`,
    html: `<p>Request #${r.id}<br>Kind: ${escapeHtml(r.kind)}<br>Account: ${escapeHtml(r.accountName)}</p>${para(r.text)}<hr>${para(where)}`,
  };
}

/** s298: transactional (the player filed the request), so not gated on the notices opt-in and no unsubscribe line. */
export function requestReplyMail(to: string, r: { id: number; reply: string; asked?: string }, game = GAME): MailMessage {
  const asked = r.asked ? (r.asked.length > 300 ? `${r.asked.slice(0, 300)}…` : r.asked) : "";
  const head = r.reply ? `The sysop of ${game} answered your request #${r.id}:` : `Your request #${r.id} on ${game} was closed without a reply.`;
  const youWrote = asked ? `You wrote:\n${asked}` : "";
  const more = "You can read it again with the Contact the sysop button on the game's character list.";
  return {
    to, subject: `${game}: your request #${r.id} was ${r.reply ? "answered" : "closed"}`,
    text: [head, r.reply, youWrote, more].filter(Boolean).join("\n\n") + "\n",
    html: [para(head), r.reply ? para(r.reply) : "", youWrote ? para(youWrote) : "", para(more)].join(""),
  };
}

/** wording-polish (audit gap 21): the sysop reopened a closed request; any earlier answer no longer stands. */
export function requestReopenedMail(to: string, r: { id: number; asked?: string }, game = GAME): MailMessage {
  const asked = r.asked ? (r.asked.length > 300 ? `${r.asked.slice(0, 300)}…` : r.asked) : "";
  const head = `The sysop of ${game} reopened your request #${r.id}. It is open again, and you will hear back when it is closed.`;
  const youWrote = asked ? `You wrote:\n${asked}` : "";
  const more = "You can see it with the Contact the sysop button on the game's character list.";
  return {
    to, subject: `${game}: your request #${r.id} was reopened`,
    text: [head, youWrote, more].filter(Boolean).join("\n\n") + "\n",
    html: [para(head), youWrote ? para(youWrote) : "", para(more)].join(""),
  };
}

/** bug-report-lifecycle (owner s309): a bug report was closed, by the sysop (maybe with a reply) or on GitHub. */
export function bugReplyMail(to: string, r: { id: number; reply: string; asked?: string }, game = GAME): MailMessage {
  const asked = r.asked ? (r.asked.length > 300 ? `${r.asked.slice(0, 300)}…` : r.asked) : "";
  const head = r.reply ? `The sysop of ${game} answered your bug report #${r.id}:` : `The sysop of ${game} closed your bug report #${r.id}.`;
  const youWrote = asked ? `You wrote:\n${asked}` : "";
  const more = "You can read it again with the Contact the sysop button on the game's character list. Thank you for reporting it.";
  return {
    to, subject: `${game}: your bug report #${r.id} was ${r.reply ? "answered" : "closed"}`,
    text: [head, r.reply, youWrote, more].filter(Boolean).join("\n\n") + "\n",
    html: [para(head), r.reply ? para(r.reply) : "", youWrote ? para(youWrote) : "", para(more)].join(""),
  };
}

export interface MailStatus {
  smtpConfigured: boolean;
  from: string | null;
  linkBase: string | null;
  host: string | null;
  /** s299: what players get now (switch on AND mail set up), not the raw switch. */
  pack: boolean;
  /** The stored switch: on while mail is not set up = "on, but not working". */
  packSetting: boolean;
  /** email-mode-choice: what players get now, and the stored choice. */
  mode: EmailMode;
  modeSetting: EmailMode;
  /** Mail settings still missing (keys; the console names them as its Settings tab does); empty when mail works. */
  missing: string[];
  /** The name mails use for the game. */
  name: string;
  /** Request mails go out: the switch is on AND a sysop address is set AND mail is set up. */
  contact: boolean;
  sysop: string | null;
  counts: { withAddress: number; verified: number; optedIn: number };
  /** one-account-per-email: the stored switch, and whether it applies now (switch on AND the pack on). */
  onePerAddressSetting: boolean;
  onePerAddress: boolean;
  /** Confirmed addresses on more than one account (kept when the switch goes on), masked, with their account names. */
  shared: { email: string; accounts: string[] }[];
}

/**
 * SYS-platform-beta/email-mode-choice (owner s326): off, optional (players may give an address), or required (sign-up needs
 * one and a player can change it but not remove it). The stored value "on" predates the choice and reads as optional.
 */
export type EmailMode = "off" | "optional" | "required";
export const EMAIL_MODES: readonly EmailMode[] = ["off", "optional", "required"];

/** The stored choice, whether or not mail is set up. */
export function emailModeSetting(db: PlayerDatabase): EmailMode {
  const raw = db.settings.serverSettings()[EMAIL_PACK_KEY];
  return raw === "required" ? "required" : raw === "optional" || raw === "on" ? "optional" : "off";
}

/** What players get now: the stored choice while mail is set up, else off. */
export const emailMode = (db: PlayerDatabase, mailer: Mailer | null | undefined): EmailMode =>
  mailer?.configured ? emailModeSetting(db) : "off";

/** The pack is live only while its choice is not off AND mail is configured. */
export const packOn = (db: PlayerDatabase, mailer: Mailer | null | undefined): boolean => emailMode(db, mailer) !== "off";

/** one-account-per-email: the rule applies only while the pack is live; with email off it is greyed out and ignored. */
export const onePerAddressOn = (db: PlayerDatabase, mailer: Mailer | null | undefined): boolean =>
  packOn(db, mailer) && db.settings.serverSettings()[EMAIL_ONE_PER_KEY] === "on";

/** Set-address and sign-up refusal while the rule is on and another account has the address confirmed. */
export const ADDRESS_TAKEN_TEXT = "That email address is already on another account, and this server allows one account per address. Use a different one.";
  "Open Account on the character list and add a different one.";

export function mailStatus(db: PlayerDatabase, mailer: Mailer): MailStatus {
  const s = db.settings.serverSettings();
  return {
    smtpConfigured: mailer.configured, from: mailer.from, linkBase: mailer.linkBase, host: mailer.host,
    pack: packOn(db, mailer), packSetting: emailModeSetting(db) !== "off",
    mode: emailMode(db, mailer), modeSetting: emailModeSetting(db), missing: mailer.configured ? [] : (mailer.missing ?? []),
    name: mailer.name ?? GAME,
    contact: mailer.configured && s[EMAIL_CONTACT_KEY] === "on" && !!s[EMAIL_SYSOP_KEY], sysop: s[EMAIL_SYSOP_KEY] ?? null,
    counts: db.emailCounts(),
    onePerAddressSetting: s[EMAIL_ONE_PER_KEY] === "on", onePerAddress: onePerAddressOn(db, mailer),
    shared: db.sharedVerifiedEmails().map((r) => ({ email: maskEmail(r.email), accounts: r.accounts })),
  };
}
