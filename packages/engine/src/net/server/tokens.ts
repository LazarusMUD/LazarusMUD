/**
 * Session tokens: issue, per-tab mint and renew, revoke, the lobby return, sign-in codes and spent-token notes.
 * Moved verbatim from net/server.ts (SYS-platform-beta/split-server-and-database-files); state stays on GameServer, reached
 * through `SessionTokensHost` (`this.x` became `this.host.x`).
 */
import { randomBytes } from "node:crypto";
import {
  sha256Hex, codeMail, newEmailCode, emailCodeMatches, EMAIL_CODE_TTL_MS, EMAIL_CODE_TRIES, type EmailCodePurpose,
} from "../../platform/emailPack.js";
import { PlayerDatabase, type EmailCodeRow, type SessionTokenRow, type TokenDevice } from "../../data/database.js";
import { Session } from "../session.js";
import { deviceLabel } from "../accountSettings.js";
import { limitKey as ipLimitKey } from "@lazarus/protocol/limitKey";
import { deviceKeyFor, deviceKeySecret } from "../../platform/deviceKey.js";
import { CODE_NO_ADDRESS, mailPairKey, RESUME_RETRY_GRACE_MS, sha256 } from "./shared.js";
import type { GameServer } from "../server.js";

/**
 * SYS-platform-beta/email-code-signup (owner s408): a token of an account that still needs its address confirmed by a code
 * (Required, none confirmed) is no sign-in: the password + code path is.
 */
const CODE_TOO_MANY = "Too many wrong tries. Send a new code.";
const CODE_EXPIRED = "That code has expired. Send a new code.";
/** SYS-platform-beta/session-token: a reconnect token lives 12 hours from issue; each resume rotates it. */
// cap: abuse sign-in session lifetime
const SESSION_TTL_MS = 12 * 60 * 60_000;
/**
 * SYS-platform-beta/account-stay-signed-in: a connected socket's token is renewed once it is this old, so after a drop the
 * stored token has 11 to 12 hours left (the reconnect window the manual states).
 */
// cap: abuse token renewed once 1 h old, leaves 11-12 h of session
const TOKEN_RENEW_MS = 60 * 60_000;

/** The GameServer members SessionTokens reaches (state stays on GameServer). */
export type SessionTokensHost = Pick<GameServer,
  | "account"
  | "clock"
  | "codeMailsByIp"
  | "forgotByAddress"
  | "gameName"
  | "keepGrants"
  | "mailer"
  | "mailsByAddressIp"
  | "outbox"
  | "playerDb"
  | "sendEmailStatus"
  | "sessions"
  | "spentTokens"
  | "verifyMails"
>;

export class SessionTokens {
  constructor(private readonly host: SessionTokensHost) {}

  /** @internal net/server modules */
  /** SYS-platform-beta/session-token: mint a reconnect token; only its hash is stored. */
  /** `spent`: the resume token this one replaces, kept for its retry window (SYS-platform-beta/ws-resume-token-spent-race). */
  issueSessionToken(session: Session, accountId: number, spent?: { hash: string; row: SessionTokenRow }, keep = false): void {
    if (!this.host.playerDb) return;
    // A token chain keeps its device (SYS-platform-beta/account-settings): a resume or a picker delete carries it on.
    session.device ??= { id: randomBytes(8).toString("hex"), label: deviceLabel(session.userAgent), createdAt: this.host.clock.isoNow() };
    const { token, hash, expiresAt, deviceKey } = this.mintTabToken(this.host.playerDb, accountId, session.device);
    session.tokenHash = hash;
    session.tokenIssuedAt = this.host.clock.now();
    if (spent) this.noteSpentToken(spent.hash, spent.row, session.tokenHash, session);
    // account-stay-signed-in: only a password or code sign-in that asked (never a resume, a renewal or a token-only lobby trip)
    // is handed a grant: `keep` comes from `takeKeep` at the sign-in's success, never from a flag left on the socket.
    const keepGrant = keep ? this.host.keepGrants.issue(accountId, session.device, this.host.clock.now()) : undefined;
    session.send({ type: "session", token, expiresAt, ...(deviceKey ? { deviceKey } : {}), ...(keepGrant ? { keepGrant } : {}) });
    this.host.sendEmailStatus(session, accountId);
  }
  /** @internal net/server modules */
  /** A new tab token for the account on `device` (only its hash is stored), with the device key it earns. */
  mintTabToken(db: PlayerDatabase, accountId: number, device: TokenDevice): { token: string; hash: string; expiresAt: number; deviceKey?: string } {
    const now = this.host.clock.now();
    db.sessions.purgeExpiredSessions(now);
    db.emailCodes.purgeEmailCodes(now);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = now + SESSION_TTL_MS;
    const hash = sha256(token);
    db.sessions.addSessionToken(hash, accountId, expiresAt, device);
    // A2: the device key this sign-in earned (platform/deviceKey.ts); it changes with the password.
    const account = db.findAccountById(accountId);
    const deviceKey = account ? deviceKeyFor(deviceKeySecret(db), account) : undefined;
    return { token, hash, expiresAt, ...(deviceKey ? { deviceKey } : {}) };
  }
  /**
   * SYS-platform-beta/account-stay-signed-in: a socket that stays connected gets its next token every `TOKEN_RENEW_MS`, so
   * a long session that then drops still resumes for about 12 hours. The old token is spent with the usual retry window
   * (ws-resume-token-spent-race), in case this `session` never arrives. Returns how many were renewed.
   */
  renewTabTokens(): number {
    const db = this.host.playerDb;
    if (!db) return 0;
    const now = this.host.clock.now();
    let n = 0;
    for (const session of this.host.sessions.values()) {
      if (!session.tokenHash || session.accountId === null || !session.transport.isOpen || session.heldTicks !== null) continue;
      if (now - session.tokenIssuedAt < TOKEN_RENEW_MS) continue;
      const hash = session.tokenHash;
      const row = db.sessions.findSessionToken(hash);
      if (!row) continue; // revoked: the revocation path hangs the socket up
      db.sessions.deleteSessionToken(hash);
      this.issueSessionToken(session, session.accountId, { hash, row });
      n++;
    }
    return n;
  }
  /** A lobby sign-out: the token dies only when it belongs to the named account. */
  revokeToken(name: string, token: string): void {
    if (!this.host.playerDb || !token) return;
    const hash = sha256(token);
    const row = this.host.playerDb.sessions.findSessionToken(hash);
    const account = this.host.playerDb.findAccount(name.trim().slice(0, 20));
    if (row && account && row.account_id === account.id) this.host.playerDb.sessions.deleteSessionToken(hash);
  }
  /** @internal net/server modules */
  /** Signed in with `enter: false`: the client holds the new token in its lobby, and this socket is done. */
  toLobby(session: Session, accountId: number, spent?: { hash: string; row: SessionTokenRow }, keep = false): void {
    this.issueSessionToken(session, accountId, spent, keep);
    this.host.account.sendCharacters(session, accountId);
    session.tokenHash = null;
    session.closeSide = "server:lobby";
    session.transport.close(1000, "lobby");
  }
  /** @internal net/server modules */
  /**
   * Mail a fresh code to `email`, within the per-account (or per-ticket) and per-address mail limits. Null when a limit
   * says no or mail is not set up; the caller stores the returned hash and salt.
   */
  mailCode(
    email: string, purpose: EmailCodePurpose, limitKey: string, accountId: number | null, ip: string | null,
    /** A6: who asked, for the per-address-and-requester cap; a signed-in change passes it with no pre-sign-in `ip`. */
    requester: string | null = ip,
  ): { hash: string; salt: string; expiresAt: number } | null {
    if (!this.host.mailer?.configured) return null;
    const addrKey = `verify-to:${email}`;
    const ipKey = ip === null ? null : `ip:${ipLimitKey(ip)}`;
    const pairKey = requester === null ? null : mailPairKey(addrKey, requester);
    if (this.host.verifyMails.blocked(limitKey) || this.host.forgotByAddress.blocked(addrKey) || (ipKey && this.host.codeMailsByIp.blocked(ipKey))
      || (pairKey && this.host.mailsByAddressIp.blocked(pairKey))) return null;
    this.host.verifyMails.record(limitKey);
    this.host.forgotByAddress.record(addrKey);
    if (ipKey) this.host.codeMailsByIp.record(ipKey);
    if (pairKey) this.host.mailsByAddressIp.record(pairKey);
    const c = newEmailCode();
    const expiresAt = this.host.clock.now() + EMAIL_CODE_TTL_MS;
    void this.host.outbox!.send("code", codeMail(email, c.code, purpose, this.host.gameName()), { accountId: accountId ?? undefined, expiresAt });
    return { hash: c.hash, salt: c.salt, expiresAt };
  }
  /** @internal net/server modules */
  newTicket(): { ticket: string; ticketHash: string } {
    const ticket = randomBytes(16).toString("base64url");
    return { ticket, ticketHash: sha256Hex(ticket) };
  }
  /** @internal net/server modules */
  /** A wrong, expired or spent code, for `row`; the tries left are counted in the text. Null when the code is right. */
  codeProblem(row: EmailCodeRow, typed: unknown): string | null {
    const db = this.host.playerDb!;
    if (!row.code_hash || !row.code_salt || !row.email) return CODE_NO_ADDRESS;
    if (row.attempts >= EMAIL_CODE_TRIES) return CODE_TOO_MANY;
    if (row.code_expires_at <= this.host.clock.now()) return CODE_EXPIRED;
    if (emailCodeMatches(row.code_salt, row.code_hash, typed)) return null;
    const left = EMAIL_CODE_TRIES - db.emailCodes.failEmailCode(row.id);
    return left > 0 ? `That code is not right. ${left} ${left === 1 ? "try" : "tries"} left.` : CODE_TOO_MANY;
  }
  private noteSpentToken(hash: string, row: SessionTokenRow, successor: string, issuedTo: Session): void {
    const now = this.host.clock.now();
    for (const [h, e] of this.host.spentTokens) {
      if (now - e.at <= RESUME_RETRY_GRACE_MS) break;
      this.host.spentTokens.delete(h);
    }
    this.host.spentTokens.delete(hash);
    this.host.spentTokens.set(hash, { row, successor, at: now, issuedTo, net: ipLimitKey(issuedTo.ip) });
  }
}
