/**
 * A client frame's routing: the onMessage switch and the frame handlers only it calls (drops query, menu, settings,
 * party signal, runner event, push), the duplicate-sign-in probe and the typed-line runner.
 * Moved verbatim from net/server.ts (SYS-platform-beta/split-server-and-database-files); state stays on GameServer, reached
 * through `MessageRouterHost` (`this.x` became `this.host.x`).
 */
import { LINE_MAX, lineTooLongText } from "../../commands/chatLimit.js";
import { sysopOptions } from "../../data/sysopOptions.js";
import { TokenBucket } from "@lazarus/protocol/rateLimit";
import { BEAT_ANSWER_FRAME } from "@lazarus/protocol/heartbeat";
import { Session } from "../session.js";
import type { ClientMessage, MenuView } from "@lazarus/protocol/messages";
import { MENU_VIEWS, menuRows, menuText } from "../mainMenu.js";
import { packNumbers } from "../../player/packNumbers.js";
import { statSheetOf, statusView } from "../../commands/status.js";
import { shopListOf } from "../../commands/shop.js";
import { itemDescOf } from "../../commands/look.js";
import { CastingType } from "../../types/common.js";
import { givenName } from "../../player/names.js";
import { cleanPartySignal, partySignalRecipients, withOwnRoom, PARTY_SIGNAL_RATE } from "../partySignal.js";
import { cleanCosmetics, formatCosmetics } from "../../player/avatarCosmetics.js";
import { ACCOUNT_MAX_CHARS, isJsonText, isPart, type SettingsServerMessage } from "@lazarus/protocol/clientSettings";
import { playerVapid, readSubscription } from "../../platform/playerPush.js";
import { loadTelemetry } from "../../platform/loadTelemetry.js";
import { cleanRunnerKey, RUNNER_EVENT_RATE, RUNNER_START_KEY } from "@lazarus/protocol/runnerStops";
import { cleanDropReport, cleanReplayPoint } from "@lazarus/protocol/heartbeat";
import { handleIgnore } from "./ignore.js";
import { CODE_SIGN_IN_AGAIN, sha256, stripControlChars } from "./shared.js";
import type { GameServer } from "../server.js";

/** A picker slot from the client: a whole number 1..99, else null (the first character / the lowest free slot). */
function pickedSlot(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 99 ? v : null;
}

/** SYS-platform-beta/offline-push: the most devices one account keeps for its pushes. */
// cap: screen player push messages kept
const PLAYER_PUSH_MAX = 10;

/** The GameServer members MessageRouter reaches (state stays on GameServer). */
export type MessageRouterHost = Pick<GameServer,
  | "account"
  | "auth"
  | "banTextFor"
  | "bugs"
  | "clock"
  | "cmds"
  | "commandContext"
  | "dispatcher"
  | "creation"
  | "duplicateRetry"
  | "email"
  | "emailModeNow"
  | "emailPackOn"
  | "expiredText"
  | "gameData"
  | "handleCreationSubmit"
  | "handleStatEditorSubmit"
  | "handover"
  | "inviteGate"
  | "lockedOut"
  | "needsEmailCode"
  | "playerDb"
  | "playerSessions"
  | "privacyInfo"
  | "recordTokenFailure"
  | "serverFacts"
  | "sessionsOfAccount"
  | "syncOccupants"
  | "tokenBlocked"
  | "tokens"
  | "turnstileLive"
  | "world"
>;

export class MessageRouter {
  constructor(private readonly host: MessageRouterHost) {}

  /**
   * SYS-platform-beta/automation-settings-server-sync: the web client's automation settings, the socket's own character's and
   * its account's (net/clientSettings.ts). A stored part goes to the account's other in-game sockets that share it.
   */
  private handleSettings(session: Session, msg: Extract<ClientMessage, { type: "settings" }>): void {
    const player = session.player;
    const accountId = session.accountId;
    const refuse = (reason: string, scope: unknown = null, part: unknown = null) =>
      session.send({ type: "settings", op: "refused", scope: scope === "character" || scope === "account" ? scope : null, part: typeof part === "string" ? part.slice(0, 40) : null, reason });
    if (!player || accountId === null || !this.host.playerDb) return refuse("Not in the game.");
    if (msg.op === "get") {
      const lastReset = this.host.playerDb.settings.lastReset();
      session.send({ type: "settings", op: "all", character: player.name.toLowerCase(), entries: this.host.playerDb.clientSettings(accountId, player.id), ...(lastReset ? { lastReset } : {}) });
      return;
    }
    if (msg.op !== "put") return refuse("Unknown settings request.");
    const { scope, part } = msg;
    if (!isPart(scope, part)) return refuse("Unknown settings part.", scope, part);
    if (typeof msg.value !== "string") return refuse("Bad value.", scope, part);
    const joined = session.settingsPieces.add(scope, part, msg.value, msg.index ?? 0, msg.count ?? 1);
    if (joined === null) return;
    if (typeof joined === "object") return refuse(joined.error, scope, part);
    if (!isJsonText(joined)) return refuse("Bad value.", scope, part);
    // SYS-platform-beta/reset-world: a page loaded before browsers forgot their old characters (it never reloads by itself)
    // would put the old character's part on a new one of the same name. The account's parts are no character's: they are taken.
    if (scope === "character" && (typeof msg.world === "string" ? msg.world : undefined) !== this.host.playerDb.settings.lastReset()) {
      return refuse("The world was reset.", scope, part);
    }
    if (!this.host.playerDb.putClientSetting(accountId, scope === "character" ? player.id : null, part, joined, ACCOUNT_MAX_CHARS)) {
      return refuse("Settings storage full.", scope, part);
    }
    session.send({ type: "settings", op: "saved", scope, part });
    const changed: SettingsServerMessage = { type: "settings", op: "changed", character: player.name.toLowerCase(), scope, part, value: joined };
    for (const other of this.host.sessionsOfAccount(accountId)) {
      if (other === session || !other.player) continue;
      if (scope === "account" || other.player.id === player.id) other.send(changed);
    }
  }
  onMessage(session: Session, msg: ClientMessage): void {
    switch (msg.type) {
      case "beat":
        for (const cb of session.beatWaiters) cb();
        session.beatWaiters.clear();
        // SYS-platform-beta/ws-page-answered-beat: one answer per beat, a fixed string straight to the socket (no database
        // read, no tick work), so a page whose beat hears nothing knows its path swallows packets (linkWatch.ts).
        if (session.accountName && session.transport.isOpen) session.transport.send(BEAT_ANSWER_FRAME);
        break;
      case "auth":
        session.answersBeat = msg.beats === true;
        session.originalsHeld = msg.originalsHash;
        session.deviceKey = typeof msg.deviceKey === "string" ? msg.deviceKey : null;
        session.wantsKeep = msg.keep === true;
        this.host.auth.withTurnstile(session, msg.mode === "create" ? "create" : "login", msg, () => this.withDuplicateProbe(session, () => {
          session.pickSlot = pickedSlot(msg.slot);
          session.offlineAck = msg.offlineAck === true;
          this.host.auth.handleAuth(
            session, stripControlChars(String(msg.name ?? "")), String(msg.password ?? ""), msg.mode,
            // Codes are upper case only (admin/cli.ts ALPHABET); phone keyboards lower-case what is typed.
            stripControlChars(String(msg.invite ?? "")).trim().toUpperCase(),
            msg.enter !== false,
            { email: msg.email, notices: msg.notices === true, privacyVersion: msg.privacyVersion, replaces: msg.replaces },
          );
        }));
        break;
      case "resume":
        session.answersBeat = msg.beats === true;
        session.originalsHeld = msg.originalsHash;
        session.dropReport = cleanDropReport(msg.drop);
        session.resumeLast = cleanReplayPoint(msg.last);
        this.host.auth.withTurnstile(session, "resume", msg, () => this.withDuplicateProbe(session, () => {
          session.pickSlot = pickedSlot(msg.slot);
          session.offlineAck = msg.offlineAck === true;
          this.host.auth.handleResume(session, stripControlChars(String(msg.name ?? "")), String(msg.token ?? ""), msg.enter !== false);
        }));
        break;
      case "code":
        // email-code-signup: no Turnstile here (the ticket came from a checked `auth`); the probe re-runs a confirm that met a
        // half-dead session, and a sign-in's code is spent only after that check.
        session.answersBeat = msg.beats === true;
        if (msg.keep === true) session.wantsKeep = true;
        this.withDuplicateProbe(session, () => {
          session.pickSlot = pickedSlot(msg.slot);
          session.offlineAck = msg.offlineAck === true;
          this.host.auth.handleCode(session, msg);
        });
        break;
      case "menu":
        this.handleMenu(session, stripControlChars(String(msg.name ?? "")), String(msg.token ?? ""), msg.view, stripControlChars(String(msg.topic ?? "")).slice(0, 80));
        break;
      case "deleteCharacter":
        this.host.account.handleDeleteCharacter(session, stripControlChars(String(msg.name ?? "")), String(msg.token ?? ""), pickedSlot(msg.slot), String(msg.password ?? ""));
        break;
      case "logout":
        if (session.tokenHash) this.host.playerDb?.sessions.deleteSessionToken(session.tokenHash);
        else if (msg.token) this.host.tokens.revokeToken(stripControlChars(String(msg.name ?? "")), String(msg.token));
        session.tokenHash = null;
        break;
      case "bugReport":
        this.host.bugs.handleBugReport(session, msg);
        break;
      case "account":
        this.host.account.handleAccount(session, msg);
        break;
      case "signupInfo":
        // SYS-platform-beta/signup-invite-field-gate: the form shows the invite field only while the gate is on.
        if (session.player || session.authPending) {
          session.sendError("You are already signed in.");
          break;
        }
        {
          // SYS-platform-beta/turnstile-option: the public site key and the level, only while the option is live.
          const ts = this.host.turnstileLive();
          session.send({
            type: "signupInfo", inviteRequired: this.host.inviteGate, emailRequired: this.host.emailModeNow() === "required", emailOffered: this.host.emailPackOn(),
            ...(ts ? { turnstile: { siteKey: ts.cfg.siteKey, when: ts.when } } : {}),
            privacy: this.host.privacyInfo(),
          });
        }
        session.closeSide = "server:lobby";
        session.transport.close(1000, "signupInfo");
        break;
      case "serverFacts":
        session.send(this.host.serverFacts());
        if (!session.player && !session.authPending) {
          session.closeSide = "server:lobby";
          session.transport.close(1000, "serverFacts");
        }
        break;
      case "recover":
        this.host.auth.withTurnstile(session, "recover", msg, () =>
          this.host.account.handleRecover(session, stripControlChars(String(msg.name ?? "")), String(msg.code ?? ""), String(msg.newPassword ?? "")));
        break;
      case "forgotPassword":
        this.host.auth.withTurnstile(session, "forgot", msg, () => this.host.email.handleForgotPassword(session, String(msg.email ?? "")));
        break;
      case "emailLink":
        this.host.email.handleEmailLink(session, String(msg.action ?? ""), String(msg.token ?? ""), String(msg.newPassword ?? ""));
        break;
      case "command": {
        // Typed input is printable text only: control bytes (ESC, BEL, CR, …) are dropped so no player
        // can relay terminal escape sequences to others through say/gossip/telepath. The BBS line
        // editor accepted printable characters only (no-finding: input hygiene, not game behaviour).
        // A tab is kept: the host passes it into INPUT and a tab-led line is said with it (live session 57, typed-line-spacing).
        const line = stripControlChars(String(msg.text ?? ""), true);
        // The host's line cap (commands/chatLimit.ts, SYS-platform-beta/engine-input-line-260): an over-long line never runs.
        if (line.length > LINE_MAX) {
          session.sendText(lineTooLongText(line.length));
          if (session.player) session.sendPrompt();
          break;
        }
        // the editor is modal: typed input means it was left without saving (its QUIT), then the line runs
        if (session.statEditorOpen) {
          this.host.creation.handleStatEditorQuit(session);
          if (!session.player) break; // a full realm sent the trainer to the character list (train-stats-exit-game-full)
        }
        session.linesIn++;
        // A suicide-password hash/verify is running: hold the line so input order is kept.
        if (session.inputHold) session.inputHold.push(line);
        else this.runTypedLine(session, line);
        break;
      }
      case "dropsQuery":
        this.handleDropsQuery(session, msg.monsters, msg.ids);
        break;
      case "deathsQuery": // SYS-platform-beta/death-history: the session's own character only, one indexed read
        if (!session.player || !this.host.playerDb) return session.sendError("You are not in the game.");
        session.send({ type: "deaths", deaths: this.host.playerDb.listDeaths(session.player.id) });
        break;
      case "characters":
        // The characters panel (companions.md §3): the signed-in socket's own account only.
        if (session.accountId === null || (!session.player && session.creation.step === "none")) return session.sendError("You are not signed in. Sign in, then try again.");
        this.host.account.sendCharacters(session, session.accountId);
        break;
      case "statEditorSubmit":
        this.host.handleStatEditorSubmit(session, msg);
        break;
      case "statEditorQuit":
        this.host.creation.handleStatEditorQuit(session);
        break;
      case "nameCheck":
        this.host.creation.handleNameCheck(session, msg);
        break;
      case "creationSubmit":
        this.host.handleCreationSubmit(session, msg);
        break;
      case "settings":
        this.handleSettings(session, msg);
        break;
      case "offline":
        this.host.handover.handleOffline(session, msg);
        break;
      case "push":
        this.handlePlayerPush(session, msg);
        break;
      case "runnerEvent":
        this.handleRunnerEvent(session, msg);
        break;
      case "partySignal":
        this.handlePartySignal(session, msg);
        break;
      case "ignore":
        handleIgnore(this.host, session, msg);
        break;
      case "packNumbers":
        session.setPackNumbers(msg.on === true);
        break;
      case "query":
        if (msg.what === "itemDesc") this.handleItemDescQuery(session, msg.from, msg.name);
        else if (msg.what === "pack" && "line" in msg && msg.line === true) session.readInLine({ what: "pack" });
        else if (msg.what === "room" || msg.what === "wound") {
          if (msg.line === true) session.readInLine(msg.what === "wound" ? { what: "wound", name: msg.name } : { what: "room" });
        }
        else this.handleQuery(session, msg.what);
        break;
      case "avatarCosmetics": {
        // A client cosmetic (SYS-platform-beta/avatar-cosmetics-format): the whole record, stored at once, outside the game
        // save; the next `self` carries it.
        const player = session.player;
        if (!player) return;
        player.avatarCosmetics = formatCosmetics(cleanCosmetics(msg));
        this.host.playerDb?.setAvatarCosmetics(player.id, player.avatarCosmetics);
        session.syncSelf();
        break;
      }
    }
  }
  /**
   * SYS-platform-beta/client-data-silent (owner s772): the frame `st` / `list` would send, built by the same code, with no command
   * run: no line printed, no prompt, no input recorded, MARGV and the inactivity mark untouched. Read only. Not while a modal
   * editor or a creation step holds the session (no player in the game then).
   */
  handleQuery(session: Session, what: "statSheet" | "shop" | "spellBook" | "bankBook" | "pack"): void {
    const player = session.player;
    if (!player || session.creation.step === "wizard") return;
    if (what === "statSheet") {
      session.send({ type: "statSheet", ...statSheetOf(statusView(player, this.host.gameData)) });
      return;
    }
    if (what === "pack") {
      // key-editor-pack-silent: the frame an open Pack gets, once, for the lists that offer carried items.
      if (session.packOf) session.send({ type: "pack", ...session.packOf(player) });
      return;
    }
    if (what === "spellBook" || what === "bankBook") {
      // The command's own handler, its printed lines dropped: only its frame (spellsShown / bankShown) leaves.
      const word = what === "bankBook" ? "bankbook" : this.host.gameData.classes.get(player.classId)?.castingType === CastingType.Kai ? "powers" : "spells";
      const found = this.host.dispatcher.resolve(word);
      if (!found) return;
      const ctx = this.host.commandContext(session, "");
      found.handler.execute({ ...ctx, args: "", send: () => {} });
      return;
    }
    const list = shopListOf(this.host.commandContext(session, ""));
    session.send(list ? { type: "shop", bank: list.bank, rows: list.rows } : { type: "shop", bank: false, rows: [], none: true });
  }
  /**
   * SYS-platform-beta/vellum-item-description-popover: what `look <item>` would print for an item on the player's own `i` list or
   * this room's `list`, as one `itemDesc` frame (commands/look.ts itemDescOf). Silent and read only, as `handleQuery`.
   */
  handleItemDescQuery(session: Session, from: "pack" | "shop", name: string): void {
    if (!session.player || session.creation.step === "wizard") return;
    session.send({ type: "itemDesc", from, name, ...itemDescOf(this.host.commandContext(session, ""), from, name) });
  }
  /** One typed line: recorded for bug reports (passwords redacted), then run. */
  runTypedLine(session: Session, line: string): void {
    const secret = session.setSuicideOldPending || session.setSuicidePasswordPending || session.suicidePasswordPending;
    session.recordInput(secret ? "[password]" : line);
    // `_EXECUTE_INPUT` : the line clears the inactivity mark before anything else (queued or not).
    session.inactiveMark = false;
    session.lastInputAt = this.host.clock.now();
    if (session.player) this.host.world.touchRoom(session.player.room); // the actor's room before the command (perf-settle-scope)
    this.host.cmds.handleCommand(session, line);
    this.host.syncOccupants({ actor: session, line: secret ? "[password]" : line });
    session.syncDone();
  }
  /**
   * SYS-platform-beta/ws-probe-duplicate: keeps a sign-in (`auth` / `resume`) to run again after a probe, through the password
   * check's async callback. Only the first refusal probes (it takes the entry): the re-run refuses for real if the session answered.
   */
  private withDuplicateProbe(session: Session, run: () => void): void {
    this.host.duplicateRetry.set(session, run);
    run();
  }
  /**
   * SYS-platform-beta/loop-drops-option, LOOPDROPS DATA: the drops of the named monsters, as `rollMonsterLoot` (world/spawn.ts)
   * rolls them: each slot kept iff genrnd(1,100) <= its chance. Ignored unless in the game and the option is DATA.
   */
  private handleDropsQuery(session: Session, names: unknown, ids?: unknown): void {
    if (!session.player || sysopOptions.LOOPDROPS !== 1 || !Array.isArray(names)) return;
    // cap: abuse one frame names at most 200 monsters (the client sends 200 a frame)
    const wanted = new Set(names.slice(0, 200).map((n) => String(n).toLowerCase()));
    const rows = (m: { drops: readonly { itemId: number; chance: number }[] }) =>
      m.drops.flatMap((d) => {
        const item = d.itemId > 0 ? this.host.gameData.items.get(d.itemId as never) : undefined;
        return item ? [{ item: item.name, chance: Math.min(100, Math.max(0, d.chance)) }] : [];
      });
    const monsters: Record<string, { item: string; chance: number }[]> = {};
    for (const m of this.host.gameData.monsters.values()) {
      const key = m.name.toLowerCase();
      if (!wanted.has(key) || monsters[key]) continue;
      monsters[key] = rows(m);
    }
    // loop-drops-same-name-monsters: monsters of one name drop different things, so a client that has the record numbers asks by id too.
    const byId: Record<string, { item: string; chance: number }[]> = {};
    if (Array.isArray(ids)) {
      // cap: abuse one frame asks at most 200 monster ids (the client sends 200 a frame)
      for (const id of ids.slice(0, 200)) {
        const m = typeof id === "number" ? this.host.gameData.monsters.get(id as never) : undefined;
        if (m) byId[String(id)] = rows(m);
      }
    }
    session.send({ type: "drops", monsters, ...(Array.isArray(ids) ? { ids: byId } : {}) });
  }
  /**
   * The picker's realm views (D-021, net/mainMenu.ts): the vanilla main menu's T, G and W for a signed-in account. The token is
   * checked, not spent (nothing changes); the answer is one `menuText`, then the socket closes.
   */
  private handleMenu(session: Session, name: string, token: string, view: unknown, topic = ""): void {
    const db = this.host.playerDb;
    if (!db) return session.sendError("The server cannot reach its saved data right now. Try again in a moment.");
    if (session.player || session.authPending) return session.sendError("You are already signed in.");
    if (this.host.tokenBlocked(session)) return session.sendError(this.host.lockedOut(session, { token: true }));
    const row = token ? db.sessions.findSessionToken(sha256(token)) : undefined;
    const account = name ? db.findAccount(name.trim().slice(0, 20)) : undefined;
    if (!row || !account || row.account_id !== account.id || row.expires_at <= this.host.clock.now()) {
      this.host.recordTokenFailure(session, "menu: bad token");
      return session.sendExpired(this.host.expiredText(db, sha256(token)));
    }
    const banned = this.host.banTextFor(db, session, account.id);
    if (banned) return session.sendExpired(banned);
    if (this.host.needsEmailCode(account.id)) return session.sendExpired(CODE_SIGN_IN_AGAIN);
    if (!MENU_VIEWS.includes(view as MenuView)) return session.sendError("Unknown menu choice.");
    const v = view as MenuView;
    const rows = menuRows(v, this.host.world, this.host.gameData, db);
    session.send({ type: "menuText", view: v, text: menuText(v, this.host.world, this.host.gameData, db, topic), ...(rows ? { rows } : {}) });
    session.closeSide = "server:lobby";
    session.transport.close(1000, "menu");
  }
  /** The player's own push for offline runs: the key, and keeping or dropping this device for the account. */
  /**
   * ADR-0032: forward a party channel signal to current party members, unchanged. Dropped quietly when the sender isn't in
   * the game, the schema refuses it, `to` isn't a member, or the sender's rate is spent (decisions 2 and 4).
   */
  private handlePartySignal(session: Session, msg: Extract<ClientMessage, { type: "partySignal" }>): void {
    const me = session.player;
    if (!me) return;
    const signal = cleanPartySignal(msg.signal);
    if (!signal) return;
    const to = partySignalRecipients(this.host.world, me, msg.to, signal);
    // The rate is spent whether or not anyone gets it, so a sender can't tell a dropped `lost` from one passed on.
    session.partySignalBucket ??= new TokenBucket(PARTY_SIGNAL_RATE.perSecond, PARTY_SIGNAL_RATE.burst, this.host.clock);
    if (!session.partySignalBucket.take()) return;
    if (to.length === 0) return;
    const from = givenName(me);
    for (const m of to) this.host.playerSessions.get(m.id)?.send({ type: "partySignal", from, signal: withOwnRoom(me, signal) });
  }
  /**
   * SYS-platform-beta/test-telemetry-runner-stops: the tab runner's start / stop. "Automation active" for a tab run is exactly
   * this flag (set by "start", cleared by any stop or the socket's end): the server has no other view of a browser's run. Only
   * the stop is counted, and at most RUNNER_EVENT_RATE of them per session, so a client cannot inflate the totals.
   */
  private handleRunnerEvent(session: Session, msg: Extract<ClientMessage, { type: "runnerEvent" }>): void {
    if (!session.player || session.bot || session.offline) return;
    const key = cleanRunnerKey(msg.reason);
    if (key === RUNNER_START_KEY) {
      session.tabRunActive = true;
      return;
    }
    session.tabRunActive = false;
    if (!loadTelemetry.enabled) return;
    session.runnerEventBucket ??= new TokenBucket(RUNNER_EVENT_RATE.perSecond, RUNNER_EVENT_RATE.burst, this.host.clock);
    if (session.runnerEventBucket.take()) loadTelemetry.runnerStopped("tab", key);
  }
  private handlePlayerPush(session: Session, msg: Extract<ClientMessage, { type: "push" }>): void {
    const db = this.host.playerDb;
    if (!db || session.accountId === null || session.offline) return;
    const accountId = session.accountId;
    const reply = (endpoint: string | undefined) => session.send({
      type: "push", op: "status", key: playerVapid(db.settings).publicKey,
      on: !!endpoint && db.settings.playerPushes(accountId).some((d) => d.endpoint === endpoint),
    });
    if (msg.op === "get") return reply(typeof msg.endpoint === "string" ? msg.endpoint : undefined);
    if (msg.op === "unsubscribe") {
      if (typeof msg.endpoint === "string") db.settings.removePlayerPush(msg.endpoint, accountId);
      return reply(typeof msg.endpoint === "string" ? msg.endpoint : undefined);
    }
    if (msg.op !== "subscribe") return;
    const sub = readSubscription(msg.sub);
    // A handful per account: each device the player plays on.
    if (sub && (db.settings.playerPushes(accountId).length < PLAYER_PUSH_MAX || db.settings.playerPushes(accountId).some((d) => d.endpoint === sub.endpoint))) {
      db.settings.addPlayerPush(accountId, sub.endpoint, sub.p256dh, sub.auth);
    }
    reply(sub?.endpoint);
  }
}
