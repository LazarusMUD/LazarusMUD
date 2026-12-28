import { VisitedRooms } from "../player/visitedRooms.js";
import { randomBytes } from "node:crypto";
import { avatarsOn } from "../platform/avatarsFolder.js";
import type { SettleSweep } from "./settleSweep.js";
import type { SessionTransport } from "@lazarus/protocol/transports/sessionTransport";
import type { Player } from "../types/player.js";
import type { ClientOriginals } from "../originals/clientSet.js";
import type { Capability, ChatTag, ClientDropReport, ReplayPoint, ExpMessage, OccupantsMessage, OnlineMessage, PackItemNumbers, PackMessage, PartyMessage, RoomReadMessage, SelfMessage, ServerMessage } from "@lazarus/protocol/messages";
import type { OccupantsView } from "./occupants.js";
import { formatPrompt } from "../commands/statline.js";
import { PALETTE_MARK, resolvePaletteMarks } from "../player/palette.js";
import type { PrfCarry } from "../commands/colors.js";
import type { OperatorOptions } from "../world/operatorOptions.js";
import { dllLine } from "../originals/text.js";
import { currentFactTables } from "../originals/factTables.js";
import { kindNamesOf } from "../originals/worldNames.js";
import { runicName } from "../commands/currency.js";
import { deathHpInForce, inactiveInForce, sysopOptions } from "../data/sysopOptions.js";
import { PieceJoiner } from "@lazarus/protocol/clientSettings";
import { dropCutEscapeAtEnd } from "@lazarus/game-model";

/** A silent read in line order: the pack (automation-inventory-silent), this room or a monster's wound (automation-look-silent). */
export type LineRead = { what: "pack" } | { what: "room" } | { what: "wound"; name: string };

const LOOP_DROPS = ["data", "seen", "off"] as const;

export type CreationState =
  | { step: "none" }
  | { step: "wizard"; accountName: string; accountId: number; /** the slot it creates in (`char_slots.id`) */ userId?: number };

// DLL `_ADD_DELAYED_COMMAND`: walks the pending list; once 9+ are
// pending it prints the slow-down warning, and with 13 pending it prints the refusal and drops
// the new command. Live capture 2026-09-30 (fixtures/shop-price-multi/cmdqueue-t*): first warning
// on the 11th command of a burst, first refusal on the 15th, a refused add prints BOTH lines.
const QUEUE_WARN_PENDING = 9;
// cap: engineering movement queue depth, warn 9 / drop 13 (mmud/docs/DIVERGENCE.md)
const QUEUE_CAP_PENDING = 13;
/** read when sent (module scope would run before boot installs the text). */
const queueWarnText = (): string => dllLine("11b0:21d");
const queueFullText = (): string => dllLine("11b0:249");

/** How much recent traffic a session keeps for a bug report's snapshot (SYS-platform-beta/tester-intake). */
// cap: engineering recent-output buffer lines
const RECENT_OUTPUT_MAX = 300;
/**
 * SYS-platform-beta/ws-resume-replay-gap: numbered game-text frames a character's stream keeps for a resume to replay. A drop is
 * held for the RECONNECT ticks; 200 frames covers a held minute of busy combat and chat several times over.
 */
// cap: engineering replay frames: covers a held minute of busy play
export const REPLAY_KEEP = 200;

/** One character's numbered game text (`Session.stream`): carried to the session that takes the character over. */
export interface OutputStream {
  id: string;
  /** The character it numbers: a different character starts a new stream. */
  player: Player;
  /** The last number given. */
  seq: number;
  /** The last frames sent, oldest first, as sent (`{"seq":N,...}`); the last one is `seq`. Trimmed in batches. */
  ring: string[];
}
// cap: engineering recent-input buffer lines
const RECENT_INPUT_MAX = 60;

/** A numbered text stream's id: random, and only ever told to the one page that reads the stream. */
export const newStreamId = (): string => randomBytes(9).toString("base64url");

/**
 * `suicide-old` / `suicide-new`: SET SUICIDE asks for the password in force, then the new one (SUBST_SUICIDE_OLDPW / _NEWPW); `suicide`: SUICIDE
 * or REROLL asks for it (SUBST_SUICIDE); `disband`: DISBAND GANG asks to be sure (SUBST_DISBAND).
 */
export type SessionQuestion = "suicide-old" | "suicide-new" | "suicide" | "disband";

export class Session {
  player: Player | null = null;
  accountId: number | null = null;
  accountName: string | null = null;
  /** Client-settings parts arriving in pieces (net/clientSettings.ts, automation-settings-server-sync). */
  readonly settingsPieces = new PieceJoiner();
  creation: CreationState = { step: "none" };
  /**
   * The wiped record of the character a no-lives death just deleted (`clearedPlayer`), until the next character enters. The rest of that
   * round still tells this connection (SYS-monster-spellcasting/deleted-char-tail-text, combat/combatEvents.ts `tellDeletedVictim`).
   */
  deletedCharacter: Player | null = null;
  commandQueue: string[] = [];
  quitTicks = 0;
  /**
   * Reconnect grace (SYS-quit-reroll-disconnect/reconnect-grace): null = the link is up; a number = the link dropped and the
   * character is held in play for that many more ticks, then the vanilla hang-up runs (net/server/preAuth.ts tickReconnectGrace).
   */
  heldTicks: number | null = null;
  /**
   * Offline play (ADR-0027): set while the headless runner plays this character on a loopback session. The session counts as
   * held for sign-ins: the player's return takes the character back (GameServer.takeOverHeld).
   */
  offline: import("../offline/offlineRunner.js").OfflineHandle | null = null;
  /** ADR-0032: this socket's party channel rate (made on its first signal). */
  partySignalBucket: import("@lazarus/protocol/rateLimit").TokenBucket | null = null;
  /** SYS-platform-beta/test-telemetry-runner-stops: this socket's tab runner is mid-run (it reported "start", not yet a stop). */
  tabRunActive = false;
  /** The rate of this socket's counted runner stops (made on the first one). */
  runnerEventBucket: import("@lazarus/protocol/rateLimit").TokenBucket | null = null;
  /**
   * SYS-platform-beta/bots-session-path (ADR-0031 d6): the runner plays a bot's character on this session (`offline` is its
   * handle). No time bank, no report card: BOTS off ends it.
   */
  bot = false;
  /**
   * SYS-platform-beta/bots-reentry-down: the bot's run stopped with the character down. It stays in and waits as a player
   * would (it cannot quit at HP < 1), until it is up again or dead; the stop's reason is kept for the wind-down.
   */
  botDownWait: string | null = null;
  /**
   * SYS-platform-beta/bots-quit-no-lap-in-reach: the bot has no plan. It stays in and plans again at `at` (clock ms); `wait` is
   * how long this wait is. Null while it plays.
   */
  botPlanWait: { at: number; wait: number } | null = null;
  /** The bot's run was planned with no weapon in hand (kit.ts `botUnarmed`): it plans again once that changes. */
  botUnarmed = false;
  /**
   * SYS-platform-beta/bots-yield-to-players: the bot gives way once its fight is over: "loop" (a person hunts its loop: it plans
   * another) or "place" (a person under level 4 takes its place in the start area: it leaves the game).
   */
  botYield: "loop" | "place" | null = null;
  /** When the bot's last run began (clock ms) and the wait before it: a run that outlasts that wait starts the waits over. */
  botRunFrom: { at: number; wait: number } | null = null;
  /** SYS-platform-beta/bots-run-notes-logged: the runner note last written to the log for this bot's run. */
  botNoteLogged: string | null = null;
  /** The level the bot's current run started at: a "no route" stop after it trained past that re-plans once (bots-newhaven-skiff-live). */
  botRunLevel: number | null = null;
  /** The highest level the bot has had this session, and when it got there (governor.ts `NEW_BOT_TURN_MS`). */
  botTopLevel: { level: number; at: number } | null = null;
  /** The bot's account id, for a run started after the session's first (`startBotRun`). */
  botAccountId: number | null = null;
  /** The offline run's report while it goes (ADR-0027 decision 5); written to the character's settings as it changes. */
  offlineLog: { playerId: number; report: import("@lazarus/protocol/offlineCard").OfflineReport; savedAt: number; pushed?: boolean } | null = null;
  /** A stop in progress (decision 4): the runner walks out and quits; at 0 ticks the server hangs it up. */
  offlineWindTicks: number | null = null;
  /** The entering client showed the offline card first (protocol `offlineAck`). */
  offlineAck = false;
  /** Clock ms when the socket opened, for the close log's session age (SYS-platform-beta/disconnect-close-logging). */
  openedAt = 0;
  /**
   * SYS-platform-beta/console-connected-since-signin: clock ms when this character entered the game on a sign-in (0 = not in
   * the game). A token resume taking over its own held character carries it, so the console's Connected time survives drops.
   */
  enteredAt = 0;
  /**
   * SYS-platform-beta/load-telemetry-session-split: when this person's play session began, for the load telemetry's session
   * length only (0 = use `enteredAt`). Unlike `enteredAt` it is kept across a password takeover of the held character and
   * across a planned restart (net/restartSessions.ts), so one sitting counts as one session.
   */
  playStartAt = 0;
  /** This session signed in with a saved session token (`handleResume`), not a password. */
  viaResume = false;
  /**
   * A token resume took back its own held character (a reload or a drop inside the reconnect grace, never an autopilot
   * return): the `offline` `get` reply says so, so a reloaded page picks its in-tab run back up
   * (`SYS-platform-beta/travel-run-reload-resume`, owner s482).
   */
  rejoinedHeld = false;
  /** Set just before a server-initiated close ("server:kick", "server:lobby", ...); null = the client or the network closed. */
  closeSide: string | null = null;
  /**
   * SYS-platform-beta/ws-drop-diagnostics: clock ms of the last client frame and the last pong (0 = none yet), and what a
   * keepalive or probe drop saw just before it terminated the socket (logged with `socket_close`). Host plumbing (ADR-0021).
   */
  lastInboundAt = 0;
  lastPongAt = 0;
  dropStats: { lastInboundAgoMs: number | null; lastPongAgoMs: number | null; bufferedAmount: number } | null = null;
  /** SYS-platform-beta/frozen-tab-locks-character: this socket's page answers a beat that asks (its sign-in said `beats`). */
  answersBeat = false;
  /** Run once at this page's next `beat`: the duplicate probes waiting for it. */
  readonly beatWaiters = new Set<() => void>();
  /** The client's report of the drop before this resume (protocol `resume.drop`), logged once the token checks out. */
  dropReport: ClientDropReport | null = null;
  /** SYS-platform-beta/auth-account-lockout-dos: the device key the last `auth` carried (platform/deviceKey.ts). */
  deviceKey: string | null = null;
  /** This socket passed the account-wide lock's Turnstile challenge; a failure after it asks again. */
  challengePassed = false;
  /** `_DAT_1118_0032[user*0xad] & 0x20`: set by an inactivity sweep, cleared by every typed line. */
  inactiveMark = false;
  /** Clock ms of the last typed line (admin console idle time); 0 = none yet. */
  lastInputAt = 0;
  /** The question the next TYPED line answers (one at a time: a later question replaces it, as `usrptr->substt` does). */
  question: SessionQuestion | null = null;
  /** The next typed line is a password: never recorded, never left in the shared input buffer. */
  get asksPassword(): boolean {
    return this.question !== null && this.question !== "disband";
  }
  spLabel = "MA";
  /** race + class experience percentages, for `%X` in a custom status line (undefined = no race or class record). Set by the server with `spLabel`. */
  expSum: number | undefined = undefined;
  /** Installed by the server; null leaves the capabilities message unsent (client-ui-spec §6.1). */
  capabilitiesOf: ((player: Player) => Capability[]) | null = null;
  /** The world's operator knobs (world/operatorOptions.ts); set by the server. */
  operatorOptionsOf: (() => OperatorOptions) | null = null;
  /** The web page's map files' ETags (ClientGameData.tags, client-map-refetch-after-publish); null = no data served. */
  dataTagsOf: (() => Record<string, string>) | null = null;
  /** Ticks per real second (SYS-platform-beta/test-rig-speed); 1 on every real host. Set by the server. */
  gameSpeed = 1;
  private sentCaps: string | null = null;
  private sentServerOptions: string | null = null;
  private sentKindNames: object | null = null;
  /** Installed by the server; null leaves the occupants message unsent (client-ui-spec §6.4). */
  occupants: OccupantsView | null = null;
  private sentOccupants: Omit<OccupantsMessage, "type"> | null = null;
  private sentOnline: string | null = null;
  private sentParty: string | null = null;
  /** Installed by the server; null leaves the exp message unsent. */
  expOf: ((player: Player) => Omit<ExpMessage, "type"> | null) | null = null;
  private sentExp: string | null = null;
  /** Installed by the server; null leaves the self message unsent. */
  selfOf: ((player: Player) => Omit<SelfMessage, "type">) | null = null;
  private sentSelf: string | null = null;
  /** SYS-platform-beta/v15-pack-item-numbers-frame: the cheap key and the numbers for a player (player/packNumbers.ts). */
  packNumbersOf: ((player: Player) => { key: string; build: () => PackItemNumbers[] }) | null = null;
  /** SYS-platform-beta/v15-pack-frame: what `i` prints, as data (commands/inventory.ts `inventoryView`). */
  packOf: ((player: Player) => Omit<PackMessage, "type">) | null = null;
  /** The silent looks (commands/silentLook.ts); `shown` = the terminal has shown the room the character stands in. */
  roomReadOf: ((shown: boolean) => Omit<RoomReadMessage, "type">) | null = null;
  woundReadOf: ((shown: boolean, name: string) => string | null) | null = null;
  private sentPackView: string | null = null;
  /** The client's Pack is open: `packNumbers` and `pack` frames follow (opt-in, per socket). */
  private wantsPackNumbers = false;
  private sentPackKey: string | null = null;
  private sentPack: string | null = null;
  private sentRoom: string | null = null;
  /**
   * The player's room as of the terminal's last view of it (`displayRoom`, or `look` in the dark). The `room` push
   * follows this, not the position: a move the game makes without a room display (a post-move cast teleport such as
   * the 17:3056 squares, a death respawn, F-068) stays hidden until the next view (owner 2026-11-04, ADR-0021: the
   * client never reveals what the game didn't; SYS-platform-beta/client-silent-teleport-reveal).
   */
  private viewedRoom: { map: number; x: number } | null = null;
  private sentPurse: string | null = null;
  /** Client address (the proxy's X-Forwarded-For when trusted), for the per-IP limits. */
  ip = "unknown";
  /** The socket's User-Agent (the Account tab's device label, SYS-platform-beta/account-settings). */
  userAgent: string | undefined = undefined;
  /** The token chain's device this socket signed in on, carried to the next token it is issued. */
  device: import("../data/database.js").TokenDevice | undefined = undefined;
  /** A password check or hash is running on the thread pool; further sign-in messages are refused meanwhile. */
  authPending = false;
  /** Non-null while a suicide-password hash/verify runs: typed lines wait here, in order. */
  inputHold: string[] | null = null;
  /** The server opened the `train stats` editor and no submission or typed command has closed it yet (the FSD editor is modal). */
  statEditorOpen = false;
  /** Each current stat less its base as the editor opened; the save keeps only what changed since. */
  statEditorOffsets: import("../types/player.js").Player["stats"] | null = null;
  /** SHA-256 of this socket's current session token, revoked on `logout`. */
  tokenHash: string | null = null;
  /** When that token was issued (ms): a connected socket's token is renewed at half its life (account-stay-signed-in). */
  tokenIssuedAt = 0;
  /** account-stay-signed-in: this sign-in asked to be kept on the device; its `session` carries a one-time grant. */
  wantsKeep = false;
  /** The picker's slot choice for this sign-in (`auth` / `resume` `slot`); null = the first character. */
  pickSlot: number | null = null;
  /** Recent narrative/error text sent, and recent lines typed (passwords redacted), for bug reports. */
  readonly recentOutput: string[] = [];
  /**
   * SYS-platform-beta/bug-report-output-filtered: the same output less every line of another player's chat (a narrative line
   * whose `ChatTag` is not `mine`). Only this copy may leave the server in a forwarded issue (bugReports.ts `shareableOutput`).
   */
  readonly recentOwnOutput: string[] = [];
  readonly recentInput: string[] = [];
  /** The host channel (user number) this connection holds, from connect to close (`World.reserveChannel`). */
  channel: number | undefined;
  /** The server's carried PRF text, shared by every session (colors.ts `PrfCarry`); unset for a bare session. */
  prfCarry: PrfCarry | undefined;
  constructor(readonly transport: SessionTransport) {}

  recordInput(line: string): void {
    this.recentInput.push(line);
    if (this.recentInput.length > RECENT_INPUT_MAX) this.recentInput.shift();
  }

  private recordOutput(text: string, othersChat: boolean): void {
    for (const line of text.split("\n")) {
      this.recentOutput.push(line);
      if (!othersChat) this.recentOwnOutput.push(line);
    }
    while (this.recentOutput.length > RECENT_OUTPUT_MAX) this.recentOutput.shift();
    while (this.recentOwnOutput.length > RECENT_OUTPUT_MAX) this.recentOwnOutput.shift();
  }

  enqueueCommand(text: string): boolean {
    const pending = this.commandQueue.length;
    if (pending >= QUEUE_WARN_PENDING) this.sendText(queueWarnText());
    if (pending >= QUEUE_CAP_PENDING) {
      this.sendText(queueFullText());
      return false;
    }
    this.commandQueue.push(text);
    return true;
  }

  dequeueCommand(): string | undefined {
    return this.commandQueue.shift();
  }

  /** SYS-platform-beta/perf-settle-scope: a frame went out since the last panel sweep (the server's sweeps clear it). */
  framed = false;

  send(msg: ServerMessage): void {
    this.framed = true;
    // The DLL's PRF buffer is global: text an autocombat tick's cast left in it rides the next tell of ANY player (SYS-spells/resist-line-tick-leak).
    if (this.prfCarry?.text && this.player && this.transport.isOpen && (msg.type === "narrative" || msg.type === "prompt")) {
      const lead = this.prfCarry.text;
      this.prfCarry.text = "";
      this.send({ type: "narrative", text: lead.replace(/\r$/, "") });
    }
    // SYS-platform-beta/content-text-cut-short-escape: a code cut short at the end of this text must not be finished by the next.
    if (msg.type === "narrative" || msg.type === "error" || msg.type === "prompt") {
      const text = dropCutEscapeAtEnd(msg.text);
      if (text !== msg.text) msg = { ...msg, text };
    }
    // A room broadcast's palette marks (player/palette.ts) become this player's colours at the last step.
    if ((msg.type === "narrative" || msg.type === "error") && msg.text.includes(PALETTE_MARK)) {
      msg = { ...msg, text: resolvePaletteMarks(msg.text, this.player ?? undefined) };
    }
    if (msg.type === "narrative" || msg.type === "error" || msg.type === "prompt") {
      this.recordOutput(msg.text, msg.type === "narrative" && !!msg.chat && !msg.chat.mine && msg.chat.ch !== "sysop");
    }
    // SYS-platform-beta/ws-resume-replay-gap: a character's game text is numbered and kept, sent or not (a held link, or one that
    // died before anyone saw it), so a resume can replay what never arrived.
    const frame = (msg.type === "narrative" || msg.type === "error") && this.player ? this.numbered(msg, this.player) : JSON.stringify(msg);
    if (this.transport.isOpen) {
      this.transport.send(frame);
    }
  }

  /** SYS-platform-beta/ws-resume-replay-gap: this character's numbered game text; null until its first frame. */
  stream: OutputStream | null = null;
  /** The `last` point a `resume` sent, for the takeover it leads to (`replayAfter`); cleared once used. */
  resumeLast: ReplayPoint | null = null;

  private numbered(msg: ServerMessage, player: Player): string {
    let s = this.stream;
    if (!s || s.player !== player) {
      s = this.stream = { id: newStreamId(), player, seq: 0, ring: [] };
      this.nameStream();
    }
    const frame = `{"seq":${++s.seq},` + JSON.stringify(msg).slice(1);
    s.ring.push(frame);
    if (s.ring.length > 2 * REPLAY_KEEP) s.ring = s.ring.slice(-REPLAY_KEEP);
    return frame;
  }

  /** SYS-platform-beta/ws-resume-replay-gap: tells this page which stream its numbered frames are in, and where it stands. */
  nameStream(): void {
    const s = this.stream;
    if (!s || !this.transport.isOpen) return;
    this.transport.send(JSON.stringify({ type: "stream", id: s.id, seq: s.seq } satisfies ServerMessage));
  }

  /**
   * SYS-platform-beta/ws-resume-replay-gap: sends every kept frame after `last`, marked `"replay":true`, when `last` is in this
   * stream (a page that saw another stream, or none, gets nothing). Returns how many went out.
   */
  replayAfter(last: ReplayPoint): number {
    const s = this.stream;
    if (!s || last.stream !== s.id || last.seq >= s.seq || !this.transport.isOpen) return 0;
    const first = s.seq - s.ring.length + 1;
    const from = Math.max(0, last.seq + 1 - first);
    for (let i = from; i < s.ring.length; i++) {
      const frame = s.ring[i];
      const comma = frame.indexOf(",");
      this.transport.send(frame.slice(0, comma + 1) + '"replay":true,' + frame.slice(comma + 1));
    }
    return s.ring.length - from;
  }

  /** `chat`: the line's chat channel (SYS-platform-beta/client-chat-pane); the text is unchanged and a carried PRF lead goes out untagged before it. */
  /** `attack`: the line is an attack aimed at this character (SYS-platform-beta/v15-attack-cue); a frame tag only, the text is unchanged. */
  sendText(text: string, chat?: ChatTag, attack?: boolean): void {
    if (attack) this.send(chat ? { type: "narrative", text, chat, attack: true } : { type: "narrative", text, attack: true });
    else this.send(chat ? { type: "narrative", text, chat } : { type: "narrative", text });
  }

  /**
   * An operator broadcast: the line as vanilla's SYSOP SPEAK sends it, tagged with its id for the web client's notices (and the
   * chat pane's sysop channel). `kind: "event"` marks an event notice (SYS-platform-beta/event-shown-once, owner s821): the web
   * client shows it once, in the game text, not also in its notices and Chat. A frame tag only; the text is unchanged.
   */
  sendAnnouncement(text: string, id: number, kind?: "event"): void {
    this.send(kind ? { type: "narrative", text, announce: id, chat: { ch: "sysop" }, kind } : { type: "narrative", text, announce: id, chat: { ch: "sysop" } });
  }

  /** Text that continues the current line (no line erase, no line end), e.g. the quit dots. */
  sendPartial(text: string): void {
    this.send({ type: "narrative", text, partial: true });
  }

  /** Send `capabilities` when the derived set differs from the last one sent on this socket. */
  syncCapabilities(): void {
    if (!this.player || !this.capabilitiesOf) return;
    const caps = this.capabilitiesOf(this.player);
    const key = caps.join(",");
    if (key === this.sentCaps) return;
    this.sentCaps = key;
    this.send({ type: "capabilities", caps });
  }

  /**
   * Send `serverOptions` when the operator knobs differ from the last ones sent on this socket. It carries the sysop's
   * USRCURNM name too, so the client reads coin text by the name the game prints; checked at each prompt, a console
   * change reaches the client by the next one.
   */
  syncServerOptions(): void {
    if (!this.player || !this.operatorOptionsOf) return;
    // SYS-platform-beta/everyday-rates (ADR-0014 §7): the drop, spawn and regen rates ride along (the everyday rate times any event).
    const { expMultiplier, cashMultiplier, dropMultiplier, spawnMultiplier, regenMultiplier, bannerLabel, notice } = this.operatorOptionsOf();
    const automation = sysopOptions.AUTOMATION as boolean; // console-settings: option AUTOMATION (was CLIENT_AUTOMATION)
    const currencyName = runicName();
    const loopDrops = LOOP_DROPS[sysopOptions.LOOPDROPS - 1] ?? "seen";
    const levelBank = sysopOptions.XTRALVL + 1;
    const gameSpeed = this.gameSpeed;
    const avatars = avatarsOn(); // SYS-platform-beta/avatars-server-toggle
    const offline = sysopOptions.OFFPLAY as boolean; // the manual's Autopilot section (offline-intentional-only)
    const dataTags = this.dataTagsOf?.() ?? {};
    const kindNames = kindNamesOf(currentFactTables()?.names); // SYS-platform-beta/world-stat-names
    const deathHp = deathHpInForce(); // the HP a character dies at (SYS-platform-beta/lethal-warning-ignores-death-hp: Travel's Deadly Rooms, never shown)
    const inactiveSeconds = inactiveInForce(); // the inactivity sign-out's cycle (SYS-platform-beta/long-wait-hung-up-inactive)
    const key = JSON.stringify([expMultiplier, cashMultiplier, dropMultiplier, spawnMultiplier, regenMultiplier, automation, currencyName, bannerLabel, notice, loopDrops, levelBank, gameSpeed, avatars, offline, dataTags, deathHp, inactiveSeconds]);
    if (key === this.sentServerOptions && kindNames === this.sentKindNames) return;
    this.sentServerOptions = key;
    this.sentKindNames = kindNames;
    this.send({ type: "serverOptions", expMultiplier, cashMultiplier, dropMultiplier, spawnMultiplier, regenMultiplier, automation, currencyName, bannerLabel, notice, loopDrops, levelBank, gameSpeed, avatars, offline, dataTags, kindNames, deathHp, inactiveSeconds });
  }

  /** The running world's client text set (originals/clientSet.ts); null on a session that never sends it (tests, telnet). */
  originalsOf: (() => ClientOriginals) | null = null;
  private sentOriginals = false;

  /** The hash of the set the client says it holds, from its last `auth`/`resume` (checked only when the set is sent). */
  originalsHeld: unknown = undefined;

  /**
   * SYS-platform-beta/client-matchers-from-server: the client text set, once per socket, when a verified account enters
   * (`enterAccount`, before any game line). Never before sign-in succeeds: a socket that fails auth, resume or Turnstile gets
   * none of the operator's text. The body is left out when the client already holds the set (`originalsHeld` = its hash).
   */
  syncOriginals(): void {
    if (this.sentOriginals || !this.originalsOf) return;
    this.sentOriginals = true;
    const { hash, text, commandWords } = this.originalsOf();
    this.send(this.originalsHeld === hash ? { type: "originals", hash } : { type: "originals", hash, strings: text, commandWords });
  }

  /** The host's btucli (`set interrupt`, F-267): the typed line is dropped, so the client empties its input. */
  clearInput(): void {
    this.send({ type: "clearInput" });
  }

  /** Send `occupants` when the player's view of the room differs from the last one sent on this socket. */
  syncOccupants(sweep?: SettleSweep): void {
    if (!this.player || !this.occupants) return;
    const occ = this.occupants.settle(this.player, sweep);
    if (this.sentOccupants && sameOccupants(occ, this.sentOccupants)) return;
    this.sentOccupants = occ;
    this.send({ type: "occupants", ...occ });
  }

  /** perf-settle-scope shadow check: whether `syncOccupants` would change the view or send a frame now (changes nothing). */
  occupantsStale(sweep: SettleSweep): boolean {
    if (!this.player || !this.occupants) return false;
    const occ = this.occupants.probe(this.player, sweep);
    return !occ || !this.sentOccupants || !sameOccupants(occ, this.sentOccupants);
  }

  /** Send `exp` when the player's experience numbers differ from the last ones sent on this socket. */
  syncExp(): void {
    if (!this.player || !this.expOf) return;
    const e = this.expOf(this.player);
    if (!e) return;
    const key = JSON.stringify(e);
    if (key === this.sentExp) return;
    this.sentExp = key;
    this.send({ type: "exp", ...e });
  }

  /** The terminal just showed the player their own room (the server's `roomViewed` hook). */
  roomViewed(): void {
    if (!this.player) return;
    this.viewedRoom = { map: this.player.room.map, x: this.player.room.x };
    // SYS-platform-beta/visited-rooms-tracking: a room counts once the terminal has shown it, as the `room` push does, so a
    // silent move (client-silent-teleport-reveal, ADR-0021) reveals nothing early.
    (this.player.visited ??= new VisitedRooms()).mark(this.viewedRoom.map, this.viewedRoom.x);
  }

  /**
   * A respawn moved the player and vanilla shows no room (F-068): forget the room shown and sent, so the next look sends
   * `room` even when it is the room sent last (SYS-platform-beta/client-death-save-room).
   */
  forgetRoom(): void {
    this.viewedRoom = null;
    this.sentRoom = null;
  }

  /** Send `room` and `purse` when the last room shown or the carried coins differ from the last ones sent on this socket. */
  syncWhereabouts(): void {
    if (!this.player) return;
    const p = this.player;
    const shown = this.viewedRoom;
    const roomKey = shown ? `${shown.map}:${shown.x}` : null;
    if (shown && roomKey !== this.sentRoom) {
      this.sentRoom = roomKey;
      this.send({ type: "room", map: shown.map, room: shown.x });
    }
    const purse = { copper: p.copper, silver: p.silver, gold: p.gold, platinum: p.platinum, runic: p.runic };
    const purseKey = JSON.stringify(purse);
    if (purseKey !== this.sentPurse) {
      this.sentPurse = purseKey;
      this.send({ type: "purse", ...purse });
    }
  }

  /** The visited set this socket sent in full (a new character on the socket sends its own in full), and how much of its `added`. */
  private visitedFor: VisitedRooms | null = null;
  private sentVisited = 0;

  /** Send `visited`: the full set once per socket, then the rooms first entered since (SYS-platform-beta/visited-rooms-tracking). */
  syncVisited(): void {
    const v = this.player?.visited;
    if (!v) return;
    if (v !== this.visitedFor) {
      this.visitedFor = v;
      this.sentVisited = v.added.length;
      this.send({ type: "visited", full: true, maps: v.encode() });
      return;
    }
    if (this.sentVisited === v.added.length) return;
    const add = v.added.slice(this.sentVisited);
    this.sentVisited = v.added.length;
    this.send({ type: "visited", full: false, add });
  }

  /** `command` lines received on this socket: the total the `done` count runs against. */
  linesIn = 0;
  /** Of those, the silent reads (`LineRead`). */
  private readsIn = 0;
  /** The reads not answered yet: how many `command` lines came before each. */
  private readonly reads: { after: number; read: LineRead }[] = [];
  private sentDone = 0;

  /**
   * Send `done` when more of this socket's lines have finished (SYS-platform-beta/nav-runner-sync). A line in the delay
   * queue, held behind a password check, or a move waiting on its delay (`pendingMove`) is still running.
   */
  syncDone(): void {
    const running = this.commandQueue.length + (this.inputHold?.length ?? 0) + (this.player?.pendingMove != null ? 1 : 0);
    const commandsDone = this.linesIn - this.readsIn - running;
    while (this.reads.length > 0 && this.reads[0]!.after <= commandsDone) this.answerRead(this.reads.shift()!.read);
    const done = commandsDone + this.readsIn - this.reads.length;
    if (done <= this.sentDone) return;
    this.sentDone = done;
    this.send({ type: "done", lines: done });
  }

  private answerRead(read: LineRead): void {
    if (!this.player) return;
    if (read.what === "pack") {
      if (this.packOf) this.send({ type: "pack", ...this.packOf(this.player), read: true });
      return;
    }
    // A quit counting down refuses every typed line but `break` (server/commands.ts), so a look too.
    if (this.quitTicks > 0) {
      this.send(read.what === "wound" ? { type: "woundRead", name: read.name, line: null } : { type: "roomRead", state: "refused", floor: null });
      return;
    }
    const { room } = this.player;
    const shown = this.viewedRoom !== null && this.viewedRoom.map === room.map && this.viewedRoom.x === room.x;
    if (read.what === "wound") {
      this.send({ type: "woundRead", name: read.name, line: this.woundReadOf?.(shown, read.name) ?? null });
      return;
    }
    if (!this.roomReadOf) return;
    const seen = this.roomReadOf(shown);
    if (seen.state !== "refused" && seen.state !== "elsewhere") {
      // The list is the look's "Also here:" line, as `roomViewed` sets it. The room itself was shown already: no mark, no `room` frame.
      this.occupants?.viewed(this.player);
      this.syncOccupants();
    }
    this.send({ type: "roomRead", ...seen });
  }

  /** A numbered silent read: answered in `syncDone`, once every line before it has finished. */
  readInLine(read: LineRead): void {
    this.reads.push({ after: this.linesIn - this.readsIn, read });
    this.linesIn++;
    this.readsIn++;
    this.syncDone();
  }

  /** Send `self` when the player's spellbook differs from the last one sent on this socket. */
  syncSelf(): void {
    if (!this.player || !this.selfOf) return;
    const v = this.selfOf(this.player);
    const key = JSON.stringify(v);
    if (key === this.sentSelf) return;
    this.sentSelf = key;
    this.send({ type: "self", ...v });
  }

  /** The client opened (`on`) or closed its Pack. Opening always sends the numbers once; closing stops them. */
  setPackNumbers(on: boolean): void {
    this.wantsPackNumbers = on;
    this.sentPackKey = null;
    this.sentPack = null;
    this.sentPackView = null;
    this.syncPackNumbers();
  }

  /**
   * Send `packNumbers` while the Pack is open and the numbers differ from the last ones sent. The build (a player copy per item) runs
   * only when the cheap key moved, and only at the prompt sweep, never per tick.
   */
  syncPackNumbers(): void {
    this.syncPack();
    if (!this.wantsPackNumbers || !this.player || !this.packNumbersOf) return;
    const { key, build } = this.packNumbersOf(this.player);
    if (key === this.sentPackKey) return;
    this.sentPackKey = key;
    const items = build();
    const body = JSON.stringify(items);
    if (body === this.sentPack) return;
    this.sentPack = body;
    this.send({ type: "packNumbers", items });
  }

  /**
   * SYS-platform-beta/v15-pack-frame: send `pack` (what `i` prints) while the Pack is open and it differs from the last one sent.
   * Rides the Pack's opt-in and the same prompt-sweep call sites as `packNumbers`; the view is a walk over the player's own items.
   */
  private syncPack(): void {
    if (!this.wantsPackNumbers || !this.player || !this.packOf) return;
    const view = this.packOf(this.player);
    const body = JSON.stringify(view);
    if (body === this.sentPackView) return;
    this.sentPackView = body;
    this.send({ type: "pack", ...view });
  }

  /**
   * Send `online` when the game's player list differs from the last one sent on this socket. Never to a loopback runner
   * (`offline`): no runner reads it, and the cost grows runners x players (`SYS-platform-beta/bots-loopback-panel-need`,
   * ADR-0029). The player's return takes the character onto a new session, which gets the list as usual.
   */
  syncOnline(players: OnlineMessage["players"], key: string): void {
    if (!this.player || this.offline || key === this.sentOnline) return;
    this.sentOnline = key;
    this.send({ type: "online", players });
  }

  /** Send `party` when what PARTY would show differs from the last one sent on this socket (client-group-panel). */
  syncParty(view: Omit<PartyMessage, "type">): void {
    if (!this.player) return;
    const key = JSON.stringify(view);
    if (key === this.sentParty) return;
    this.sentParty = key;
    this.send({ type: "party", ...view });
  }

  /**
   * The prompt line, after the client panels catch up with it. `listener`: the prompt follows a line about someone else (a
   * room broadcast); the line and the prompt text are vanilla and go out at once, but the panel syncs wait for the server's
   * next sweep (after the command, or the tick end), so a crowded room's round reruns them once per listener, not once per
   * line per listener (SYS-platform-beta/load-crowd-listener-prompt-sync, owner s572).
   */
  sendPrompt(sweep?: SettleSweep, listener = false): void {
    if (!this.player) return;
    if (listener) {
      this.panelsDirty = true;
      this.sendPromptFor(this.player);
      return;
    }
    this.syncPanels(sweep);
    this.sendPromptFor(this.player);
  }

  /** A listener's prompt left the panel syncs to the server's sweep, which has just settled `occupants` (SYS-platform-beta/load-crowd-listener-prompt-sync). */
  flushPanels(): void {
    if (!this.panelsDirty || !this.player) return;
    this.panelsDirty = false;
    this.syncCapabilities();
    this.syncServerOptions();
    this.syncExp();
    this.syncWhereabouts();
    this.syncVisited();
    this.syncSelf();
    this.syncPackNumbers();
  }

  /** load-crowd-listener-prompt-sync: a listener's prompt went out without the panel syncs (`flushPanels` sends them). */
  private panelsDirty = false;

  private syncPanels(sweep?: SettleSweep): void {
    this.panelsDirty = false;
    // Every path that can change the set (sign-in, creation, level, items, spells) ends in a
    // prompt, so checking here sends it before the first prompt and on every change.
    this.syncCapabilities();
    this.syncServerOptions();
    // Experience changes (kills, level, train, death) likewise end in a prompt.
    this.syncExp();
    // Likewise every room view and every arrive/leave/spawn/death line a player is sent.
    // Changes the terminal didn't announce are held back (OccupantsView).
    this.syncOccupants(sweep);
    // Moves, deposits, pickups and purchases all end in a prompt too.
    this.syncWhereabouts();
    this.syncVisited();
    // Learning and forgetting spells end in a prompt too.
    this.syncSelf();
    // Gets, drops, wears and stat changes end in a prompt too (only while the Pack is open).
    this.syncPackNumbers();
  }

  /** The prompt line of `p` alone, with none of the syncs: also the wiped record's after a deletion (`deletedCharacter`). */
  sendPromptFor(p: Player): void {
    this.send({
      type: "prompt",
      hp: p.hp,
      maxHp: p.maxHp,
      // The mana (or kai) the prompt prints: `sp` / `maxSp` (+0x5f7 / +0x5f5). `ma` / `maxMa` are legacy fields nothing
      // keeps current (maxMa is never set), and the client's mana rules read these two (s250).
      ma: p.sp,
      maxMa: p.maxSp,
      resting: p.resting,
      text: formatPrompt(p.hp, p.maxHp, p.sp, p.maxSp, p.statlineMode, p, this.spLabel, { expSum: this.expSum }),
    });
  }

  /**
   * `kept`: the credential was good and is still good; only the entry was refused (a duplicate, the CHARSONLINE cap, a full
   * realm, a pending deletion). The client keeps its session token and goes back to the picker with the reason.
   */
  sendError(text: string, kept = false): void {
    this.send(kept ? { type: "error", text, kept: true } : { type: "error", text });
  }

  /**
   * The stored sign-in no longer works (revoked, expired, or a ban): `expired` tells the web client to go back to the
   * sign-in form with `text`, whatever its wording (audit gap 8: the text says why).
   */
  sendExpired(text: string): void {
    this.send({ type: "error", text, expired: true });
  }

  /** The reason for the hang-up that follows (`closing`); `expired`: the sign-in is gone too. */
  sendClosing(text: string, expired = false): void {
    this.send(expired ? { type: "closing", text, expired: true } : { type: "closing", text });
  }
}

const sameList = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Two `occupants` views send the same message (what comparing their JSON did, field by field; PERF-1). `settle` builds
 * a fresh object every call, so the one kept is never changed after it is sent.
 */
function sameOccupants(a: Omit<OccupantsMessage, "type">, b: Omit<OccupantsMessage, "type">): boolean {
  if (a === b) return true; // OccupantsView.list returns the last object when nothing changed (load-occupants-crowd-quadratic)
  if (a.fighting !== b.fighting || !sameList(a.players, b.players) || !sameList(a.monsters, b.monsters) || !sameList(a.hostile, b.hostile)) return false;
  if (!a.looks || !b.looks) return a.looks === b.looks;
  return a.looks.length === b.looks.length && a.looks.every((x, i) => x === b.looks![i] || JSON.stringify(x) === JSON.stringify(b.looks![i])); // PERF: cached looks compare by identity
}
