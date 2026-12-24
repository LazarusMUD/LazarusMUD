/**
 * Account helpers the flows share: ban and revoke texts, the email pack's questions, account mail, recovery codes, erasing an account.
 * Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split); state other parts use stays on GameServer
 * (`this.x` became `this.host.x`).
 */
import { log, logError } from "@lazarus/protocol/log";
import type { RequestAnsweredMessage } from "@lazarus/protocol/messages";
import { CLOSED_TRANSPORT } from "@lazarus/protocol/transports/sessionTransport";
import { type AccountRow, type BugReportRow, ERASE_MAX_TRIES, type PlayerDatabase, type PlayerRow } from "../../data/database.js";
import type { Subsystem } from "../../loop.js";
import { BAN_APPEAL_KEY, banText, REVOKE_TEXT } from "../../platform/bans.js";
import { bugReplyMail, deletionMail, type EmailMode, emailMode, onePerAddressOn, packOn } from "../../platform/emailPack.js";
import type { MailMessage } from "../../platform/mailer.js";
import type { OutboxKind } from "../../platform/outbox.js";
import { idleDay, idleStep, privacySettings } from "../../platform/privacy.js";
import { rehydratePlayer } from "../../player/factory.js";
import { newRecoveryCode, normalizeRecoveryCode } from "../accountSettings.js";
import { Session } from "../session.js";
import { KICKED_TEXT } from "./shared.js";
import type { GameServer } from "../server.js";

const SESSION_EXPIRED = "Session expired. Please sign in again.";

/** The GameServer members AccountHelpers reaches (state stays on GameServer). */
export type AccountHelpersHost = Pick<GameServer,
  | "banAppeal"
  | "clock"
  | "deleteSavedCharacter"
  | "emailModeNow"
  | "emailPackOn"
  | "eraseAccount"
  | "executePlayerDeath"
  | "gameData"
  | "gameName"
  | "guarded"
  | "hangUpSession"
  | "mailAccount"
  | "mailer"
  | "notifyRequestAnswered"
  | "outbox"
  | "passwords"
  | "pendingChange"
  | "playerDb"
  | "rng"
  | "sessions"
  | "sessionsOfAccount"
  | "world"
>;

// cap: safety a client's Notices keeps 20 (NOTICES_MAX), so a longer list is not one of ours; the rest stays unseen
const SEEN_MARKS_MAX = 100;

/** The name of one answer (`RequestAnsweredMessage.mark`): what was answered, and when. */
export const answerMark = (kind: "bug" | undefined, id: number, at: string): string => `${kind ?? "request"}:${id}:${at}`;

const parseMark = (mark: string): { bug: boolean; id: number; at: string } | null => {
  const m = /^(bug|request):(\d{1,15}):([0-9TZ:.-]{1,40})$/.exec(mark);
  return m ? { bug: m[1] === "bug", id: Number(m[2]), at: m[3]! } : null;
};

export class AccountHelpers {
  constructor(private readonly host: AccountHelpersHost) {}

  /**
   * The player's ban text when the account is banned or the session's address is (admin-connections-tab), else
   * undefined. Audit gap 15: the account ban wins; the text names the kind, the end, the reason when the sysop chose
   * to show it, and the sysop's appeal line.
   */
  banTextFor(db: PlayerDatabase, session: Session, accountId: number | null): string | undefined {
    const account = accountId === null ? undefined : db.bans.accountBan(accountId);
    if (account) return banText("account", account, this.host.banAppeal(db));
    const address = db.bans.ipBan(session.ip);
    return address ? banText("address", address, this.host.banAppeal(db)) : undefined;
  }

  /** The sysop's appeal line for ban texts ("" = none). */
  banAppeal(db: PlayerDatabase): string {
    return db.settings.serverSettings()[BAN_APPEAL_KEY] ?? "";
  }

  /**
   * Audit gap 8: a stale or revoked remembered sign-in says why when it was revoked with a reason. Keyed by the token the
   * device holds, never by the account name it sends, so nobody learns another account's state.
   */
  expiredText(db: PlayerDatabase, tokenHash: string): string {
    const r = db.sessions.revocation(tokenHash);
    if (!r) return SESSION_EXPIRED;
    if (r.reason === "banned") {
      const ban = db.bans.accountBan(r.accountId);
      return ban ? banText("account", ban, this.host.banAppeal(db)) : SESSION_EXPIRED;
    }
    return (REVOKE_TEXT as Record<string, string>)[r.reason] ?? SESSION_EXPIRED;
  }

  /** The deleting death of a character not in the game: loaded into a socketless session that hears nothing, then REROLL's death. */
  deleteSavedCharacter(row: PlayerRow, accountId: number, accountName: string): void {
    const ghost = new Session(CLOSED_TRANSPORT);
    ghost.accountId = accountId;
    ghost.accountName = accountName;
    const player = rehydratePlayer(this.host.gameData, row, [], this.host.rng, undefined, this.host.world.gangs);
    player.forcedPermadeath = true;
    ghost.player = player;
    this.host.executePlayerDeath(ghost, "suicide");
    ghost.creation = { step: "none" };
  }

  // --- SYS-platform-beta/account-settings + player-requests (mmud/docs/ideas/account-settings.md §2-3, wire contract §7) ---

  /**
   * A fresh recovery code: stored hashed (like a password), shown once. The old one is void as soon as the hash lands. The
   * code is shown only after its hash is stored (audit gap 12), and `then` runs after that (a close must wait for it).
   */
  issueRecoveryCode(session: Session, accountId: number, then?: () => void): void {
    const code = newRecoveryCode();
    this.host.passwords.hash(normalizeRecoveryCode(code), (stored) => this.host.guarded(session, "auth:recoveryCode", () => {
      // Gone before the hash landed: store nothing, so the old code (if any) still works rather than one nobody saw.
      if (!this.host.sessions.has(session.transport)) return;
      this.host.playerDb?.setRecoveryHash(accountId, stored);
      session.send({ type: "recoveryCode", code });
      then?.();
    }));
  }

  /**
   * s298: tell each live game session of the account that a request (or bug report) was closed, with or without a reply,
   * or (audit gap 21) reopened; returns how many were told.
   */
  notifyRequestAnswered(db: PlayerDatabase, accountId: number, id: number, outcome: RequestAnsweredMessage["outcome"], kind?: "bug"): number {
    const unread = db.requests.unseenRequestReplies(accountId);
    const closedAt = outcome === "reopened" ? null : (kind ? db.bugs.getBugReport(id) : db.requests.getPlayerRequest(id))?.closed_at;
    const mark = answerMark(kind, id, closedAt ?? this.host.clock.isoNow());
    let told = 0;
    for (const s of this.host.sessionsOfAccount(accountId)) {
      if (!s.player) continue;
      s.send({ type: "requestAnswered", id, unread, ...(kind ? { kind } : {}), outcome, mark });
      told++;
    }
    return told;
  }

  /** On entering the game: one notice for each answer not seen yet, oldest first, so a clear covers only what was shown. */
  sendUnseenAnswers(db: PlayerDatabase, session: Session, accountId: number): void {
    const unread = db.requests.unseenRequestReplies(accountId);
    if (unread === 0) return;
    const unseen = [
      ...db.requests.listPlayerRequests({ accountId }).filter((r) => r.status === "closed").map((r) => ({ ...r, kind: undefined })),
      ...db.bugs.listBugReports({ accountId }).map((r) => ({ ...r, kind: "bug" as const })),
    ].flatMap((r) => (r.closed_at && r.reply_seen_at === null ? [{ id: r.id, kind: r.kind, reply: r.reply, at: r.closed_at }] : []))
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    for (const r of unseen) {
      session.send({ type: "requestAnswered", id: r.id, unread, ...(r.kind ? { kind: r.kind } : {}),
        outcome: r.reply ? "answered" : "closed", mark: answerMark(r.kind, r.id, r.at) });
    }
  }

  /**
   * SYS-platform-beta/request-notices-clear-everywhere: the player has seen these answers (null = all: My Requests was
   * opened). Marks them seen and tells every character of the account in the game, the one that cleared them included.
   */
  answersSeen(db: PlayerDatabase, accountId: number, sent: readonly string[] | null): void {
    const marks = sent?.slice(0, SEEN_MARKS_MAX).filter((m) => parseMark(m) !== null);
    if (marks) db.requests.markAnswersSeen(accountId, marks.map((m) => parseMark(m)!));
    else db.requests.markRequestRepliesSeen(accountId);
    const unread = db.requests.unseenRequestReplies(accountId);
    for (const s of this.host.sessionsOfAccount(accountId)) {
      if (s.player) s.send({ type: "requestsSeen", ...(marks ? { marks } : {}), unread });
    }
  }

  /**
   * bug-report-lifecycle (audit gap 28, owner s309: like a request reply): the reporter's live sessions, then a mail to a
   * confirmed address. Returns the result parts.
   */
  async tellBugReporter(db: PlayerDatabase, row: BugReportRow, reply: string): Promise<string[]> {
    if (row.account_id === null) return ["no reporter account"];
    const parts: string[] = [];
    const told = this.host.notifyRequestAnswered(db, row.account_id, row.id, reply ? "answered" : "closed", "bug");
    parts.push(`told ${told} session${told === 1 ? "" : "s"}`);
    const acct = db.accountName(row.account_id);
    const account = acct === undefined ? undefined : db.findAccount(acct);
    if (!this.host.emailPackOn()) parts.push("not mailed (email is off)");
    else if (!account?.email || !account.email_verified_at) parts.push("not mailed (no confirmed address)");
    else {
      const r = await this.host.outbox!.send("reply", bugReplyMail(account.email, { id: row.id, reply, asked: row.text }, this.host.gameName()),
        { accountId: account.id });
      parts.push(r.ok ? "mailed" : `mail failed (${r.error})${r.willRetry ? ", will try again (see Mail problems)" : ""}`);
    }
    return parts;
  }

  // --- SYS-platform-beta/email-pack (mmud/docs/ideas/email-pack.md §5) ---

  /** The pack is live: its switch is on and mail is configured. Read per request, so a console toggle applies at once. */
  emailPackOn(): boolean {
    return !!this.host.playerDb && packOn(this.host.playerDb, this.host.mailer);
  }

  /**
   * SYS-platform-beta/one-account-per-email: the rule is on and another account has this address confirmed. Checked at
   * sign-up, set-address and confirm; addresses already shared when the switch went on stay (the console lists them).
   */
  addressTaken(email: string, accountId: number | null): boolean {
    const db = this.host.playerDb;
    return !!db && onePerAddressOn(db, this.host.mailer) && db.emailConfirmedElsewhere(email, accountId);
  }

  /** SYS-platform-beta/email-mode-choice: off, optional, or required, as players get it now. */
  emailModeNow(): EmailMode {
    return this.host.playerDb ? emailMode(this.host.playerDb, this.host.mailer) : "off";
  }

  /**
   * SYS-platform-beta/email-code-signup (owner s408): email is Required and the account has no confirmed address, so its
   * next sign-in goes by way of the code step. Read per request, so it applies to every account at its next sign-in, and
   * never while mail is not set up (`emailModeNow` is then off).
   */
  needsEmailCode(accountId: number): boolean {
    if (this.host.emailModeNow() !== "required") return false;
    const a = this.host.playerDb?.findAccountById(accountId);
    return !!a && !(a.email && a.email_verified_at);
  }

  /** The game's name in mails (s299). */
  gameName(): string {
    return this.host.mailer?.name ?? "the game";
  }

  /** After `session`, pack on only: the account's own address, whether it is verified, the notices opt-in. */
  sendEmailStatus(session: Session, accountId: number): void {
    if (!this.host.emailPackOn()) return;
    const a = this.host.playerDb!.findAccountById(accountId);
    if (!a) return;
    session.send({ type: "emailStatus", address: a.email ?? null, verified: !!a.email_verified_at, notices: a.email_notices === 1,
      required: this.host.emailModeNow() === "required", pending: this.host.pendingChange(accountId) });
  }

  /** s302: a security notice to the account's confirmed address, only while the email pack is on (its links exist then). */
  mailAccount(account: AccountRow | undefined, make: (to: string, name: string, game: string) => MailMessage, kind: OutboxKind): void {
    if (!account?.email || !account.email_verified_at || !this.host.emailPackOn()) return;
    void this.host.outbox!.send(kind, make(account.email, account.account_name, this.host.gameName()), { accountId: account.id });
  }

  /** The account's address change waiting on its code, for the Account panel. */
  pendingChange(accountId: number): { address: string; expiresAt: number } | null {
    const row = this.host.playerDb?.emailCodes.pendingEmailChange(accountId, this.host.clock.now());
    return row?.email ? { address: row.email, expiresAt: row.code_expires_at } : null;
  }

  /**
   * The self-serve delete's erase (account-settings.md §2; owner 2026-11-05: account delete = REROLL). Each character runs the
   * picker's REROLL delete (items and coins drop where it stands), then the account goes as the admin `delete-account` does.
   */
  eraseAccount(db: PlayerDatabase, accountId: number, idle = false): boolean {
    const name = db.accountName(accountId);
    if (name === undefined) return false;
    const before = db.findAccountById(accountId); // its confirmed address hears about the erase (audit gap 17)
    for (const s of this.host.sessionsOfAccount(accountId)) this.host.hangUpSession(s, KICKED_TEXT, "server:erase", true);
    for (const slot of db.listSlots(accountId)) {
      const row = slot.player_id !== null ? db.loadById(slot.player_id) : undefined;
      if (row) this.host.deleteSavedCharacter(row, accountId, name);
      this.host.world.retainedExp.delete(slot.user_id);
    }
    db.sessions.deleteAccountSessions(accountId);
    log("info", "account_erased", { account: name });
    const gone = db.deleteAccountCompletely(accountId);
    db.outbox.purgeOutbox(0, accountId); // its waiting or failed mail goes with it; only the erased notice below is left
    if (gone) this.host.mailAccount(before, (to, n, game) => deletionMail(to, n, { kind: "erased", idle }, game), "deletion");
    return gone;
  }

  /** The host pass that erases accounts whose deletion grace is over (every 5 minutes; the time is host pacing, ADR-0015). */
  createAccountErasureSubsystem(intervalSeconds = 300): Subsystem {
    return {
      name: "account-erasure",
      cadence: intervalSeconds,
      update: () => {
        const db = this.host.playerDb;
        if (!db) return;
        for (const due of db.pendingDeletions(this.host.clock.isoNow())) {
          // deletion-cleanup (audit gap 18): a failing erase stops at ERASE_MAX_TRIES; the console shows it, Erase now retries
          if (due.erase_failures >= ERASE_MAX_TRIES) continue;
          try {
            this.host.eraseAccount(db, due.id);
          } catch (err) {
            logError("account_erase_failed", err, { account: due.account_name });
            db.noteEraseFailure(due.id, err instanceof Error ? err.message : String(err));
          }
        }
        this.idleErasePass(db);
      },
    };
  }

  /**
   * privacy-story (owner s322/s323): warn idle accounts 30, 7 and 1 day ahead, then erase them. Only while the setting is on
   * AND the email pack is live, and only accounts with a verified address; off clears every warned erase, so turning it on
   * again starts with fresh warnings.
   */
  private idleErasePass(db: PlayerDatabase): void {
    const years = privacySettings(db).idleYears;
    if (years === 0 || !this.host.emailPackOn()) {
      db.clearIdleErases(true);
      return;
    }
    db.clearIdleErases(false);
    const now = new Date(this.host.clock.now());
    for (const a of db.idleCandidates()) {
      const step = idleStep({ lastActive: a.lastActive, idleEraseAt: a.idle_erase_at, warned: a.idle_warned }, years, now);
      if (step.kind === "none") continue;
      if (this.host.sessionsOfAccount(a.id).length > 0) continue; // playing now: the sign-in already reset it, or will
      const account = db.findAccountById(a.id);
      if (!account) continue;
      if (step.kind === "warn") {
        db.setIdleWarned(a.id, step.eraseAt, step.stage);
        log("info", "account_idle_warned", { account: a.account_name, stage: step.stage, eraseAt: step.eraseAt });
        this.host.mailAccount(account, (to, n, game) => deletionMail(to, n, { kind: "idle", on: idleDay(step.eraseAt), years }, game), "deletion");
        continue;
      }
      try {
        log("info", "account_idle_erase", { account: a.account_name, lastActive: a.lastActive });
        this.host.eraseAccount(db, a.id, true);
      } catch (err) {
        logError("account_erase_failed", err, { account: a.account_name, idle: true });
      }
    }
  }
}
