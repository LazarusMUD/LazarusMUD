/**
 * Sign-in: duplicate-session probe and refusal, password / device / resume / code sign-in and the Turnstile gate.
 * Moved verbatim from net/server.ts (SYS-platform-beta/server-ts-split); state stays on GameServer, reached through
 * `AuthHost` (`this.x` became `this.host.x`).
 */
import { Session } from "../session.js";
import { deviceLabel, graceDate, newPasswordProblem } from "../accountSettings.js";
import { ACCOUNT_CHALLENGE_TEXT, CODE_DEAD_TEXT, CODE_NO_ADDRESS, CODE_SIGN_IN_AGAIN, INVITE_INVALID, LOGIN_FAILED, MAIL_LIMITED, mailPairKey, MUST_CHANGE_PASSWORD, NAME_TAKEN, PRIVACY_REQUIRED_TEXT, RESUME_RETRY_GRACE_MS, sha256, STALE_PONG_MS, stripControlChars, TEMP_PASSWORD_EXPIRED } from "./shared.js";
import { sysopOptions } from "../../data/sysopOptions.js";
import { log } from "@lazarus/protocol/log";
import type { IncomingMessage, ServerResponse } from "node:http";
import { deviceCookieHeader, KEEP_CAP_MS, KEEP_IDLE_MS, KeepGrants, newChainId, newDeviceToken, originAllowed, readDeviceCookie, readJsonBody, REUSE_GRACE_MS } from "../../platform/deviceLogin.js";
import { clientIp } from "@lazarus/protocol/transports/wsTransport";
import { limitKey as ipLimitKey } from "@lazarus/protocol/limitKey";
import { type AccountRow, type EmailCodeRow, PlayerDatabase, type SessionTokenRow, type TokenDevice } from "../../data/database.js";
import { ADDRESS_TAKEN_TEXT, EMAIL_TICKET_TTL_MS, type EmailCodePurpose, type EmailMode, normalizeEmail, sha256Hex } from "../../platform/emailPack.js";
import type { ClientMessage } from "@lazarus/protocol/messages";
import { BEAT_ASK_FRAME } from "@lazarus/protocol/heartbeat";
import { checkTurnstile, coveredBy, TURNSTILE_FAILED_OPEN_KEY, TURNSTILE_PASS_MS, type TurnstileAction, type TurnstileConfig, type TurnstileWhen } from "../../platform/turnstile.js";
import type { SessionTransport } from "@lazarus/protocol/transports/sessionTransport";
import type { PasswordHasher } from "../../platform/passwords.js";
import type { Clock } from "../../util/rng.js";
import type { Mailer } from "../../platform/mailer.js";
import { WindowCounter } from "@lazarus/protocol/rateLimit";
import type { AccountFlow } from "./account.js";
import type { SessionTokens } from "./tokens.js";

/** The GameServer members AuthFlow reaches (state stays on GameServer). */
export interface AuthHost {
  sessions: Map<SessionTransport, Session>;
  readonly probeMs: number;
  playerDb: PlayerDatabase | null;
  passwords: PasswordHasher;
  passwordMin: number;
  readonly inviteGate: boolean;
  clock: Clock;
  httpTrustsXff: boolean;
  readonly keepGrants: KeepGrants;
  lagPing: ReturnType<typeof setInterval> | undefined;
  mailer: Mailer | null;
  turnstileBusy: WeakSet<Session>;
  heldPassUsed: WeakSet<Session>;
  turnstileFailedOpen: number;
  turnstilePass: Map<string, number>;
  forgotByAddress: WindowCounter;
  codeMailsByIp: WindowCounter;
  mailsByAddressIp: WindowCounter;
  authFailures: WindowCounter;
  tokenFailures: WindowCounter;
  creates: WindowCounter;
  banTextFor(db: PlayerDatabase, session: Session, accountId: number | null): string | undefined;
  expiredText(db: PlayerDatabase, tokenHash: string): string;
  guarded(session: Session, event: string, fn: () => void): void;
  authBlocked(session: Session, accountName: string, accountWide?: boolean): boolean;
  accountLocked(session: Session, accountName: string): boolean;
  beginAuthWork(session: Session): boolean;
  endAuthWork(session: Session): void;
  pairKey(session: Session, accountName: string): string;
  recordTokenFailure(session: Session, reason: string): void;
  tokenBlocked(session: Session): boolean;
  lockedOut(session: Session, which: { name?: string; token?: boolean; accountWide?: boolean }): string;
  recordAuthFailure(session: Session, accountName: string | null, reason: string): void;
  readonly duplicateRetry: WeakMap<Session, () => void>;
  tokens: SessionTokens;
  readonly spentTokens: Map<string, { row: SessionTokenRow; successor: string; at: number; issuedTo: Session; net: string; }>;
  issueRecoveryCode(session: Session, accountId: number, then?: () => void): void;
  noticeVersion(): number;
  privacyRequired(accountId: number): number | undefined;
  turnstileLive(): { cfg: TurnstileConfig; when: TurnstileWhen } | null;
  emailPackOn(): boolean;
  addressTaken(email: string, accountId: number | null): boolean;
  emailModeNow(): EmailMode;
  needsEmailCode(accountId: number): boolean;
  noteDropStats(session: Session): void;
  readonly allowedOrigin: string | undefined;
  readonly account: AccountFlow;
}

export class AuthFlow {
  constructor(private readonly host: AuthHost) {}

  /** A successful sign-in: the account's last-sign-in mark and a sign-in history row with its device name (kept LOGIN_HISTORY_DAYS). */
  private noteSignIn(session: Session, accountId: number): void {
    this.host.playerDb?.setLastSignIn(accountId);
    this.host.playerDb?.bans.recordLogin(accountId, session.ip, deviceLabel(session.userAgent));
  }

  /** The account-wide lock would refuse this sign-in and Turnstile can challenge it instead. */
  private accountChallenge(session: Session, name: unknown): boolean {
    const clean = stripControlChars(String(name ?? "")).trim().slice(0, 20);
    return !!clean && this.host.turnstileLive() !== null && this.host.accountLocked(session, clean);
  }

  /** @internal net/server modules */
  /**
   * `preAuth`: the check before the password (vanilla's order). With the probe on (`probeMs` > 0) a refusal there is left to
   * the check after the password, so only a sign-in that proved its credential can probe (and drop) another socket.
   */
  refuseDuplicate(session: Session, accountId: number, shownName: string, want: number | null = session.pickSlot, slotKnown = false, preAuth = false): boolean {
    // ADR-0024: CHARSONLINE characters of one account may be in at once, each on its own socket. A session held by the reconnect
    // grace has no live link: the login takes it over (`enterAccount`), so it is not a duplicate; once the slot is known
    // (`slotKnown`, the entry) it counts toward the cap.
    const others = [...this.host.sessions.values()].filter((o) => o !== session && o.accountId === accountId);
    const live = others.filter((o) => o.heldTicks === null && !o.offline);
    if (live.length === 0) return false;
    const dupText = `${shownName} is already logged in -- only 1 connection allowed per user.`;
    const cap = sysopOptions.CHARSONLINE;
    // The same slot twice (its character, or its creation form) is vanilla's duplicate, refused before the password.
    const slots = this.host.playerDb?.listSlots(accountId) ?? [];
    const row = want === null ? slots.find((r) => r.player_id !== null) : slots.find((r) => r.slot === want);
    const sameSlot = live.some((o) => (row?.player_id != null && o.player?.id === row.player_id)
      || (o.creation.step === "wizard" && (!row || row.player_id == null) && (!row || o.creation.userId === row.user_id)));
    if (cap <= 1 || sameSlot) {
      if (preAuth && this.host.probeMs > 0) return false;
      // only the conflicting sessions: the same slot's (with CHARSONLINE 1, every live one is)
      const conflicting = cap <= 1 ? live : live.filter((o) => (row?.player_id != null && o.player?.id === row.player_id) || o.creation.step === "wizard");
      if (this.probeDuplicate(session, conflicting)) return true;
      session.sendError(dupText, true);
      return true;
    }
    const inGame = (slotKnown ? others : live).filter((o) => o.player || o.creation.step !== "none");
    if (inGame.length >= cap) {
      if (preAuth && this.host.probeMs > 0) return false;
      if (this.probeDuplicate(session, live)) return true;
      session.sendError(`You already have ${cap} characters in the Realm. This server allows no more at once.`, true);
      return true;
    }
    return false;
  }

  /**
   * A login met the account's live session(s) (owner s286, probe on duplicate): ping each; one with no pong within `probeMs`
   * is half-dead, so it is dropped like a keepalive miss (the reconnect grace holds its character), and the sign-in runs again.
   * SYS-platform-beta/frozen-tab-locks-character (owner s833): a browser's network process answers pings for a frozen tab, so a
   * page whose sign-in said `beats` is asked itself (a beat with `ask`) and only its own answer counts. It answers from its
   * message handler, which a background tab's throttled timers don't hold up. Any other client keeps the ping alone.
   * Returns false when no probe applies (no retry on the stack, probing off): the caller refuses at once.
   */
  private probeDuplicate(session: Session, live: readonly Session[]): boolean {
    const retry = this.host.duplicateRetry.get(session);
    if (!retry || this.host.probeMs <= 0 || live.length === 0) return false;
    this.host.duplicateRetry.delete(session);
    const ponged = new Set<Session>();
    const paged = new Set<Session>();
    const answered = (o: Session) => (o.answersBeat ? paged : ponged).has(o);
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // SYS-platform-beta/duplicate-probe-early-answer: once every probed socket has answered, settle at once (the refusal is
    // vanilla's, which is immediate), not after the rest of probeMs
    const hear = (o: Session, from: Set<Session>) => {
      if (settled) return;
      from.add(o);
      if (!live.every(answered)) return;
      if (timer) clearTimeout(timer);
      settle();
    };
    const asked = new Map<Session, () => void>();
    for (const o of live) {
      void o.transport.probe(this.host.probeMs).then((up) => {
        if (up) hear(o, ponged);
      });
      if (!o.answersBeat || !o.transport.isOpen) continue;
      const heard = () => hear(o, paged);
      asked.set(o, heard);
      o.beatWaiters.add(heard);
      o.transport.send(BEAT_ASK_FRAME);
    }
    const again = () => {
      if (this.host.sessions.has(session.transport) && !session.player) retry();
    };
    const started = this.host.clock.now();
    // SYS-platform-beta/ws-resume-fast-first-try: the lag ping (LAG_PING_MS) gets a pong from every live link, so a socket with
    // none for longer than that and a round trip is already dead: drop it now, not after the probe's wait (the live drops of
    // s461 were 14-18 s stale). Only when every conflicting socket is stale; otherwise all of them get the probe.
    const stale = (o: Session) => this.host.lagPing !== undefined && o.lastPongAt > 0 && started - o.lastPongAt > STALE_PONG_MS;
    // SYS-platform-beta/ws-resume-own-stream-fast: a resume whose `last` names this socket's own stream (a random id only ever
    // sent on that socket) and whose page reports that link closed is that page continuing, so the socket is already dead
    // to it: drop it now. The s466 VPS drops each waited the full probe, their last pong 4-11 s old (under STALE_PONG_MS).
    const own = (o: Session) => session.dropReport !== null && session.resumeLast !== null && o.stream?.id === session.resumeLast.stream;
    const settle = () => {
      settled = true;
      for (const [o, heard] of asked) o.beatWaiters.delete(heard);
      const dead = live.filter((o) => !answered(o) && this.host.sessions.has(o.transport));
      const waitedMs = this.host.clock.now() - started;
      if (dead.length === 0) {
        // the new session has no account yet (the refusal runs before enterAccount): name the probed sessions' account
        log("info", "duplicate_probe_answered", { account: live[0]?.accountName ?? session.accountName, waitedMs });
        return again();
      }
      let left = dead.length;
      for (const o of dead) {
        log("info", "duplicate_probe_drop", { account: o.accountName, player: o.player?.name ?? null, ip: o.ip, waitedMs, lastPongAgoMs: o.lastPongAt > 0 ? started - o.lastPongAt : null, ownStream: own(o),
          // the link answered and the page did not: a frozen tab
          pageSilent: o.answersBeat && ponged.has(o) });
        // registered after the server's own close handler, so the grace hold is in place when the sign-in runs again
        o.transport.onClose(() => {
          if (--left === 0) again();
        });
        o.closeSide = "server:probe";
        this.host.noteDropStats(o);
        o.transport.terminate();
      }
    };
    if (live.every((o) => stale(o) || own(o))) {
      settle();
      return true;
    }
    if (settled) return true;
    timer = setTimeout(settle, this.host.probeMs);
    timer.unref();
    return true;
  }

  /** @internal net/server modules */
  /**
   * SYS-platform-beta/account-stay-signed-in: `POST /auth/device` (platform/deviceLogin.ts). `{action:"bind", grant}` sets the
   * device cookie for a kept sign-in; `{action:"exchange"}` trades the cookie for a tab token (and rotates it);
   * `{action:"forget"}` ends this device's kept sign-in. Every answer is no-store; a refusal says nothing about why.
   */
  deviceLoginHttp(req: IncomingMessage, res: ServerResponse): void {
    const reply = (status: number, body: Record<string, unknown> | null, cookie?: string[]): void => {
      const headers: Record<string, string | string[]> = { "Cache-Control": "no-store" };
      if (cookie) headers["Set-Cookie"] = cookie;
      if (body) headers["Content-Type"] = "application/json";
      res.writeHead(status, headers);
      res.end(body ? JSON.stringify(body) : undefined);
    };
    if (req.method !== "POST") {
      req.resume();
      res.writeHead(405, { Allow: "POST", "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end("Method Not Allowed");
      return;
    }
    if (!originAllowed(req, this.host.allowedOrigin)) {
      req.resume();
      return reply(403, null);
    }
    const ip = clientIp(req, this.host.httpTrustsXff);
    void readJsonBody(req).then((body) => {
      const db = this.host.playerDb;
      if (!body || !db) return reply(body ? 503 : 400, null);
      const now = this.host.clock.now();
      const limitKey = `ip:${ipLimitKey(ip)}`;
      const fail = (reason: string): void => {
        this.host.tokenFailures.record(limitKey);
        log("warn", "auth_failed", { ip, account: null, reason: `device: ${reason}` });
        reply(401, null, deviceCookieHeader(req, null));
      };
      const presented = readDeviceCookie(req);
      switch (body.action) {
        case "bind": {
          const grant = this.host.keepGrants.take(body.grant, now);
          if (!grant) return reply(400, null);
          // a device signing in again replaces its older kept sign-in, and the cookie it held
          if (presented) {
            const old = db.sessions.findDeviceLogin(sha256(presented));
            if (old) db.sessions.deleteDeviceLoginChain(old.chain_id);
          }
          const token = newDeviceToken();
          db.sessions.addDeviceLogin({
            token_hash: sha256(token), chain_id: newChainId(), account_id: grant.accountId, device_id: grant.device.id,
            device_label: grant.device.label, device_created_at: grant.device.createdAt, idle_until: now + KEEP_IDLE_MS, cap_at: now + KEEP_CAP_MS,
          });
          log("info", "device_login_kept", { account: db.accountName(grant.accountId) });
          return reply(204, null, deviceCookieHeader(req, token, KEEP_IDLE_MS));
        }
        case "forget": {
          if (presented) {
            const row = db.sessions.findDeviceLogin(sha256(presented));
            const chain = row?.chain_id ?? db.sessions.findSpentDeviceLogin(sha256(presented))?.chain_id;
            if (chain) db.sessions.deleteDeviceLoginChain(chain);
          }
          return reply(204, null, deviceCookieHeader(req, null));
        }
        case "exchange": {
          if (!presented) return reply(401, null);
          if (this.host.tokenFailures.blocked(limitKey)) return reply(429, null);
          const hash = sha256(presented);
          let row = db.sessions.findDeviceLogin(hash);
          let rotate = true;
          if (!row) {
            const spent = db.sessions.findSpentDeviceLogin(hash);
            if (!spent) return fail("unknown token");
            if (now - spent.spent_at > REUSE_GRACE_MS) {
              // a rotated-out token, well after its successor was handed out: a copy. The whole chain ends.
              db.sessions.deleteDeviceLoginChain(spent.chain_id);
              log("warn", "device_login_replayed", { ip });
              return fail("replayed token");
            }
            row = db.sessions.listDeviceLoginsOfChain(spent.chain_id)[0];
            if (!row) return fail("chain gone");
            rotate = false; // the racing request already rotated it; the browser holds the successor
          }
          if (row.idle_until <= now || row.cap_at <= now) {
            db.sessions.deleteDeviceLoginChain(row.chain_id);
            return fail("expired");
          }
          const account = db.findAccountById(row.account_id);
          if (!account) return fail("no account");
          let cookie: string[] | undefined;
          if (rotate) {
            const next = newDeviceToken();
            db.sessions.rotateDeviceLogin(row.token_hash, sha256(next), now + KEEP_IDLE_MS, now);
            cookie = deviceCookieHeader(req, next, Math.min(KEEP_IDLE_MS, row.cap_at - now));
          }
          const device: TokenDevice = { id: row.device_id, label: row.device_label, createdAt: row.device_created_at };
          const minted = this.host.tokens.mintTabToken(db, account.id, device);
          log("info", "device_login_used", { account: account.account_name, ip });
          // the page's Security check level (it lost the remembered one with the tab); the resume that follows is checked as usual
          const ts = this.host.turnstileLive();
          return reply(200, {
            name: account.account_name, token: minted.token, expiresAt: minted.expiresAt,
            ...(minted.deviceKey ? { deviceKey: minted.deviceKey } : {}),
            ...(ts ? { turnstile: { siteKey: ts.cfg.siteKey, when: ts.when } } : {}),
          }, cookie);
        }
        default:
          return reply(400, null);
      }
    });
  }

  /** @internal net/server modules */
  handleAuth(
    session: Session, name: string, password: string, mode: "create" | "login", invite = "", enter = true,
    mail: { email?: unknown; notices: boolean; privacyVersion?: unknown; replaces?: unknown } = { notices: false },
  ): void {
    if (session.player) {
      session.sendError("You are already signed in.");
      return;
    }
    if (session.authPending) {
      session.sendError("Sign-in already in progress.");
      return;
    }

    if (!name || name.trim().length === 0) {
      session.sendError("Name is required.");
      return;
    }

    if (!password || password.length === 0) {
      session.sendError("Password is required.");
      return;
    }

    const cleanName = name.trim().slice(0, 20);

    if (!this.host.playerDb) {
      session.sendError("The server cannot reach its saved data right now. Try again in a moment.");
      return;
    }
    const db = this.host.playerDb;

    if (this.host.authBlocked(session, cleanName)) {
      session.sendError(this.host.lockedOut(session, { name: cleanName }));
      return;
    }

    if (mode === "create") {
      const weak = newPasswordProblem(this.host.passwordMin, password, cleanName);
      if (weak) {
        session.sendError(weak);
        return;
      }
      // The invite is checked before the name, so without a valid code nobody can learn which names exist.
      // Read once: the account is made under the gate this request was checked against, even if the console flips it meanwhile.
      const gated = this.host.inviteGate;
      if (gated) {
        const row = invite ? db.bans.findInvite(invite) : undefined;
        if (!row || row.used_at !== null) {
          this.host.recordAuthFailure(session, null, invite ? "bad invite" : "no invite");
          session.sendError(invite ? INVITE_INVALID : "Enter an invite code to create an account.");
          return;
        }
      }
      // privacy-story (owner s322): sign-up needs the tick on the current notice.
      if (mail.privacyVersion !== this.host.noticeVersion()) {
        session.sendError("Read the privacy notice and tick the box to create an account.");
        return;
      }
      // email-code-signup: this browser's earlier pending sign-up (Wrong address?, Sign up without email) goes first, so
      // its name is free again; it already counted in the per-IP window, so this one takes its place there.
      const now = this.host.clock.now();
      db.emailCodes.purgeEmailCodes(now);
      // Same IP only, and dropped only once this request passes its checks (security review s409).
      const found = typeof mail.replaces === "string" && mail.replaces ? db.emailCodes.findEmailCode(sha256Hex(mail.replaces)) : undefined;
      const replaced = found?.purpose === "signup" && found.ip === session.ip ? found : undefined;
      const replacing = replaced !== undefined;
      if (db.findAccount(cleanName) || db.emailCodes.nameHeldBySignup(cleanName, now, replaced?.id)) {
        // auth-abuse-review A7 (SYS-platform-beta/auth-signup-name-enumeration): a taken-name answer reveals an account, so it
        // costs the per-IP create window like a sign-up does, and a spent window refuses before it answers (a pending
        // sign-up's replace does not exempt it: the ticket survives a refused resubmit, so it could probe forever).
        if (this.host.creates.blocked(`ip:${ipLimitKey(session.ip)}`)) {
          log("warn", "create_refused", { ip: session.ip, reason: "per-ip window" });
          session.sendError("Too many new accounts from this IP address. Try again later.");
          return;
        }
        this.host.creates.record(`ip:${ipLimitKey(session.ip)}`);
        session.sendError(NAME_TAKEN);
        return;
      }
      const ipBanned = this.host.banTextFor(db, session, null);
      if (ipBanned) {
        log("warn", "create_refused", { ip: session.ip, reason: "ip banned" });
        session.sendError(ipBanned);
        return;
      }
      if (!replacing && this.host.creates.blocked(`ip:${ipLimitKey(session.ip)}`)) {
        log("warn", "create_refused", { ip: session.ip, reason: "per-ip window" });
        session.sendError("Too many new accounts from this IP address. Try again later.");
        return;
      }
      // SYS-platform-beta/email-mode-choice: required needs a valid address; optional takes a blank or a valid one.
      const mode = this.host.emailModeNow();
      const rawEmail = typeof mail.email === "string" ? mail.email.trim() : "";
      const email = mode !== "off" && rawEmail !== "" ? normalizeEmail(rawEmail) : null;
      if ((mode === "required" && !email) || (mode === "optional" && rawEmail !== "" && !email)) {
        session.sendError("Enter a valid email address.");
        return;
      }
      if (email && this.host.addressTaken(email, null)) {
        // The refusal says the address has an account, so it counts toward the per-IP create window (limits probing).
        this.host.creates.record(`ip:${ipLimitKey(session.ip)}`);
        session.sendError(ADDRESS_TAKEN_TEXT);
        return;
      }
      // auth-abuse-review A1 (SYS-platform-beta/auth-create-mail-limited-hash): a code mail the limits would refuse is refused
      // before the hash, so fresh names on one address can't keep the hashing queue busy.
      if (email && this.codeMailRefused(email, session.ip)) {
        log("warn", "create_refused", { ip: session.ip, reason: "mail limited" });
        session.sendError(MAIL_LIMITED);
        return;
      }
      if (!this.host.beginAuthWork(session)) return;
      this.host.passwords.hash(password, (stored) => this.host.guarded(session, "auth:create", () => {
        this.host.endAuthWork(session);
        if (!this.host.sessions.has(session.transport)) return;
        // A refusal after the hash spent it, so it counts in the per-IP create window (A1).
        const countIp = () => this.host.creates.record(`ip:${ipLimitKey(session.ip)}`);
        if (db.findAccount(cleanName) || db.emailCodes.nameHeldBySignup(cleanName, this.host.clock.now(), replaced?.id)) {
          countIp();
          session.sendError(NAME_TAKEN);
          return;
        }
        // Every check passed: the earlier pending sign-up goes now (a refused resubmit leaves it standing). Only the request
        // whose delete took it is a replace; a second one racing on the same ticket counts as a new sign-up (security review s409).
        const replacedNow = replaced !== undefined && db.emailCodes.useEmailCode(replaced.id);
        if (!replacedNow && replacing && this.host.creates.blocked(`ip:${ipLimitKey(session.ip)}`)) {
          countIp();
          session.sendError("Too many new accounts from this IP address. Try again later.");
          return;
        }
        // email-code-signup (owner s408): with an address, the account is made only once its code is right.
        if (email) {
          return this.startSignupCode(session, {
            name: cleanName, password: stored, invite: gated ? invite : null, email, notices: mail.notices,
            privacyVersion: this.host.noticeVersion(), countIp: !replacedNow, countRefusal: countIp,
          });
        }
        const account = gated
          ? db.createAccountWithInvite(cleanName, stored, invite)
          : db.createAccount(cleanName, stored);
        if (!account) {
          countIp();
          session.sendError(INVITE_INVALID);
          return;
        }
        db.setPrivacyAccepted(account.id, this.host.noticeVersion());
        if (!replacedNow) this.host.creates.record(`ip:${ipLimitKey(session.ip)}`);
        log("info", "account_created", { ip: session.ip, account: cleanName, invite: gated ? invite : undefined });
        this.firstSignIn(session, account.id, cleanName, enter);
      }));
      return;
    }

    // mode === "login"
    const account = db.findAccount(cleanName);
    // A bot account is never signed into (ADR-0031 d5): it gets the unknown name's reply, so nothing tells it is a bot.
    if (!account || account.is_bot) {
      // Same work and the same reply as a wrong password, so a name can't be probed by text or timing.
      if (!this.host.beginAuthWork(session)) return;
      this.host.passwords.burn(password, () => this.host.guarded(session, "auth:login", () => {
        this.host.endAuthWork(session);
        this.host.recordAuthFailure(session, cleanName, account ? "bot account" : "unknown account");
        session.sendError(LOGIN_FAILED);
      }));
      return;
    }

    // Vanilla refuses a duplicate before the password; checked again after it, as the check takes time. A lobby sign-in
    // (`enter: false`) enters nothing, so only an entry is checked (ADR-0024: the picker lists characters that are online).
    if (enter && this.refuseDuplicate(session, account.id, name.trim(), session.pickSlot, false, true)) return;

    if (!this.host.beginAuthWork(session)) return;
    this.host.passwords.verify(password, account.password, (ok, needsRehash) => this.host.guarded(session, "auth:login", () => {
      this.host.endAuthWork(session);
      if (!this.host.sessions.has(session.transport)) return;
      if (!ok) {
        this.host.recordAuthFailure(session, cleanName, "wrong password");
        session.sendError(LOGIN_FAILED);
        return;
      }
      // The password changed while the check ran (a change, recovery or reset elsewhere): the old one no longer signs in, and
      // that revoke has already run, so a token issued now would outlive it (s459 security review). Not a failure to count.
      if (db.findAccountById(account.id)?.password !== account.password) {
        session.sendError(LOGIN_FAILED);
        return;
      }
      this.host.authFailures.clear(this.host.pairKey(session, cleanName));
      // after the password, so the reply never tells a guesser that a name exists (and the ban is re-read after the hash)
      const banned = this.host.banTextFor(db, session, account.id);
      if (banned) {
        session.sendError(banned);
        return;
      }
      // Audit gap 3: a sysop's temporary password signs in until its time is up, and only to choose a new one.
      const temp = account.temp_password_until ?? null;
      if (temp && temp <= this.host.clock.isoNow()) {
        log("info", "auth_temp_password_expired", { ip: session.ip, account: account.account_name });
        session.sendError(TEMP_PASSWORD_EXPIRED);
        return;
      }
      // Not setAccountPassword: the rehash finishes after the code step opens, and must not kill its ticket.
      if (needsRehash) this.host.passwords.hash(password, (stored) => db.rehashAccountPassword(account.id, account.password, stored, temp));
      // email-code-signup: Required and no confirmed address (made before Required, or a sysop `mail remove`): the code step,
      // its ticket standing in for the password just checked. No session until the code is right.
      if (this.host.needsEmailCode(account.id)) return this.startSigninCode(session, account);
      this.finishSignIn(session, account.id, name.trim(), cleanName, enter);
    }));
  }

  /** "Keep me signed in" as this sign-in asked it (`auth`/`code`), read once: a later token on this socket never inherits it. */
  private takeKeep(session: Session): boolean {
    const keep = session.wantsKeep;
    session.wantsKeep = false;
    return keep;
  }

  /** A sign-in whose password (or, for a sign-in code, password then code) is right: the lobby, or the game. */
  private finishSignIn(session: Session, accountId: number, typedName: string, cleanName: string, enter: boolean): void {
    if (enter && this.refuseDuplicate(session, accountId, typedName)) return;
    this.noteSignIn(session, accountId);
    if (!enter) return this.host.tokens.toLobby(session, accountId, undefined, this.takeKeep(session));
    if (this.refuseMustChange(session, accountId)) return;
    if (this.refuseDeleting(session, accountId)) return;
    if (this.refusePrivacy(session, accountId)) return;
    this.host.tokens.issueSessionToken(session, accountId, undefined, this.takeKeep(session));
    this.host.account.enterAccount(session, accountId, cleanName);
  }

  /** A new account's first sign-in: its recovery code, then the lobby or the game. */
  private firstSignIn(session: Session, accountId: number, cleanName: string, enter: boolean): void {
    this.host.playerDb?.bans.recordLogin(accountId, session.ip, deviceLabel(session.userAgent)); // the first sign-in, for the console's history
    // The lobby closes the socket, so it waits for the code (shown only once its hash is stored).
    const keep = this.takeKeep(session);
    if (!enter) return this.host.issueRecoveryCode(session, accountId, () => this.host.tokens.toLobby(session, accountId, undefined, keep));
    this.host.issueRecoveryCode(session, accountId);
    this.host.tokens.issueSessionToken(session, accountId, undefined, keep);
    // A new account's first character goes in the first free slot, 1 (ADR-0024 §7). Through `enterAccount`, so the
    // sign-up meets every entry gate (maintenance-mode, chars-per-ip-limit) as a sign-in does.
    this.host.account.enterAccount(session, accountId, cleanName);
  }

  /** `mailCode` would send nothing to `email` from `ip` (mail not set up, or the address or IP limit is spent); records nothing. */
  private codeMailRefused(email: string, ip: string | null): boolean {
    if (!this.host.mailer?.configured) return true;
    return this.host.forgotByAddress.blocked(`verify-to:${email}`) || (ip !== null && (this.host.codeMailsByIp.blocked(`ip:${ipLimitKey(ip)}`)
      || this.host.mailsByAddressIp.blocked(mailPairKey(`verify-to:${email}`, ip))));
  }

  /** `codeSent`, then the socket closes: each code step is its own request (the phone may leave for its mail app). */
  private sendCodeStep(session: Session, purpose: "signup" | "signin", ticket: string, email: string | null, expiresAt: number | null): void {
    session.send({ type: "codeSent", purpose, ticket, email, expiresAt });
    session.closeSide = "server:lobby";
    session.transport.close(1000, "code");
  }

  private startSignupCode(session: Session, p: {
    name: string; password: string; invite: string | null; email: string; notices: boolean; privacyVersion: number; countIp: boolean;
    /** Counts a refusal here in the per-IP create window (the hash before it was spent; A1). */
    countRefusal?: () => void;
  }): void {
    const db = this.host.playerDb!;
    const { ticket, ticketHash } = this.host.tokens.newTicket();
    const sent = this.host.tokens.mailCode(p.email, "signup", `verify:ticket:${ticketHash}`, null, session.ip);
    if (!sent) {
      p.countRefusal?.();
      return session.sendError(MAIL_LIMITED);
    }
    const now = this.host.clock.now();
    db.emailCodes.addEmailCode({
      purpose: "signup", ticket_hash: ticketHash, account_id: null, email: p.email, code_hash: sent.hash, code_salt: sent.salt,
      created_at: now, code_expires_at: sent.expiresAt, expires_at: now + EMAIL_TICKET_TTL_MS, name: p.name, password: p.password,
      invite: p.invite, privacy_version: p.privacyVersion, notices: p.notices ? 1 : 0, ip: session.ip,
    });
    // An unexpired pending sign-up counts in the per-IP create window (it holds a name).
    if (p.countIp) this.host.creates.record(`ip:${ipLimitKey(session.ip)}`);
    log("info", "signup_code_sent", { ip: session.ip, account: p.name });
    this.sendCodeStep(session, "signup", ticket, p.email, sent.expiresAt);
  }

  private startSigninCode(session: Session, account: AccountRow): void {
    const db = this.host.playerDb!;
    const { ticket, ticketHash } = this.host.tokens.newTicket();
    const email = account.email ?? null;
    const sent = email ? this.host.tokens.mailCode(email, "signin", `verify:${account.id}`, account.id, session.ip) : null;
    if (email && !sent) return session.sendError(MAIL_LIMITED);
    const now = this.host.clock.now();
    db.emailCodes.addEmailCode({
      purpose: "signin", ticket_hash: ticketHash, account_id: account.id, email, code_hash: sent?.hash ?? null, code_salt: sent?.salt ?? null,
      created_at: now, code_expires_at: sent?.expiresAt ?? now, expires_at: now + EMAIL_TICKET_TTL_MS, name: null, password: null,
      invite: null, privacy_version: null, notices: 0, ip: session.ip,
    });
    log("info", "signin_code_step", { ip: session.ip, account: account.account_name, mailed: !!sent });
    this.sendCodeStep(session, "signin", ticket, email, sent?.expiresAt ?? null);
  }

  /** @internal net/server modules */
  /** `code`: the sign-up / sign-in code step (confirm, resend, address, cancel). Change codes go through `account`. */
  handleCode(session: Session, msg: Extract<ClientMessage, { type: "code" }>): void {
    const db = this.host.playerDb;
    if (!db) return session.sendError("The server cannot reach its saved data right now. Try again in a moment.");
    if (session.player || session.authPending) return session.sendError("You are already signed in.");
    // Every answer on this socket is a `codeAck` (or the sign-in itself), then the socket closes: the code step reads only those.
    const reply = (ok: boolean, text: string, dead = false): void => {
      session.send({ type: "codeAck", ok, text, ...(dead ? { dead: true as const } : {}) });
      session.closeSide = "server:lobby";
      session.transport.close(1000, "code");
    };
    if (!this.host.emailPackOn()) return reply(false, "Email is not turned on for this server.", true);
    if (this.host.tokenBlocked(session)) return reply(false, this.host.lockedOut(session, { token: true }));
    const now = this.host.clock.now();
    db.emailCodes.purgeEmailCodes(now);
    const ticket = String(msg.ticket ?? "");
    const row = ticket ? db.emailCodes.findEmailCode(sha256Hex(ticket)) : undefined;
    if (!row || row.purpose === "change") {
      this.host.recordTokenFailure(session, "code: unknown ticket");
      return reply(false, CODE_DEAD_TEXT, true);
    }
    const purpose = row.purpose;
    const enter = msg.enter !== false;
    switch (msg.action) {
      case "cancel":
        db.emailCodes.useEmailCode(row.id);
        return reply(true, "");
      case "resend":
      case "address": {
        let email = row.email;
        if (msg.action === "address") {
          if (purpose !== "signin") return reply(false, "Go back to change the address.");
          email = normalizeEmail(msg.email);
          if (!email) return reply(false, "Enter a valid email address.");
          if (this.host.addressTaken(email, row.account_id)) return reply(false, ADDRESS_TAKEN_TEXT);
        }
        if (!email) return reply(false, CODE_NO_ADDRESS);
        const limitKey = purpose === "signup" ? `verify:ticket:${row.ticket_hash}` : `verify:${row.account_id}`;
        const sent = this.host.tokens.mailCode(email, purpose, limitKey, row.account_id, session.ip);
        if (!sent) return reply(false, MAIL_LIMITED);
        db.emailCodes.rearmEmailCode(row.id, email, sent.hash, sent.salt, sent.expiresAt);
        return this.sendCodeStep(session, purpose, ticket, email, sent.expiresAt);
      }
      case "confirm": {
        const problem = this.host.tokens.codeProblem(row, msg.code);
        if (problem) {
          if (problem !== CODE_NO_ADDRESS) this.host.recordTokenFailure(session, `code ${purpose}: wrong code`);
          return reply(false, problem);
        }
        return purpose === "signup" ? this.confirmSignup(session, row, enter, reply) : this.confirmSignin(session, row, enter, reply);
      }
      default:
        return reply(false, "Unknown code step.");
    }
  }

  /** A sign-up's right code: the account, with its address already confirmed, then the normal first sign-in. */
  private confirmSignup(session: Session, row: EmailCodeRow, enter: boolean, reply: (ok: boolean, text: string, dead?: boolean) => void): void {
    const db = this.host.playerDb!;
    const name = row.name ?? "";
    // A refusal that ends the sign-up drops its pending row (the name is free again at once).
    const end = (text: string): void => {
      db.emailCodes.useEmailCode(row.id);
      reply(false, text, true);
    };
    const banned = this.host.banTextFor(db, session, null);
    if (banned) return end(banned);
    if (db.findAccount(name)) return end(NAME_TAKEN);
    if (row.email && this.host.addressTaken(row.email, null)) return end(ADDRESS_TAKEN_TEXT);
    if (!db.emailCodes.useEmailCode(row.id)) return reply(false, CODE_DEAD_TEXT, true);
    const account = db.createAccountConfirmed(name, row.password ?? "", row.invite, row.email);
    if (!account) return reply(false, row.invite ? INVITE_INVALID : NAME_TAKEN, true);
    db.setPrivacyAccepted(account.id, row.privacy_version ?? this.host.noticeVersion());
    if (row.notices) db.setEmailNotices(account.id, true);
    log("info", "account_created", { ip: session.ip, account: name, invite: row.invite ?? undefined, email: "confirmed" });
    this.firstSignIn(session, account.id, name, enter);
  }

  /** A sign-in's right code: the address is confirmed (the one on file, or the one typed at the step), then the sign-in ends. */
  private confirmSignin(session: Session, row: EmailCodeRow, enter: boolean, reply: (ok: boolean, text: string, dead?: boolean) => void): void {
    const db = this.host.playerDb!;
    const account = row.account_id === null ? undefined : db.findAccountById(row.account_id);
    if (!account || account.is_bot || !row.email) return reply(false, CODE_DEAD_TEXT, true); // a bot: ADR-0031 d5
    const banned = this.host.banTextFor(db, session, account.id);
    if (banned) return reply(false, banned, true);
    const temp = account.temp_password_until ?? null;
    if (temp && temp <= this.host.clock.isoNow()) {
      db.emailCodes.useEmailCode(row.id);
      return reply(false, TEMP_PASSWORD_EXPIRED, true);
    }
    if (this.host.addressTaken(row.email, account.id)) return reply(false, ADDRESS_TAKEN_TEXT);
    // Before the code is spent: a duplicate's probe re-runs this whole step.
    if (enter && this.refuseDuplicate(session, account.id, account.account_name)) return;
    if (!db.emailCodes.useEmailCode(row.id)) return reply(false, CODE_DEAD_TEXT, true);
    db.setConfirmedEmail(account.id, row.email);
    log("info", "account_email_confirmed", { account: account.account_name, via: "signin" });
    this.finishSignIn(session, account.id, account.account_name, account.account_name, enter);
  }

  /** @internal net/server modules */
  /** SYS-platform-beta/session-token: reconnect on a token instead of the password. A token is single-use. */
  handleResume(session: Session, name: string, token: string, enter = true): void {
    session.wantsKeep = false; // a resume never earns a grant (security review s523)
    if (session.player) {
      session.sendError("You are already signed in.");
      return;
    }
    if (session.authPending) {
      session.sendError("Sign-in already in progress.");
      return;
    }
    if (!this.host.playerDb) {
      session.sendError("The server cannot reach its saved data right now. Try again in a moment.");
      return;
    }
    const cleanName = name.trim().slice(0, 20);
    if (this.host.tokenBlocked(session)) {
      session.sendError(this.host.lockedOut(session, { token: true }));
      return;
    }
    const hash = sha256(token);
    let row = token ? this.host.playerDb.sessions.findSessionToken(hash) : undefined;
    // SYS-platform-beta/ws-resume-token-spent-race: the token a lost `session` reply replaced, retried in its window.
    let unusedSuccessor: string | null = null;
    if (!row && token) {
      const spent = this.host.spentTokens.get(hash);
      if (spent && this.host.clock.now() - spent.at <= RESUME_RETRY_GRACE_MS && this.host.playerDb.sessions.findSessionToken(spent.successor)) {
        // Only the race it exists for (s462 security review): the link that was handed the successor is gone or held (its
        // reply may never have arrived), and the retry comes from the same network. Anything else may be a replay.
        const holder = spent.issuedTo;
        const holderLive = this.host.sessions.get(holder.transport) === holder && holder.heldTicks === null && holder.transport.isOpen;
        if (!holderLive && spent.net === ipLimitKey(session.ip)) {
          row = spent.row;
          unusedSuccessor = spent.successor;
        } else {
          log("warn", "resume_spent_token_refused", { ip: session.ip, holderLive });
        }
      }
    }
    const account = cleanName ? this.host.playerDb.findAccount(cleanName) : undefined;
    if (!row || !account || row.account_id !== account.id || row.expires_at <= this.host.clock.now()) {
      if (row && row.expires_at <= this.host.clock.now()) this.host.playerDb.sessions.deleteSessionToken(hash);
      this.host.recordTokenFailure(session, row ? "token expired or mismatched" : "unknown token");
      session.sendExpired(this.host.expiredText(this.host.playerDb, hash));
      return;
    }
    const banned = this.host.banTextFor(this.host.playerDb, session, account.id);
    if (banned) {
      session.sendExpired(banned);
      return;
    }
    if (this.host.needsEmailCode(account.id)) return session.sendExpired(CODE_SIGN_IN_AGAIN);
    if (enter && this.refuseDuplicate(session, account.id, cleanName)) return;
    if (enter && this.refuseMustChange(session, account.id)) return;
    if (enter && this.refuseDeleting(session, account.id)) return;
    if (enter && this.refusePrivacy(session, account.id)) return;
    this.host.playerDb.sessions.deleteSessionToken(hash);
    if (unusedSuccessor !== null) {
      this.host.playerDb.sessions.deleteSessionToken(unusedSuccessor);
      this.host.spentTokens.delete(hash);
      log("info", "resume_spent_token_retry", { account: account.account_name, ip: session.ip });
    }
    // A retry's own reply is not covered again: one retry per spent token (a lost second reply means signing in).
    const spent = unusedSuccessor === null ? { hash, row } : undefined;
    this.noteSignIn(session, account.id);
    // SYS-platform-beta/ws-drop-diagnostics: the client's note of the drop this resume follows, logged once the token checks out.
    if (session.dropReport) {
      log("info", "client_drop", { account: account.account_name, ip: session.ip, ...session.dropReport });
      session.dropReport = null;
    }
    if (row.device_id) session.device = { id: row.device_id, label: row.device_label, createdAt: row.device_created_at ?? row.created_at };
    if (!enter) return this.host.tokens.toLobby(session, account.id, spent);
    this.host.tokens.issueSessionToken(session, account.id, spent);
    session.viaResume = true;
    this.host.account.enterAccount(session, account.id, account.account_name);
  }

  /** Entering a character is refused while the password is a sysop's temporary one (audit gap 3; the picker says so). */
  private refuseMustChange(session: Session, accountId: number): boolean {
    if (!this.host.playerDb?.findAccountById(accountId)?.temp_password_until) return false;
    session.sendError(MUST_CHANGE_PASSWORD, true);
    return true;
  }

  /** Entering a character is refused while the account waits out its deletion grace (the picker offers Cancel). */
  private refuseDeleting(session: Session, accountId: number): boolean {
    const due = this.host.playerDb?.pendingDeletions().find((d) => d.id === accountId)?.deleting_at;
    if (!due) return false;
    session.sendError(`This account will be deleted on ${graceDate(due)}. To play, press Cancel Deletion on the character list.`, true);
    return true;
  }

  /** privacy-story: entering is refused until the account accepts the current privacy notice (the picker asks once). */
  private refusePrivacy(session: Session, accountId: number): boolean {
    if (!this.host.privacyRequired(accountId)) return false;
    session.sendError(PRIVACY_REQUIRED_TEXT, true);
    return true;
  }

  /** @internal net/server modules */
  /**
   * Run `proceed` for a message once its Turnstile token checks out; at once when the option is off or does not cover this
   * action. The server verifies every token itself (platform/turnstile.ts). A refusal is a plain `error`; an outage on a
   * fail-open action is logged and counted, never with the token or the secret.
   */
  withTurnstile(
    session: Session, action: TurnstileAction, msg: { turnstileToken?: unknown; turnstileUnavailable?: unknown }, proceed: () => void,
  ): void {
    const ts = this.host.turnstileLive();
    // A2: the account-wide lock challenges a device it would otherwise refuse, whatever the Turnstile level covers. The check
    // never fails open here, and the widget's reply shows the client it must run the check (`challenge`).
    const force = action === "login" && this.accountChallenge(session, (msg as { name?: unknown }).name);
    if (force && typeof msg.turnstileToken !== "string") {
      log("warn", "auth_challenge", { ip: session.ip, action });
      return session.send({ type: "error", text: ACCOUNT_CHALLENGE_TEXT, challenge: true });
    }
    if (!ts || (!force && !coveredBy(ts.when, action))) return proceed();
    // Every-visit: the widget runs once per page load; a recent passed check from this address covers the rest of its resumes.
    // edge-restart-turnstile-resume: so does a socket the edge held through a restart, signed in on the engine before this one
    // (`open` held: true): the same page load, whose pass that engine kept in memory (turnstilePass does not survive it).
    // `held` is sent only for a socket that finished signing in (the edge knew its account), and covers one resume per socket.
    const heldPass = session.transport.held === true && !this.host.heldPassUsed.has(session);
    if (action === "resume" && !msg.turnstileToken && msg.turnstileUnavailable !== true
      && (heldPass || (this.host.turnstilePass.get(ipLimitKey(session.ip)) ?? 0) > this.host.clock.now())) {
      if (heldPass) this.host.heldPassUsed.add(session);
      return proceed();
    }
    if (this.host.turnstileBusy.has(session)) return session.sendError("Sign-in already in progress.");
    this.host.turnstileBusy.add(session);
    void checkTurnstile(ts.cfg, action, { token: msg.turnstileToken, unavailable: msg.turnstileUnavailable, ip: session.ip }).then((d) => {
      this.host.turnstileBusy.delete(session);
      if (!session.transport.isOpen) return;
      if (!d.ok) {
        // wrongHost: the pass was solved on another hostname than CLIENT_ORIGIN's (a key shared with another site, or a
        // CLIENT_ORIGIN that no longer matches the real address).
        log("warn", "turnstile_refused", { ip: session.ip, action, ...(d.wrongHost ? { wrongHost: true } : {}) });
        return force ? session.send({ type: "error", text: d.message, challenge: true }) : session.sendError(d.message);
      }
      if (force && d.failedOpen) {
        log("warn", "auth_challenge_unreachable", { ip: session.ip, action });
        return session.send({ type: "error", text: ACCOUNT_CHALLENGE_TEXT, challenge: true });
      }
      if (force) session.challengePassed = true;
      if (!d.failedOpen) {
        const now = this.host.clock.now();
        if (this.host.turnstilePass.size > 1000) for (const [ip, until] of this.host.turnstilePass) if (until <= now) this.host.turnstilePass.delete(ip);
        this.host.turnstilePass.set(ipLimitKey(session.ip), now + TURNSTILE_PASS_MS);
      } else {
        this.host.turnstileFailedOpen++;
        this.host.playerDb?.settings.setServerSetting(TURNSTILE_FAILED_OPEN_KEY, String(this.host.turnstileFailedOpen));
        log("warn", "turnstile_unreachable", { ip: session.ip, action, letThrough: true });
      }
      this.host.guarded(session, `message:${action}`, proceed);
    });
  }
}
