/**
 * Email flows: forgot-password, email actions, email links and player requests.
 * Moved verbatim from net/server.ts (SYS-platform-beta/server-ts-split); state stays on GameServer, reached through
 * `EmailHost` (`this.x` became `this.host.x`).
 */
import { Session } from "../session.js";
import type { AccountMessage } from "@lazarus/protocol/messages";
import { formatRequestIssue, isRequestKind, newPasswordProblem, postWebhook, REQUEST_CONTACT_MAX, REQUEST_KIND_LABEL, REQUEST_TEXT_MAX, REQUEST_WEBHOOK_KEY, REQUEST_WEBHOOK_LAST_KEY, webhookNotice } from "../accountSettings.js";
import { MAIL_LIMITED, mailPairKey, stripControlChars, VERIFY_LINK_GONE, type WebhookFetch } from "./shared.js";
import { log, logError } from "@lazarus/protocol/log";
import { ADDRESS_TAKEN_TEXT, addressChangedMail, checkUnsubscribeToken, contactMail, EMAIL_CONTACT_KEY, EMAIL_LINK_TTL_MS, EMAIL_SYSOP_KEY, EMAIL_TICKET_TTL_MS, type EmailCodePurpose, type EmailMode, FORGOT_TEXT, LINK_DEAD_TEXT, linkFor, newLinkToken, normalizeEmail, passwordChangedMail, resetMail, sha256Hex } from "../../platform/emailPack.js";
import { type AccountRow, type EmailCodeRow, PlayerDatabase } from "../../data/database.js";
import { limitKey as ipLimitKey } from "@lazarus/protocol/limitKey";
import type { SessionTransport } from "@lazarus/protocol/transports/sessionTransport";
import type { PasswordHasher } from "../../platform/passwords.js";
import type { Clock } from "../../util/rng.js";
import type { BugForwarder } from "../../platform/bugReports.js";
import type { Mailer } from "../../platform/mailer.js";
import { WindowCounter } from "@lazarus/protocol/rateLimit";
import { MailOutbox } from "../../platform/outbox.js";
import { REVOKE_TEXT } from "../../platform/bans.js";
import type { SessionTokens } from "./tokens.js";

/** The GameServer members EmailFlow reaches (state stays on GameServer). */
export interface EmailHost {
  sessions: Map<SessionTransport, Session>;
  playerDb: PlayerDatabase | null;
  passwords: PasswordHasher;
  passwordMin: number;
  clock: Clock;
  bugForwarder: BugForwarder | null;
  mailer: Mailer | null;
  forgotByIp: WindowCounter;
  forgotByAddress: WindowCounter;
  mailsByAddressIp: WindowCounter;
  webhookFetch: WebhookFetch | null;
  accountFailures: WindowCounter;
  bugReports: WindowCounter;
  readonly outbox: MailOutbox | null;
  hangUpRevoked(accountId: number, reason: keyof typeof REVOKE_TEXT, except: Session, revoked?: (s: Session) => boolean): void;
  guarded(session: Session, event: string, fn: () => void): void;
  beginAuthWork(session: Session): boolean;
  endAuthWork(session: Session): void;
  recordTokenFailure(session: Session, reason: string): void;
  tokenBlocked(session: Session): boolean;
  lockedOut(session: Session, which: { name?: string; token?: boolean; accountWide?: boolean }): string;
  tokens: SessionTokens;
  emailPackOn(): boolean;
  addressTaken(email: string, accountId: number | null): boolean;
  emailModeNow(): EmailMode;
  gameName(): string;
}

export class EmailFlow {
  constructor(private readonly host: EmailHost) {}

  /** @internal net/server modules */
  /** Store first (no network needed), then forward best-effort: the tracker (no contact handle) and the generic webhook. */
  fileRequest(
    session: Session, accountId: number, accountName: string, msg: AccountMessage,
    ack: (ok: boolean, text: string, extra?: { id?: number }) => void,
  ): void {
    const db = this.host.playerDb!;
    const kind = msg.kind;
    if (!isRequestKind(kind)) return ack(false, "Pick what the request is about.");
    const text = String(msg.text ?? "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").trim().slice(0, REQUEST_TEXT_MAX);
    if (!text) return ack(false, "Please say what you need.");
    const contact = stripControlChars(String(msg.contact ?? "")).trim().slice(0, REQUEST_CONTACT_MAX);
    const key = `req:${accountId}`;
    if (this.host.bugReports.blocked(key)) return ack(false, "That's a lot of requests in a short time. Please try again later.");
    const { id, createdAt } = db.requests.addPlayerRequest({ accountId, accountName, kind, text, contact });
    this.host.bugReports.record(key);
    log("info", "player_request", { id, account: accountName, kind });
    ack(true, `Request #${id} sent. The sysop will get back to you.`, { id });
    const issue = formatRequestIssue({ id, kind, accountName, text, createdAt });
    this.host.bugForwarder?.forwardRequest?.({ id, ...issue })
      .then((url) => {
        if (url) db.requests.markPlayerRequestForwarded(id, url);
      })
      .catch((err) => logError("request_forward_failed", err, { id }));
    const settings = db.settings.serverSettings();
    const sysopTo = settings[EMAIL_SYSOP_KEY];
    if (this.host.mailer?.configured && settings[EMAIL_CONTACT_KEY] === "on" && sysopTo) {
      void this.host.outbox!.send("contact", contactMail(sysopTo, { id, kind: REQUEST_KIND_LABEL[kind], accountName, text }, this.host.gameName()));
    }
    const hook = settings[REQUEST_WEBHOOK_KEY];
    if (hook && this.host.webhookFetch) {
      // audit gap 22: the last post's result is kept for the console's webhook card (not retried: the request itself is
      // on the console and, when set up, on GitHub and in the sysop's mail).
      const last = (ok: boolean, detail: string): void => {
        if (db.settings.serverSettings()[REQUEST_WEBHOOK_KEY] !== hook) return; // the URL changed while this post was out
        db.settings.setServerSetting(REQUEST_WEBHOOK_LAST_KEY, JSON.stringify({ ok, at: this.host.clock.isoNow(), id, detail }));
      };
      void postWebhook(this.host.webhookFetch, hook, webhookNotice({ id, kind })).then(({ ok, detail }) => {
        if (!ok) log("warn", "request_webhook_failed", { id, detail });
        last(ok, detail);
      });
    }
  }

  /** s299: a confirmed address that is being changed or removed hears about it (a hijack is not silent). */
  private mailOldAddress(before: AccountRow | undefined, removed: boolean): void {
    if (!before?.email || !before.email_verified_at || !this.host.mailer?.configured) return;
    void this.host.outbox!.send("address-changed", addressChangedMail(before.email, before.account_name, removed, this.host.gameName()), { accountId: before.id });
  }

  /** @internal net/server modules */
  /** The Account panel's email actions from the picker or the game; `done` finishes the request (closes the picker socket). */
  handleEmailAction(
    session: Session, account: AccountRow, msg: AccountMessage,
    ack: (ok: boolean, text: string) => void,
    withPassword: (event: string, then: () => void) => void,
    done: () => void,
  ): void {
    const db = this.host.playerDb!;
    const refuse = (text: string): void => {
      ack(false, text);
      done();
    };
    if (!this.host.emailPackOn()) return refuse("Email is not turned on for this server.");
    switch (msg.action) {
      case "setEmail": {
        const email = normalizeEmail(msg.email);
        if (!email) return refuse("Enter a valid email address.");
        const before = db.findAccountById(account.id);
        // An unconfirmed address may be sent its code again by typing it again.
        if (before?.email === email && before.email_verified_at) return refuse("That is already your email address.");
        return withPassword("account:email", () => {
          // one-account-per-email: only after the password is right, so the refusal is no address probe for a token holder.
          if (this.host.addressTaken(email, account.id)) return ack(false, ADDRESS_TAKEN_TEXT);
          // email-code-signup: the new address gets a code; the old one stays in use until the code is entered.
          const sent = this.host.tokens.mailCode(email, "change", `verify:${account.id}`, account.id, null, session.ip);
          if (!sent) return ack(false, MAIL_LIMITED);
          const now = this.host.clock.now();
          db.emailCodes.addEmailCode({
            purpose: "change", ticket_hash: this.host.tokens.newTicket().ticketHash, account_id: account.id, email, code_hash: sent.hash,
            code_salt: sent.salt, created_at: now, code_expires_at: sent.expiresAt, expires_at: now + EMAIL_TICKET_TTL_MS, name: null,
            password: null, invite: null, privacy_version: null, notices: 0, ip: session.ip,
          });
          log("info", "account_email_change_started", { account: account.account_name });
          ack(true, `We sent a 6-digit code to ${email}. Enter it here.` + (before?.email_verified_at ? " Your current address stays until you do." : ""));
        });
      }
      case "confirmEmail": {
        const row = db.emailCodes.pendingEmailChange(account.id, this.host.clock.now());
        if (!row?.email) return refuse("No address change is waiting. Enter the new address again.");
        const problem = this.host.tokens.codeProblem(row, msg.code);
        if (problem) return refuse(problem);
        if (this.host.addressTaken(row.email, account.id)) return refuse(ADDRESS_TAKEN_TEXT);
        if (!db.emailCodes.useEmailCode(row.id)) return refuse("No address change is waiting. Enter the new address again.");
        const before = db.findAccountById(account.id);
        if (before?.email !== row.email) this.mailOldAddress(before, false); // s299: a hijack is not silent
        db.setConfirmedEmail(account.id, row.email);
        log("info", "account_email_confirmed", { account: account.account_name, via: "change" });
        ack(true, `Your email address is now ${row.email}.`);
        return done();
      }
      case "resendEmailCode": {
        const row = db.emailCodes.pendingEmailChange(account.id, this.host.clock.now());
        if (!row?.email) return refuse("No address change is waiting. Enter the new address again.");
        const sent = this.host.tokens.mailCode(row.email, "change", `verify:${account.id}`, account.id, null, session.ip);
        if (!sent) return refuse(MAIL_LIMITED);
        db.emailCodes.rearmEmailCode(row.id, row.email, sent.hash, sent.salt, sent.expiresAt);
        ack(true, `We sent a new code to ${row.email}.`);
        return done();
      }
      case "cancelEmailChange": {
        const row = db.emailCodes.pendingEmailChange(account.id, this.host.clock.now());
        if (row) db.emailCodes.useEmailCode(row.id);
        ack(true, "Address change cancelled. Your address has not changed.");
        return done();
      }
      case "removeEmail": {
        const before = db.findAccountById(account.id);
        if (!before?.email) return refuse("There is no address on this account.");
        // email-mode-choice (owner s326): required means change only; the sysop can still remove one from the console.
        if (this.host.emailModeNow() === "required") return refuse("This server needs an email address on every account. You can change it to a new one.");
        return withPassword("account:email", () => {
          this.mailOldAddress(before, true);
          db.setAccountEmail(account.id, null);
          const pending = db.emailCodes.pendingEmailChange(account.id, this.host.clock.now());
          if (pending) db.emailCodes.useEmailCode(pending.id);
          log("info", "account_email_removed", { account: account.account_name });
          ack(true, "Email address removed. You will get no more email from this server, and you can't reset your password by email.");
        });
      }
      default: { // setNotices
        const now = db.findAccountById(account.id);
        if (!now?.email || !now.email_verified_at) return refuse("Confirm your email address first.");
        const on = msg.on === true;
        db.setEmailNotices(account.id, on);
        ack(true, on ? "You will get server notices by email." : "You will not get server notices.");
        return done();
      }
    }
  }

  /** @internal net/server modules */
  /** "Forgot password" by address, pack on only: one mail with a reset link per VERIFIED account on it. The reply never varies. */
  handleForgotPassword(session: Session, raw: string): void {
    const db = this.host.playerDb;
    if (!db) return session.sendError("The server cannot reach its saved data right now. Try again in a moment.");
    if (session.player || session.authPending) return session.sendError("You are already signed in.");
    if (!this.host.emailPackOn()) return session.sendError("Email is not turned on for this server.");
    const email = normalizeEmail(raw);
    const ipKey = `ip:${ipLimitKey(session.ip)}`;
    const pairKey = email === null ? null : mailPairKey(email, session.ip);
    const limited = this.host.forgotByIp.blocked(ipKey) || (email !== null && this.host.forgotByAddress.blocked(email))
      || (pairKey !== null && this.host.mailsByAddressIp.blocked(pairKey));
    if (!limited) {
      this.host.forgotByIp.record(ipKey);
      if (email) this.host.forgotByAddress.record(email);
      if (pairKey) this.host.mailsByAddressIp.record(pairKey);
    }
    if (email && !limited) {
      const accounts = db.accountsByVerifiedEmail(email);
      if (accounts.length > 0 && this.host.mailer?.configured) {
        const now = this.host.clock.now();
        db.emailCodes.purgeEmailTokens(now);
        const base = this.host.mailer.linkBase ?? "";
        const links = accounts.map((a) => {
          const { token, hash } = newLinkToken();
          db.emailCodes.addEmailToken(hash, a.id, "reset", email, now + EMAIL_LINK_TTL_MS);
          return { account: a.account_name, link: linkFor(base, "reset", token) };
        });
        // One mail may name several accounts; the row is filed under the first (the console shows the address too).
        void this.host.outbox!.send("reset", resetMail(email, links, this.host.gameName()), { accountId: accounts[0].id, expiresAt: now + EMAIL_LINK_TTL_MS });
        log("info", "password_reset_mailed", { ip: session.ip, accounts: accounts.length });
      }
    }
    session.send({ type: "accountAck", action: "forgotPassword", ok: true, text: FORGOT_TEXT });
    session.closeSide = "server:lobby";
    session.transport.close(1000, "forgotPassword");
  }

  /** @internal net/server modules */
  /** A mailed link, before sign-in: verify the address, unsubscribe from notices, or reset the password. */
  handleEmailLink(session: Session, action: string, token: string, newPassword: string): void {
    const db = this.host.playerDb;
    if (!db) return session.sendError("The server cannot reach its saved data right now. Try again in a moment.");
    if (session.player || session.authPending) return session.sendError("You are already signed in.");
    // s299: unsubscribe always works, even after the sysop turned email off; the other links need it on.
    if (action !== "unsubscribe" && !this.host.emailPackOn()) return session.sendError("Email is not turned on for this server.");
    if (this.host.tokenBlocked(session)) return session.sendError(this.host.lockedOut(session, { token: true }));
    const finish = (ok: boolean, text: string): void => {
      session.send({ type: "accountAck", action: "emailLink", ok, text });
      session.closeSide = "server:lobby";
      session.transport.close(1000, "emailLink");
    };
    const dead = (): void => {
      this.host.recordTokenFailure(session, `emailLink ${action}: bad token`);
      finish(false, LINK_DEAD_TEXT);
    };
    if (action === "unsubscribe") {
      const id = checkUnsubscribeToken(db, token);
      if (id === null) return dead();
      db.setEmailNotices(id, false);
      return finish(true, "You are unsubscribed from server notices. To get them again, open Account on the character list and tick Email Me Server Notices.");
    }
    // email-code-signup: confirm links are gone (s409); an old one points at the code a sign-in now sends.
    if (action === "verify") return finish(false, VERIFY_LINK_GONE);
    if (action !== "reset") return session.sendError("That link is not valid. Ask for a new one.");
    const hash = sha256Hex(token);
    const now = this.host.clock.now();
    const row = token ? db.emailCodes.findEmailToken(hash) : undefined;
    if (!row || row.purpose !== action || row.used_at !== null || row.expires_at <= now) return dead();
    const account = db.findAccountById(row.account_id);
    // A link dies with the address it was made for; a bot's account is never reset (ADR-0031 d5).
    if (!account || account.is_bot || account.email !== row.email) return dead();
    if (!account.email_verified_at) return dead();
    const weak = newPasswordProblem(this.host.passwordMin, newPassword, account.account_name ?? undefined);
    if (weak) return session.send({ type: "accountAck", action: "emailLink", ok: false, text: weak });
    if (!this.host.beginAuthWork(session)) return;
    if (!db.emailCodes.useEmailToken(hash, now)) {
      this.host.endAuthWork(session);
      return dead();
    }
    db.sessions.deleteAccountSessions(account.id, "mailReset"); // spent and signed out at once; the recovery code is left alone (§3)
    this.host.hangUpRevoked(account.id, "mailReset", session);
    this.host.passwords.hash(newPassword, (stored) => this.host.guarded(session, "auth:emailReset", () => {
      this.host.endAuthWork(session);
      db.setAccountPassword(account.id, stored);
      db.sessions.deleteAccountSessions(account.id, "mailReset");
      this.host.hangUpRevoked(account.id, "mailReset", session); // a sign-in with the old password during the hash (s459 review)
      this.host.accountFailures.clear(account.account_name.toLowerCase()); // A2: the owner proved the address; the lock is lifted
      log("info", "account_password_reset_by_mail", { account: account.account_name, ip: session.ip });
      if (account.email && this.host.mailer?.configured) {
        void this.host.outbox!.send("password-changed", passwordChangedMail(account.email, account.account_name, this.host.gameName()), { accountId: account.id });
      }
      if (this.host.sessions.has(session.transport)) finish(true, "Your password is updated. Sign in with the new password.");
    }));
  }
}
