/**
 * Account screens: entering the account, the character list, character delete, account settings and recovery.
 * Moved verbatim from net/server.ts (SYS-platform-beta/server-ts-split); state stays on GameServer, reached through
 * `AccountHost` (`this.x` became `this.host.x`).
 */
import { type AccountRow, PlayerDatabase, type PlayerRow, type SessionTokenRow, slotWorn } from "../../data/database.js";
import { Session } from "../session.js";
import { limitKey as ipLimitKey } from "@lazarus/protocol/limitKey";
import { gameFullText } from "../creation.js";
import { rehydratePlayer } from "../../player/factory.js";
import { recastOnPlayer } from "../../quests/host.js";
import { sysopOptions, tournamentOn } from "../../data/sysopOptions.js";
import { loadChatRules } from "./ignore.js";
import { CODE_SIGN_IN_AGAIN, EMAIL_ACTIONS, NO_FREE_SLOT_TEXT, s16, sha256, stripControlChars, suicideWord } from "./shared.js";
import { tellGame } from "../lifecycle.js";
import { givenName } from "../../player/names.js";
import { avatarsOn } from "../../platform/avatarsFolder.js";
import type { AccountMessage, CharacterSummary } from "@lazarus/protocol/messages";
import { parseCosmetics } from "../../player/avatarCosmetics.js";
import { gearField, wornGear } from "../../player/avatarGear.js";
import { ARENA_ROOM_TYPE } from "../../types/common.js";
import { arenaSafeIn } from "../../world/hangup.js";
import { log } from "@lazarus/protocol/log";
import type { ContentReconcileChange } from "../../player/contentReconcile.js";
import { DELETE_GRACE_MS, graceDate, isoUtc, newPasswordProblem, normalizeRecoveryCode } from "../accountSettings.js";
import { deletionMail, type EmailMode, recoveryUsedMail } from "../../platform/emailPack.js";
import { parseReport } from "../../offline/offlineReport.js";
import type { OfflineCard, OfflineReport } from "@lazarus/protocol/offlineCard";
import type { SessionTransport } from "@lazarus/protocol/transports/sessionTransport";
import type { Clock, Rng } from "../../util/rng.js";
import type { PasswordHasher } from "../../platform/passwords.js";
import { KeepGrants } from "../../platform/deviceLogin.js";
import { KeptParties } from "../restartParties.js";
import { worldAnchors } from "../../data/worldData.js";
import { KeptSessionStarts } from "../restartSessions.js";
import { WindowCounter } from "@lazarus/protocol/rateLimit";
import type { WorldState } from "../../world/state.js";
import type { GameData } from "../../types/templates.js";
import { REVOKE_TEXT } from "../../platform/bans.js";
import type { MailMessage } from "../../platform/mailer.js";
import type { OutboxKind } from "../../platform/outbox.js";
import type { CommandResidue } from "../../commands/colors.js";
import type { CommandContext } from "../../commands/dispatch.js";
import type { Player } from "../../types/player.js";
import type { PartyIo } from "../../commands/party.js";
import type { EmailFlow } from "./email.js";
import type { Handover } from "./handover.js";
import type { AuthFlow } from "./auth.js";
import { dllLine } from "../../originals/text.js";
import type { Maintenance } from "./maintenance.js";
import type { LiveEvents } from "./events.js";
import type { SessionTokens } from "./tokens.js";
import type { PreAuth } from "./preAuth.js";

/** The GameServer members AccountFlow reaches (state stays on GameServer). */
export interface AccountHost {
  sessions: Map<SessionTransport, Session>;
  playerSessions: Map<number, Session>;
  playerDb: PlayerDatabase | null;
  rng: Rng;
  passwords: PasswordHasher;
  passwordMin: number;
  clock: Clock;
  readonly keepGrants: KeepGrants;
  keptParties: KeptParties | null;
  keptStarts: KeptSessionStarts | null;
  authFailures: WindowCounter;
  accountFailures: WindowCounter;
  world: WorldState;
  gameData: GameData;
  sessionsOfAccount(accountId: number): Session[];
  sendUnseenAnswers(db: PlayerDatabase, session: Session, accountId: number): void;
  answersSeen(db: PlayerDatabase, accountId: number, sent: readonly string[] | null): void;
  hangUpRevoked(accountId: number, reason: keyof typeof REVOKE_TEXT, except: Session, revoked?: (s: Session) => boolean): void;
  maint: Maintenance;
  events: LiveEvents;
  banTextFor(db: PlayerDatabase, session: Session, accountId: number | null): string | undefined;
  expiredText(db: PlayerDatabase, tokenHash: string): string;
  updateSessionSpLabel(session: Session): void;
  guarded(session: Session, event: string, fn: () => void): void;
  verifySuicidePassword(word: string, line: string, stored: string, done: (ok: boolean) => void): void;
  authBlocked(session: Session, accountName: string, accountWide?: boolean): boolean;
  beginAuthWork(session: Session): boolean;
  endAuthWork(session: Session): void;
  pairKey(session: Session, accountName: string): string;
  recordTokenFailure(session: Session, reason: string): void;
  tokenBlocked(session: Session): boolean;
  lockedOut(session: Session, which: { name?: string; token?: boolean; accountWide?: boolean }): string;
  recordAuthFailure(session: Session, accountName: string | null, reason: string): void;
  gameFull(except?: Session): boolean;
  tokens: SessionTokens;
  deleteSavedCharacter(row: PlayerRow, accountId: number, accountName: string): void;
  issueRecoveryCode(session: Session, accountId: number, then?: () => void): void;
  noticeVersion(): number;
  privacyRequired(accountId: number): number | undefined;
  emailPackOn(): boolean;
  emailModeNow(): EmailMode;
  needsEmailCode(accountId: number): boolean;
  sendEmailStatus(session: Session, accountId: number): void;
  mailAccount(account: AccountRow | undefined, make: (to: string, name: string, game: string) => MailMessage, kind: OutboxKind): void;
  pendingChange(accountId: number): { address: string; expiresAt: number } | null;
  commandContext(session: Session, args: string, residue?: CommandResidue): CommandContext;
  execLook(session: Session): void;
  sendCreationStart(session: Session): void;
  preAuth: PreAuth;
  onDisconnect(session: Session): void;
  partyIo(): PartyIo;
  readonly email: EmailFlow;
  readonly handover: Handover;
  readonly auth: AuthFlow;
}

export class AccountFlow {
  constructor(private readonly host: AccountHost) {}

  /**
   * A password change ends every kept sign-in, this device's too: its cookie may be the copy that leaked, and a device id
   * can't prove which browser holds which chain (security review s523). When this device had one, call the returned function
   * after the sweep: it issues a fresh one-time grant (the password was just checked), and the client binds it as a new cookie.
   */
  private keptRegrant(db: PlayerDatabase, accountId: number, row: SessionTokenRow): () => { keepGrant?: string } {
    const device = row.device_id;
    const now = this.host.clock.now();
    const had = device !== null && db.sessions.listDeviceLogins(accountId, now).some((d) => d.device_id === device);
    if (!had || device === null) return () => ({});
    const keepDevice = { id: device, label: row.device_label, createdAt: row.device_created_at ?? row.created_at };
    return () => ({ keepGrant: this.host.keepGrants.issue(accountId, keepDevice, this.host.clock.now()) });
  }

  /** @internal net/server modules */
  /** A verified account enters: its character, or the creation wizard when it has none yet. */
  enterAccount(session: Session, accountId: number, cleanName: string): void {
    session.accountId = accountId;
    session.accountName = cleanName;
    session.syncOriginals(); // client-matchers-from-server: signed in, so the client text set (before any game line)
    // SYS-platform-beta/maintenance-mode: closed, entering (a character, a held one, the wizard) is refused; the token stays good.
    const closed = this.host.maint.maintenanceRefusal(cleanName);
    if (closed !== null) return session.sendError(closed, true);

    // SYS-platform-beta/account-characters-model: the picker's slot, or the first character; an empty slot opens the wizard there.
    const db = this.host.playerDb!;
    const slots = db.listSlots(accountId);
    const want = session.pickSlot;
    session.pickSlot = null;
    const target = want === null ? slots.find((r) => r.player_id !== null) : slots.find((r) => r.slot === want);

    // The picked character held by the reconnect grace is re-attached. With no pick, or with the account at its CHARSONLINE cap,
    // any held character is (the one-character behaviour: a login takes over the held session).
    const held = this.heldSessionOf(accountId, want === null ? null : (target?.player_id ?? -1))
      ?? (want === null || this.atOnlineCap(accountId, session) ? this.heldSessionOf(accountId) : undefined);
    const entering = held?.player?.id ?? target?.player_id ?? null;
    if (entering !== null && this.offlineCardFirst(session, accountId, entering, slots)) return;
    // chars-per-ip-limit: a takeover that brings a character onto this address (an offline run, or one held from another
    // address) is one more here; a reconnect from the same address adds none.
    if (held && (held.offline || ipLimitKey(held.ip) !== ipLimitKey(session.ip))) {
      const moved = this.perIpRefusal(session);
      if (moved !== null) return session.sendError(moved, true);
    }
    if (held) return this.host.handover.takeOverHeld(session, held);
    if (this.host.auth.refuseDuplicate(session, accountId, cleanName, want, true)) return;
    const perIp = this.perIpRefusal(session);
    if (perIp !== null) return session.sendError(perIp, true);
    const row = target?.player_id ? db.loadById(target.player_id) : undefined;
    if (row) {
      // Entering from the main menu (ljngame_sttrou): refused when the realm already holds maxingame.
      if (this.host.gameFull()) return session.sendError(gameFullText(), true);
      const loadLines: string[] = [];
      const reconciled: ContentReconcileChange[] = [];
      // A stats reset's passed recast casts during the load, its text among the load notices.
      const player = rehydratePlayer(this.host.gameData, row, loadLines, this.host.rng, (p, spellId, out) => {
        session.player = p;
        const ctx = this.host.commandContext(session, "");
        recastOnPlayer({ ...ctx, send: (t) => out.push(t), sendPrompt: () => {} }, spellId);
      }, this.host.world.gangs, reconciled);
      // ADR-0034 rule 6: what a publish deleted while this save was offline (no game text, rule 7)
      if (reconciled.length) {
        log("info", "content_save_reconciled", { name: player.name, revision: player.contentRevision, changes: reconciled });
        db.saveContentReconcileFields(player); // race and class: the regular save never writes them (editor-offline-save-readers)
      }
      session.player = player;
      player.chatRules = loadChatRules(db, accountId);
      if (db.bots.isBotAccount(accountId)) player.bot = true; // ADR-0031 d3: the lists label it (SYS-platform-beta/bots-label)
      player.visited = db.loadVisited(player.id); // SYS-platform-beta/visited-rooms-tracking: before the entry marks its room
      this.host.updateSessionSpLabel(session);
      // Tournament play starts a player whose saved sesstime is 0 in map 1 room 0xE0, Town Square.
      // sesstime (`halfMinutes`) is saved and only zeroed by the nightly cleanup, so this is a character
      // that has not played since the last cleanup (live s267: 1 of 5 moved, fixtures/multisession/tournament.json).
      if (tournamentOn() && s16(player.halfMinutes ?? 0) === 0) player.room = { ...worldAnchors(this.host.gameData).tournamentStartRoom };
      session.enteredAt = this.host.clock.now(); // SYS-platform-beta/console-connected-since-signin
      session.playStartAt = this.host.keptStarts?.take(player.id) ?? 0; // load-telemetry-session-split: back from a restart
      this.host.world.addPlayer(player, session.channel);
      this.host.world.enterRoom(player, player.room, true); // only the game-wide entry line, no room line
      this.host.playerSessions.set(player.id, session);
      // edge-restart-party-kept: back from a restart, inside the window: its party and follow as they were
      const rejoined = this.host.keptParties?.rejoin(this.host.partyIo(), player) ?? [];
      // No save at entry (SYS-persistence/login-save-contradiction, closed 2026-10-14): the re-entry of an existing
      // character makes no `_SAVE_PLAYER` Btrieve call at all (MBBSEMU_BTRIEVE_TRACE: the only WCCUSERS write of the
      // session is the logoff's QRYBTV + DUPDBTV), so a load-capped evil 400 stays 400 on disk until the logoff.
      // The two decompiled save sites (`_LJNDUN`, `_LJNGAME_VALIDATE_NAME_POLLING`) are the
      // creation form's completion and its name validation, not this path.
      // SYS-platform-beta/resume-after-grace-notice (side F14, owner s491): the client's automatic resume found no held
      // character (the grace ran out, or the engine restarted), so this is a fresh entry. The client shows one line of its
      // own; the game text below is unchanged.
      if (session.viaResume && !session.bot) session.send({ type: "graceEnded" });
      session.sendText(`Welcome back, ${player.name}!`);
      // _LOAD_PLAYER's own notices; their wire placement vs the entry text is SYS-persistence/field-roundtrip.
      for (const line of loadLines) session.sendText(line);
      if (player.lives === 1) {
        session.sendText(dllLine("1118:73b"));
      }
      // The entry line is `_TELL_GAME`: the whole game, hidden or not (live
      // 2026-10-11 quitflow: seen from another room, and after a hidden quit).
      tellGame(this.host.playerSessions, player.id, dllLine("1120:3cd5", givenName(player)));
      player.forgetList = []; // the slot's list was cleared at its last logoff / hangup (_CLEAR_FORGET_LIST)
      // After the sysop bulletin, before the room
      if (tournamentOn()) session.sendText(dllLine("1120:3cf3"));
      this.host.execLook(session);
      session.sendPrompt();
      // s298: replies the player has not seen yet (answered while they were away); the client shows a badge.
      this.host.sendUnseenAnswers(db, session, accountId);
      this.host.maint.sendMaintenanceStay(session);
      this.host.maint.sendPendingRestart(session);
      this.host.preAuth.pushParties(rejoined);
      this.host.events.sendRunningEvents(session); // SYS-platform-beta/live-events (not on a reconnect takeover: the player saw it)
      return;
    }

    const used = new Set(slots.filter((r) => r.player_id !== null).map((r) => r.slot));
    let slot = want;
    if (slot === null) for (let n = 1; n <= sysopOptions.CHARSLOTS && slot === null; n++) if (!used.has(n)) slot = n;
    if (slot === null || slot > sysopOptions.CHARSLOTS) return session.sendError(NO_FREE_SLOT_TEXT);
    session.creation = { step: "wizard", accountName: cleanName, accountId, userId: db.ensureSlot(accountId, slot) };
    this.host.sendCreationStart(session);
  }

  /** @internal net/server modules */
  /** The picker's list (ADR-0024): every slot holding a character, or a record a final death left for its next one. */
  sendCharacters(session: Session, accountId: number): void {
    const inGame = new Set(this.host.sessionsOfAccount(accountId).map((s) => s.player?.id).filter((id): id is number => id !== undefined));
    const avatars = avatarsOn(); // SYS-platform-beta/avatars-server-toggle: off, no look
    const characters: CharacterSummary[] = this.host.playerDb!.listSlots(accountId)
      .filter((r) => r.player_id !== null || r.retained)
      .map((r) => r.player_id === null ? { slot: r.slot, retained: true } : {
        slot: r.slot,
        name: r.name ?? "",
        race: this.host.gameData.races.get(r.race_id ?? -1)?.name,
        className: this.host.gameData.classes.get(r.class_id ?? -1)?.name,
        level: r.level ?? 1,
        room: this.host.world.findRoomByNumber(r.room_x ?? 0, r.room_map ?? 1)?.template.name,
        retained: !!r.retained,
        ...(inGame.has(r.player_id) ? { online: true } : {}),
        ...((card) => card ? { offline: card } : {})(this.offlineCard(r.player_id)),
        ...(avatars ? { look: {
          race: this.host.gameData.races.get(r.race_id ?? -1)?.name ?? "",
          className: this.host.gameData.classes.get(r.class_id ?? -1)?.name ?? "",
          hairLength: r.hair_length ?? "none",
          hairColor: r.hair_color ?? "black",
          eyeColor: r.eye_color ?? "black",
          gender: r.gender === 1 ? "female" : "male",
          ...parseCosmetics(r.avatar),
          ...gearField(wornGear(slotWorn(r), this.host.gameData.items)),
        } } : {}),
      });
    const deletingAt = this.host.playerDb!.pendingDeletions().find((d) => d.id === accountId)?.deleting_at;
    const unread = this.host.playerDb!.requests.unseenRequestReplies(accountId);
    session.send({ type: "characters", slots: sysopOptions.CHARSLOTS, onlineCap: sysopOptions.CHARSONLINE, characters, avatars,
      offline: sysopOptions.OFFPLAY as boolean, ...(deletingAt ? { deletingAt } : {}),
      ...(unread > 0 ? { unreadReplies: unread } : {}),
      ...(this.host.playerDb!.findAccountById(accountId)?.temp_password_until ? { mustChangePassword: true } : {}),
      ...(this.host.privacyRequired(accountId) ? { privacyRequired: this.host.noticeVersion() } : {}) });
  }

  /** @internal net/server modules */
  /**
   * SYS-platform-beta/account-characters-model: the picker's delete is vanilla's REROLL run from the menu, the one way a vanilla
   * player gives up a character for a new one. Same refusals (tournament, an arena room while arenasafe is on), the same suicide
   * password gate, and the same deleting death (`performPlayerDeath` "suicide" with 0x6e2 | 1): coins and items drop where the
   * character stands, the slot keeps the permanent record for its next character, the gang and the books go. Nobody is told
   * (the deleting branch tells no one). Refused while any character of the account is in the game or held.
   */
  handleDeleteCharacter(session: Session, name: string, token: string, slot: number | null, password: string): void {
    const db = this.host.playerDb;
    if (!db) return session.sendError("The server cannot reach its saved data right now. Try again in a moment.");
    if (session.player || session.authPending) return session.sendError("You are already signed in.");
    if (this.host.authFailures.blocked(`ip:${ipLimitKey(session.ip)}`) || this.host.tokenBlocked(session)) return session.sendError(this.host.lockedOut(session, { token: true }));
    const cleanName = name.trim().slice(0, 20);
    const row = token ? db.sessions.findSessionToken(sha256(token)) : undefined;
    const account = cleanName ? db.findAccount(cleanName) : undefined;
    if (!row || !account || row.account_id !== account.id || row.expires_at <= this.host.clock.now()) {
      this.host.recordTokenFailure(session, "delete: bad token");
      return session.sendExpired(this.host.expiredText(db, sha256(token)));
    }
    const banned = this.host.banTextFor(db, session, account.id);
    if (banned) return session.sendExpired(banned);
    if (this.host.needsEmailCode(account.id)) return session.sendExpired(CODE_SIGN_IN_AGAIN);
    if (this.accountBusy(account.id, session)) return session.sendError("Leave the game before deleting a character.");
    const target = slot === null ? undefined : db.listSlots(account.id).find((r) => r.slot === slot && r.player_id !== null);
    const saved = target?.player_id ? db.loadById(target.player_id) : undefined;
    if (!saved) return session.sendError("There is no character in that slot.");
    if (tournamentOn()) return session.sendError(dllLine("11e8:25f3"));
    const room = this.host.world.getRoom({ map: saved.room_map, x: saved.room_x, y: saved.room_y, z: saved.room_z });
    if (room?.template.roomType === ARENA_ROOM_TYPE && arenaSafeIn(this.host.world)) return session.sendError(dllLine("11e8:2627"));
    const finish = (): void => {
      if (!this.host.sessions.has(session.transport)) return;
      // Re-checked after the async password verify, all in one synchronous step: the token may have been spent, a character of
      // the account may have entered (deleting its saved row then would duplicate what the live one carries), or the row changed.
      const tok = db.sessions.findSessionToken(sha256(token));
      if (!tok || tok.account_id !== account.id || tok.expires_at <= this.host.clock.now()) return session.sendExpired(this.host.expiredText(db, sha256(token)));
      if (this.accountBusy(account.id, session)) return session.sendError("Leave the game before deleting a character.");
      const now = db.loadById(saved.id);
      if (!now || now.user_id !== saved.user_id || now.updated_at !== saved.updated_at) return session.sendError("There is no character in that slot.");
      db.sessions.deleteSessionToken(sha256(token)); // consumed before the delete, so a second request on the same token fails above
      if (tok.device_id) session.device = { id: tok.device_id, label: tok.device_label, createdAt: tok.device_created_at ?? tok.created_at };
      this.host.deleteSavedCharacter(now, account.id, account.account_name);
      log("info", "character_deleted", { account: account.account_name, slot, name: now.name });
      this.host.tokens.toLobby(session, account.id);
    };
    if (!saved.suicide_password) return finish();
    // auth-review-uncovered (s467): the address + account pair lock as well as the address lock checked above.
    if (this.host.authBlocked(session, account.account_name, false)) return session.sendError(this.host.lockedOut(session, { name: account.account_name, accountWide: false }));
    if (!this.host.beginAuthWork(session)) return;
    const word = suicideWord(password);
    this.host.verifySuicidePassword(word, password, saved.suicide_password, (ok) => this.host.guarded(session, "auth:delete", () => {
      this.host.endAuthWork(session);
      if (!ok) {
        this.host.recordAuthFailure(session, cleanName, "delete: wrong suicide password");
        return session.sendError("That is not the character's suicide password.");
      }
      finish();
    }));
  }

  /** A session of the account (other than `self`) has a character in the game, held by the grace, or in the wizard. */
  private accountBusy(accountId: number, self: Session): boolean {
    return this.host.sessionsOfAccount(accountId).some((s) => s !== self && (s.player || s.creation.step !== "none"))
      || this.heldSessionOf(accountId) !== undefined;
  }

  /** @internal net/server modules */
  handleAccount(session: Session, msg: AccountMessage): void {
    const db = this.host.playerDb;
    if (!db) return session.sendError("The server cannot reach its saved data right now. Try again in a moment.");
    const action = String(msg.action ?? "");
    const ack = (ok: boolean, text: string, extra: { id?: number; deletingAt?: string; keepGrant?: string } = {}) =>
      session.send({ type: "accountAck", action, ok, text, ...extra });
    // In the game, on the signed-in socket: only "Contact the sysop" and its list; the socket stays open.
    if (session.player || session.creation.step !== "none") {
      if (session.accountId === null || session.accountName === null) return ack(false, "Sign in first.");
      if (action === "request") return this.host.email.fileRequest(session, session.accountId, session.accountName, msg, ack);
      if (action === "requests") return this.sendRequests(session, session.accountId);
      if (action === "requestsSeen") return this.host.answersSeen(db, session.accountId, msg.marks ?? []);
      if (EMAIL_ACTIONS.has(action)) {
        const own = db.findAccount(session.accountName);
        if (!own) return ack(false, "Sign in first.");
        // The in-game socket stays open; the password is checked like the picker's, and the new state follows the ack.
        const withGamePassword = (event: string, then: () => void): void => {
          // auth-review-uncovered (s467): the same locks as the picker's password checks, so a held in-game socket is no
          // unlimited password oracle. Not the account-wide lock: this socket is a signed-in device of the account.
          if (this.host.authBlocked(session, own.account_name, false)) return ack(false, this.host.lockedOut(session, { name: own.account_name, accountWide: false }));
          if (!this.host.beginAuthWork(session)) return;
          this.host.passwords.verify(String(msg.password ?? ""), own.password, (ok) => this.host.guarded(session, event, () => {
            this.host.endAuthWork(session);
            if (!this.host.sessions.has(session.transport)) return;
            if (!ok) {
              this.host.recordAuthFailure(session, own.account_name, `${event}: wrong password`);
              return ack(false, "That password is not right.");
            }
            then();
            this.host.sendEmailStatus(session, own.id);
          }));
        };
        return this.host.email.handleEmailAction(session, own, msg, ack, withGamePassword, () => this.host.sendEmailStatus(session, own.id));
      }
      return ack(false, "Leave the game to change account settings.");
    }
    if (session.authPending) return session.sendError("Sign-in already in progress.");
    if (this.host.authFailures.blocked(`ip:${ipLimitKey(session.ip)}`) || this.host.tokenBlocked(session)) return session.sendError(this.host.lockedOut(session, { token: true }));
    const cleanName = stripControlChars(String(msg.name ?? "")).trim().slice(0, 20);
    const token = String(msg.token ?? "");
    const hash = sha256(token);
    const row = token ? db.sessions.findSessionToken(hash) : undefined;
    const account = cleanName ? db.findAccount(cleanName) : undefined;
    if (!row || !account || row.account_id !== account.id || row.expires_at <= this.host.clock.now()) {
      this.host.recordTokenFailure(session, "account: bad token");
      return session.sendExpired(this.host.expiredText(db, hash));
    }
    const banned = this.host.banTextFor(db, session, account.id);
    if (banned) return session.sendExpired(banned);
    db.sessions.touchSessionToken(hash);
    const done = (): void => {
      session.closeSide = "server:lobby";
      session.transport.close(1000, "account");
    };
    // email-code-signup: a token from before Required (or a sysop `mail remove`) is no sign-in until the code step is done.
    if (this.host.needsEmailCode(account.id)) {
      session.sendExpired(CODE_SIGN_IN_AGAIN);
      return done();
    }
    /** The account password, checked like a sign-in (failures count toward the lockout); `then` runs on a match. */
    const withPassword = (event: string, then: () => void | "closes itself"): void => {
      // auth-review-uncovered (s467): the address + account pair lock too (the address lock is checked above).
      if (this.host.authBlocked(session, account.account_name, false)) {
        ack(false, this.host.lockedOut(session, { name: account.account_name, accountWide: false }));
        return done();
      }
      if (!this.host.beginAuthWork(session)) return;
      this.host.passwords.verify(String(msg.password ?? ""), account.password, (ok) => this.host.guarded(session, event, () => {
        this.host.endAuthWork(session);
        if (!this.host.sessions.has(session.transport)) return;
        if (!ok) {
          this.host.recordAuthFailure(session, account.account_name, `${event}: wrong password`);
          ack(false, "That password is not right.");
          return done();
        }
        // The token may have been revoked while the hash ran (another device's "sign out everywhere else").
        if (!db.sessions.findSessionToken(hash)) {
          session.sendExpired(this.host.expiredText(db, hash));
          return done();
        }
        if (then() !== "closes itself") done();
      }));
    };
    switch (action) {
      case "info":
        this.sendAccountInfo(session, account.id, hash);
        return done();
      case "signOutOthers": {
        // Every kept sign-in ends, this device's too, with no fresh grant: this action needs only a tab token, so a grant here
        // would turn a 12-hour token into a 90-day one (security review s523). This device keeps its tab token; ticking
        // "Keep me signed in" at the next sign-in keeps it again. Only the password-checked change re-grants.
        const n = db.sessions.deleteOtherSessions(account.id, hash, "signedOutElsewhere");
        this.host.hangUpRevoked(account.id, "signedOutElsewhere", session, (s) => s.tokenHash !== hash);
        log("info", "account_sign_out_others", { account: account.account_name, revoked: n });
        // T38: n counts tab tokens, not devices (two tabs count twice, a kept-only device 0), so the ack names no number
        ack(true, "Every other device is signed out.");
        return done();
      }
      case "revokeDevice": {
        const device = String(msg.device ?? "");
        if (!device || device === row.device_id) {
          ack(false, "Use Sign Out to sign this device out.");
          return done();
        }
        const n = db.sessions.deleteDeviceSessions(account.id, device, hash, "signedOutElsewhere");
        this.host.hangUpRevoked(account.id, "signedOutElsewhere", session, (s) => s.device?.id === device && s.tokenHash !== hash);
        ack(n > 0, n > 0 ? "That device is signed out." : "That device is already signed out.");
        return done();
      }
      case "changePassword": {
        const next = String(msg.newPassword ?? "");
        const weak = newPasswordProblem(this.host.passwordMin, next, account.account_name ?? undefined);
        if (weak) {
          ack(false, weak);
          return done();
        }
        return withPassword("account:password", () => {
          const kept = this.keptRegrant(db, account.id, row);
          const n = db.sessions.deleteOtherSessions(account.id, hash, "passwordChanged");
          this.host.hangUpRevoked(account.id, "passwordChanged", session, (s) => s.tokenHash !== hash);
          // A sign-in with the old password while the hash runs gets a token too: revoke again once the new one is stored.
          // The answer (and this device's fresh kept-sign-in grant) waits for that second sweep, so the sweep can't end it.
          this.host.passwords.hash(next, (stored) => {
            db.setAccountPassword(account.id, stored);
            const late = db.sessions.deleteOtherSessions(account.id, hash, "passwordChanged");
            this.host.hangUpRevoked(account.id, "passwordChanged", session, (s) => s.tokenHash !== hash);
            log("info", "account_password_changed", { account: account.account_name, revoked: n + late });
            ack(true, "Your password is updated. Every other device is signed out.", kept());
            done();
          });
          return "closes itself";
        });
      }
      case "newRecoveryCode":
        return withPassword("account:recovery", () => {
          log("info", "account_recovery_code", { account: account.account_name });
          this.host.issueRecoveryCode(session, account.id, () => {
            ack(true, "Here is your new recovery code. The old one no longer works.");
            done();
          });
          return "closes itself";
        });
      case "deleteAccount": {
        if (String(msg.confirmName ?? "").trim().toLowerCase() !== account.account_name.toLowerCase()) {
          ack(false, "Type the account name to confirm.");
          return done();
        }
        if (this.accountBusy(account.id, session)) {
          ack(false, "Leave the game before deleting the account.");
          return done();
        }
        return withPassword("account:delete", () => {
          const at = new Date(this.host.clock.now() + DELETE_GRACE_MS).toISOString();
          db.setDeletingAt(account.id, at);
          db.sessions.deleteAccountSessions(account.id, "deletionScheduled");
          this.host.hangUpRevoked(account.id, "deletionScheduled", session);
          log("info", "account_delete_scheduled", { account: account.account_name, at });
          this.host.mailAccount(account, (to, name, game) => deletionMail(to, name, { kind: "scheduled", on: graceDate(at) }, game), "deletion");
          ack(true, `Your account will be deleted on ${graceDate(at)}. To keep it, sign in before then and press Cancel Deletion.`, { deletingAt: at });
        });
      }
      case "setEmail":
      case "confirmEmail":
      case "resendEmailCode":
      case "cancelEmailChange":
      case "setNotices":
      case "removeEmail":
        return this.host.email.handleEmailAction(session, account, msg, ack, withPassword, done);
      case "acceptPrivacy":
        // privacy-story: the once-per-version tick; the picker then reloads its character list
        const version = this.host.noticeVersion();
        if (msg.version !== version) {
          ack(false, "The privacy notice has changed. Please read it again.");
          return done();
        }
        db.setPrivacyAccepted(account.id, version);
        log("info", "privacy_accepted", { account: account.account_name, version });
        ack(true, "Thank you. The server saved your answer.");
        return done();
      case "exportData":
        // privacy-story "Download my data": the account password too, since the file holds addresses and sign-in IPs
        return withPassword("account:export", () => {
          const data = db.exportAccount(account.id);
          if (!data) return ack(false, "No such account.");
          log("info", "account_exported", { account: account.account_name });
          session.send({ type: "accountExport", data });
        });
      case "cancelDelete":
        db.setDeletingAt(account.id, null);
        log("info", "account_delete_cancelled", { account: account.account_name });
        this.host.mailAccount(account, (to, name, game) => deletionMail(to, name, { kind: "cancelled", bySysop: false }, game), "deletion");
        ack(true, "The deletion is cancelled.");
        return done();
      case "requests":
        this.sendRequests(session, account.id);
        return done();
      case "request":
        this.host.email.fileRequest(session, account.id, account.account_name, msg, ack);
        return done();
      default:
        ack(false, "Unknown account action.");
        return done();
    }
  }

  private sendAccountInfo(session: Session, accountId: number, currentHash: string): void {
    const db = this.host.playerDb!;
    const accountName = db.accountName(accountId);
    const account = accountName === undefined ? undefined : db.findAccount(accountName);
    if (!account) return;
    const slots = db.listSlots(accountId).filter((r) => r.player_id !== null);
    const minutes = new Map(slots.map((r) => [r.player_id!, db.loadById(r.player_id!)?.lifetime_minutes ?? 0]));
    const current = db.sessions.findSessionToken(currentHash);
    const keptUntil = db.sessions.keptUntilByDevice(accountId, this.host.clock.now());
    session.send({
      type: "accountInfo",
      name: account.account_name,
      createdAt: isoUtc(account.created_at),
      lastSignInAt: account.last_sign_in_at ?? null,
      slots: sysopOptions.CHARSLOTS,
      characters: slots.map((r) => ({ slot: r.slot, name: r.name ?? "", level: r.level ?? 1, minutes: minutes.get(r.player_id!) ?? 0 })),
      hasRecoveryCode: !!account.recovery_hash,
      unreadReplies: db.requests.unseenRequestReplies(accountId),
      deletingAt: account.deleting_at ?? null,
      email: this.host.emailPackOn()
        ? { packOn: true, address: account.email ?? null, verified: !!account.email_verified_at, notices: account.email_notices === 1, required: this.host.emailModeNow() === "required",
          pending: this.host.pendingChange(account.id) }
        : null,
      // One entry per device: its newest token speaks for it.
      devices: db.sessions.listDevices(accountId, this.host.clock.now())
        .map((t) => ({
          keptUntil: keptUntil.get(t.device_id ?? "") ?? null,
          id: t.device_id ?? "",
          label: t.device_label || "Unknown device",
          createdAt: isoUtc(t.device_created_at ?? t.created_at),
          lastUsedAt: isoUtc(t.last_used_at ?? t.created_at),
          current: current?.device_id ? t.device_id === current.device_id : t.token_hash === currentHash,
        })),
    });
  }

  private sendRequests(session: Session, accountId: number): void {
    const requests = this.host.playerDb!.requests.listPlayerRequests({ accountId }).map((r) => ({
      id: r.id, kind: r.kind, text: r.text, createdAt: r.created_at, status: r.status, closedAt: r.closed_at,
      reply: r.status === "closed" ? r.reply : "",
    }));
    // bug-report-lifecycle (owner s309): the account's bug reports sit in the same list, kind "bug".
    const bugs = this.host.playerDb!.bugs.listBugReports({ accountId }).map((r) => ({
      id: r.id, kind: "bug", text: r.text, createdAt: r.created_at, status: (r.closed_at ? "closed" : "open") as "open" | "closed", closedAt: r.closed_at,
      reply: r.closed_at ? r.reply : "",
    }));
    const items = [...requests, ...bugs].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    session.send({ type: "playerRequests", items });
    this.host.answersSeen(this.host.playerDb!, accountId, null);
  }

  /** @internal net/server modules */
  /** "Forgot password": name + recovery code + new password. Consumes the code, revokes every session, issues a fresh code. */
  handleRecover(session: Session, name: string, code: string, newPassword: string): void {
    const db = this.host.playerDb;
    const fail = (): void => {
      session.send({ type: "accountAck", action: "recover", ok: false, text: "That account name and recovery code do not match." });
      session.closeSide = "server:lobby";
      session.transport.close(1000, "recover");
    };
    if (!db) return session.sendError("The server cannot reach its saved data right now. Try again in a moment.");
    if (session.player || session.authPending) return session.sendError("You are already signed in.");
    const cleanName = name.trim().slice(0, 20);
    if (this.host.authBlocked(session, cleanName, false)) return session.sendError(this.host.lockedOut(session, { name: cleanName, accountWide: false }));
    const weak = newPasswordProblem(this.host.passwordMin, newPassword, cleanName);
    if (weak) return session.send({ type: "accountAck", action: "recover", ok: false, text: weak });
    const found = cleanName ? db.findAccount(cleanName) : undefined;
    const account = found?.is_bot ? undefined : found; // a bot account is never recovered (ADR-0031 d5): an unknown name's reply
    const normalized = normalizeRecoveryCode(code);
    if (!this.host.beginAuthWork(session)) return;
    const finish = (ok: boolean): void => this.host.guarded(session, "auth:recover", () => {
      this.host.endAuthWork(session);
      if (!this.host.sessions.has(session.transport)) return;
      // Re-read: the code may have been used or replaced while the hash ran.
      const now = account ? db.findAccount(account.account_name) : undefined;
      if (!ok || !now || now.recovery_hash !== account!.recovery_hash) {
        this.host.recordAuthFailure(session, cleanName, "recover: bad code");
        return fail();
      }
      this.host.authFailures.clear(this.host.pairKey(session, cleanName));
      db.setRecoveryHash(now.id, null); // consumed
      // A sign-in with the old password while the hash runs gets a token too: revoke again once the new one is stored.
      this.host.passwords.hash(newPassword, (stored) => {
        db.setAccountPassword(now.id, stored);
        db.sessions.deleteAccountSessions(now.id, "recoveryUsed");
        this.host.hangUpRevoked(now.id, "recoveryUsed", session);
        // The next code only after the new password is stored, so "Sign in with the new password" is true when it is shown
        // (copy-pass-client-unproven-claims S68: the two hashes share a pool and could finish in either order).
        this.host.issueRecoveryCode(session, now.id, () => {
          session.send({ type: "accountAck", action: "recover", ok: true, text: "Your password is updated. Sign in with the new password." });
          session.closeSide = "server:lobby";
          session.transport.close(1000, "recover");
        });
      });
      db.sessions.deleteAccountSessions(now.id, "recoveryUsed");
      this.host.hangUpRevoked(now.id, "recoveryUsed", session);
      this.host.accountFailures.clear(now.account_name.toLowerCase()); // A2: the owner proved the account; the lock is lifted
      log("info", "account_recovered", { account: now.account_name, ip: session.ip });
      this.host.mailAccount(now, recoveryUsedMail, "recovery-used"); // audit gap 10
    });
    // Same work for an unknown name or a missing code, so neither can be probed by timing.
    if (!account || !account.recovery_hash || !normalized) return this.host.passwords.burn(normalized || "x", () => finish(false));
    this.host.passwords.verify(normalized, account.recovery_hash, (ok) => finish(ok));
  }

  /**
   * ADR-0027 amended s353: a character whose offline run is going, or whose report the player hasn't seen, is entered only by
   * a client that showed the card first (`offlineAck`). Without it the server answers `offline card` and the lobby's list
   * (true: entering stops here). With it an unseen report is marked seen; a going run is taken over by the caller.
   */
  private offlineCardFirst(session: Session, accountId: number, playerId: number, slots: { slot: number; player_id: number | null }[]): boolean {
    const card = this.offlineCard(playerId);
    if (!card || (!card.running && card.seen)) return false;
    if (!session.offlineAck) {
      session.send({ type: "offline", op: "card", slot: slots.find((r) => r.player_id === playerId)?.slot ?? null });
      this.host.tokens.toLobby(session, accountId);
      return true;
    }
    if (!card.running && this.host.playerDb) {
      const { running: _going, ...report } = card;
      this.host.playerDb.setOfflineReport(playerId, JSON.stringify({ ...report, seen: true } satisfies OfflineReport));
    }
    return false;
  }

  /** The list's card for a character: its run going now (the runner's session), else its stored report; none without one. */
  private offlineCard(playerId: number): OfflineCard | undefined {
    for (const s of this.host.sessions.values()) {
      if (s.offline && s.offlineLog?.playerId === playerId) {
        const tally = s.offline.report;
        return { ...s.offlineLog.report, ...(tally ?? {}), levelTo: s.player?.level ?? s.offlineLog.report.levelTo, running: true };
      }
    }
    const stored = this.host.playerDb ? parseReport(this.host.playerDb.offlineReport(playerId)) : null;
    return stored ? { ...stored, running: false } : undefined;
  }

  /** The held session of this account that still has its character, if any; one left without (a final death) is ended. */
  private heldSessionOf(accountId: number, playerId: number | null = null): Session | undefined {
    for (const other of [...this.host.sessions.values()]) {
      // the offline runner's session is held too: the player's return takes the character back (ADR-0027)
      if (other.accountId !== accountId || (other.heldTicks === null && !other.offline)) continue;
      if (!other.player) {
        this.host.onDisconnect(other);
        continue;
      }
      if (playerId === null || other.player.id === playerId) return other;
    }
    return undefined;
  }

  /**
   * SYS-platform-beta/chars-per-ip-limit (owner s390): with CHARSPERIP set, the refusal for one more character from the
   * session's address, any accounts; null when it may enter. Counted: characters in the game or in the creation form from
   * the same address, held ones too (their character is still in). Not counted: offline runs (no link), a reconnect taking
   * over its held session (it adds none), and the in-process harness (no address). Lowering it logs nobody off.
   */
  private perIpRefusal(self: Session): string | null {
    const cap = sysopOptions.CHARSPERIP;
    if (cap <= 0 || self.ip === "unknown") return null;
    const n = [...this.host.sessions.values()].filter((o) => o !== self && ipLimitKey(o.ip) === ipLimitKey(self.ip) && !o.offline && (o.player || o.creation.step !== "none")).length;
    if (n < cap) return null;
    return `This server allows ${cap === 1 ? "1 character" : `${cap} characters`} in the Realm from one internet address, and that many are in already.`;
  }

  /** The account has CHARSONLINE characters in the game (or entering it), not counting `self` (ADR-0024). */
  private atOnlineCap(accountId: number, self: Session): boolean {
    const n = [...this.host.sessions.values()].filter((o) => o !== self && o.accountId === accountId && (o.player || o.creation.step !== "none")).length;
    return n >= sysopOptions.CHARSONLINE;
  }
}
