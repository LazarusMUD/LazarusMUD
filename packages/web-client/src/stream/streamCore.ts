import { parseExpTable } from "@lazarus/automation/model/stream/expTable";
import { LineBuffer } from "./line-buffer.js";
import { isServerMessage, type MessageTypes } from "@lazarus/protocol/serverMessage";
import { stripAnsi } from "@lazarus/automation/model/stream/ansi-strip";
import { applyCachedOriginals, pageStorage, receiveOriginals } from "./originalsCache.js";
import { GameState, REFUSED_LINES_KEPT, createInitialState } from "@lazarus/automation/model/stream/game-state";
import { isLightOut, litLight, litLightLead, withoutBurntLight, type LightOuts } from "@lazarus/automation/nav/lightOut";
import { carriedNow, processLine, exitsLine, respawnedLine, floorItems, woundOf, notifyCommand, answerDone, wealthLine, purseCopper, sneakLine, quitLine, createLineParser, holdUp } from "@lazarus/automation/model/stream/matchers";
import { RoomGraph, roomKey } from "@lazarus/automation/model/stream/room-graph";
import { applyVisited } from "./visited.js";
import { RoomTracker } from "./room-tracker.js";
import { addFoundExits, foundExitDirection, foundKey, isSecretExit, liveExitsGone, liveExitsShown, secretsShown } from "../nav/secrets.js";
import { FormDetector, FormMode, FormFieldValues } from "./form-detector.js";
import type { StatEditorData } from "../components/StatEditor.js";
import type { CreationStartData, NameCheckResult } from "../components/CharacterCreationWizard.js";
import { parseCapabilities } from "../capabilities.js";
import { parseDrops, parseDropsById } from "@lazarus/automation/nav/drops";
import { parseDeaths } from "@lazarus/automation/model/deaths/deaths";
import { parseServerOptions } from "@lazarus/automation/model/serverOptions";
import { gameNow, setGameSpeed } from "@lazarus/automation/model/gameClock";
import { setCurrencyName } from "@lazarus/automation/model/currency";
import { noteDataTags } from "../gameData.js";
import { bareName, hereList, parseOccupants } from "@lazarus/automation/model/occupants";
import { PartyDrops, type DownWait } from "@lazarus/automation/automation/droppedMembers";
import { inactiveAlert } from "@lazarus/automation/automation/inactiveAlert";
import { KeyDoorFollow } from "@lazarus/automation/automation/keyDoorFollow";
import { ExitFollow } from "@lazarus/automation/automation/partyExit";
import { NoEffectMemory } from "@lazarus/automation/automation/noEffect";
import type { ItemCureTable } from "@lazarus/automation/automation/itemUse";
import { burdenOf } from "../modules/burden.js";
import { givenName, parseParty } from "@lazarus/automation/model/party";
import { applyPartySignal, keepDeadly, parsePartySignal } from "@lazarus/automation/model/partySignal";
import { isLandingPhrase, landingFloors, QuestLearner, type QuestDetectors, type QuestLandings } from "@lazarus/automation/nav/questLearn";
import { learnQuestFloors } from "../nav/questStore.js";
import { BuffSourceLearner, castSegments } from "@lazarus/automation/nav/buffSources";
import type { BuffCast } from "@lazarus/automation/nav/buffNames";
import { lookOf } from "@lazarus/automation/model/avatar/look";
import { useSentOf } from "@lazarus/automation/automation/useLearn";
import { parseChatTag, type ChatTag } from "../chat/chatTag.js";
import { parsePack, parsePackNumbers } from "./packNumbers.js";
import { parseStatSheet } from "./statSheet.js";
import { parseBankBook } from "./bankBook.js";
import { parseSpellBook } from "./spellBook.js";
import { addAppraisal, parseAppraise, parseShopSaid, parseShop } from "./shop.js";

/** Game lines kept for the runner (`GameState.heardTail`). */
const HEARD_TAIL = 12;

/**
 * The server messages this core leaves alone (SYS-platform-beta/server-message-unchecked-cast): the socket, sign-in and stream bookkeeping the
 * connection hook reads, and the account, settings and request replies their own pages read. `handle`'s switch takes every
 * other type, so a type added to `ServerMessage` fails the typecheck until it is handled there or named here.
 */
type StreamCoreIgnores = MessageTypes<
  | "session" | "link" | "beat" | "stream" | "closing" | "offline" | "push" | "settings" | "menuText" | "characters"
  | "accountAck" | "accountInfo" | "emailStatus" | "codeSent" | "codeAck" | "recoveryCode" | "playerRequests" | "ignoreList"
  | "requestAnswered" | "requestsSeen" | "bugReportAck" | "serverFacts" | "signupInfo" | "accountExport" | "itemDesc"
>;
/**
 * v15-attack-cue: a tagged line this long after the last one starts a new round of blows (`GameState.attackRound`). One round's
 * blows land in one server tick (ms apart); rounds are whole ticks apart (1 s at the closest, 5 s in a steady fight). Kept above
 * the badge's 650 ms swing, so swings never overlap.
 */
// cap: internal above the 650 ms swing; rounds are 1 s apart
export const ATTACK_ROUND_GAP_MS = 750;

/**
 * What the stream tells its owner beyond the game state. The browser (`useStreamTap`) turns these into React state; the
 * headless runner (ADR-0027, `headless/HeadlessClient.ts`) listens to `state` and `firstPrompt` only.
 */
export interface StreamEvents {
  /** The game state changed (a new object each time). */
  state(state: GameState): void;
  /** A game line, ANSI stripped. */
  line(stripped: string): void;
  /** The connection's first game prompt (once per socket). */
  firstPrompt(): void;
  form(form: { mode: FormMode; values: FormFieldValues } | null): void;
  statEditor(data: StatEditorData): void;
  creationStart(data: CreationStartData): void;
  /** Creation is over (a narrative or prompt arrived): its sheet closes. */
  creationEnd(): void;
  creationError(text: string): void;
  nameCheck(result: NameCheckResult): void;
  characterLost(): void;
  /** An operator broadcast (`announce`): its words are not game lines. */
  announce(id: number, text: string): void;
  /**
   * A chat line (the message's `chat` tag, SYS-platform-beta/client-chat-pane), ANSI stripped: a copy for the Chat pane. The
   * line still reaches the terminal and the matchers as before; `announce` is the operator announcement's id, if it is one.
   */
  chat(tag: ChatTag, text: string, announce?: number): void;
  /**
   * SYS-platform-beta/client-respawn-auto-look (owner s561): a respawn left the room unknown (vanilla shows none, F-068); the
   * owner sends `look` once, so the panels fill from the game's own answer. Once per live respawn line, at the prompt after
   * it. Not for a replayed line, a respawn the first prompt's prime already looks after, or one whose room is known by then.
   */
  respawnLook(): void;
  /**
   * SYS-platform-beta/resume-after-grace-notice: the server answered the automatic resume with `graceEnded` (the character was
   * entered afresh). Raised from the stream, so a frame that came before the page's listeners were attached (the connection
   * hook buffers it) still reaches the notice.
   */
  graceEnded(): void;
  /**
   * SYS-platform-beta/console-test-tools: the character was put in another room from outside the game. Raised before that room's
   * frames, at once and not through the state, so the owner's run is off before it can plan from there.
   */
  moved(): void;
  /**
   * SYS-platform-beta/loop-waits-in-the-dark (owner s881: silent, no timer): what is carried may be wrong (a light burnt out, or
   * the room is dark with a light counted). The owner sends the `pack` query: no line typed, nothing printed. The answer replaces
   * the carried items, so a shop trip that is due starts.
   */
  askPack(): unknown; // `false`: not sent, so no answer is coming
  /**
   * SYS-platform-beta/automation-look-silent: a runner's silent room read found a room the terminal has not shown, or one that can be
   * seen again where the terminal still says dark or blind. The owner types one real `look`, so the terminal shows it.
   */
  lookAgain(): void;
}

/** How long `checkPack` waits for an answer before it asks again. */
// cap: engineering a reply takes one round trip
const PACK_ANSWER_MS = 5_000;

/** The run's stop note for `moved`: what happened, not who did it. */
export const MOVED_STOP = "Stopped: moved to another room.";

export interface StreamCoreOptions {
  /** The wall clock (`lookCard.at`, `resetSession`); injectable for the headless runner and tests. */
  now?: () => number;
  /** The held-partial-line flush delay (LineBuffer); the browser's default when omitted. */
  flushDelay?: number;
  /** Where the `originals` set is cached (originalsCache.ts); the page's localStorage when omitted. */
  storage?: () => Storage | null;
}

/** The `self` push's `upSpells`, when it is one well-formed entry per `upLines` line in the same order; else null (the lines alone). */
export function upSpellsOf(raw: unknown, lines: readonly string[]): GameState["upSpells"] {
  if (!Array.isArray(raw) || raw.length !== lines.length) return null;
  const out: { line: string; short: string | null; name: string }[] = [];
  for (const [i, r] of (raw as ({ line?: unknown; short?: unknown; name?: unknown } | null)[]).entries()) {
    if (!r || r.line !== lines[i] || typeof r.name !== "string") return null;
    out.push({ line: lines[i], short: typeof r.short === "string" && r.short ? r.short : null, name: r.name });
  }
  return out;
}

/**
 * The client's stream parser and game state, free of React and the DOM (ADR-0027 decision 1): the one decoder of the
 * engine's messages, shared by the browser tab and the headless runner, so an offline character reads the game exactly
 * as the tab would. Long-lived across sockets: `beginSocket` starts a connection's per-socket state.
 */
export class StreamCore {
  private _state: GameState = createInitialState();
  private parser = createLineParser();
  /** The last command sent was a quit not yet answered: the downed gate's line is then its refusal. */
  private quitAsked = false;
  /** The last command sent, trimmed (v15-bar-live-states: which press an already-cast line answered). */
  private lastSent = "";
  private tracker: RoomTracker | null = null;
  private graph: RoomGraph | null = null;
  /** party-buff-names-from-casts: learns which spell put an `st` line on whom (null until the cast table loads). */
  private buffLearner: BuffSourceLearner | null = null;
  /** nav-quest-step-earned: the lines the game prints once a quest stage is reached (nav.json `questDetectors`); none until loaded. */
  private questLearner: QuestLearner | null = null;
  /** nav-quest-darkwood-landing: the moves only a reached quest stage makes (nav.json `questLandings`); none until loaded. */
  private questLandings: QuestLandings = {};
  /** The phrase last typed in a room a landing leaves from: a script's teleport is silent, so the new room shows only at the next look. */
  private landingPhrase: { from: string; text: string } | null = null;
  /** runner-burnout-phantom-lamp: each light's burn-out line (nav.json `lightOuts`); none until loaded. */
  private lightOuts: LightOuts | null = null;
  /** Every light's name, lower case (the catalogue's `light` items); none until loaded. */
  private lights: ReadonlySet<string> = new Set();
  /** `askPack`s of this socket not answered yet: only that many `pack` frames replace the carried items. */
  private packAsks = 0;
  /** When the last of them was sent. */
  private packAskedAt = 0;
  /** This dark spell's `askPack` is done (one per spell; a room seen again ends it). */
  private darkAsked = false;
  /** automation-cures-beyond-poison-review (b): what each item cures (GameState `itemCures`), kept across connections. */
  private itemCures: ItemCureTable = {};
  private formDetector: FormDetector | null = null;
  private lineBuffer: LineBuffer | null = null;
  /** Lines of earlier sockets this one numbers on from (`beginSocket`'s resume); the engine's `done` counts from 0. */
  private lineBase = 0;
  /** `GameState.refusals` when the last line finished. */
  private refusalsAtDone = 0;
  /** The last `done` count, and the silent reads answered since it. */
  private linesAtDone = 0;
  private readsAtDone = 0;
  private creationActive = false;
  private transcriptHold = false;
  // Per socket:
  private prompted = false;
  /**
   * SYS-platform-beta/client-respawn-auto-look: a live respawn line was read and its look is still to go out (at the next
   * prompt). Per socket: a new socket's first prompt primes `l` anyway (CharacterView primeRef), so a respawn that the old
   * socket never answered is looked after there, and a resume's replayed respawn line ("replay":true) never arms this.
   */
  private respawnLookDue = false;
  /** Set once this socket gets the engine's `room` message: from then on the map stops guessing from room names. */
  private serverRoom = false;
  /** A "Sneaking..." line since the last room change: a move without one was made unseen-sneak-less. */
  private sneakMoved = false;
  /** What the game showed of the room's exits since the last prompt (nav/secrets.ts). */
  private shownExits: { line: string[]; searched: string[] } = { line: [], searched: [] };
  private readonly decoder = new TextDecoder();
  private readonly now: () => number;
  private readonly flushDelay: number | undefined;

  constructor(private readonly events: Partial<StreamEvents> = {}, opts: StreamCoreOptions = {}) {
    this.now = opts.now ?? gameNow;
    this.flushDelay = opts.flushDelay;
    this.storage = opts.storage ?? pageStorage;
    applyCachedOriginals(this.storage()); // client-matchers-from-server: matchers work from the first line on a cached set
  }

  private readonly storage: () => Storage | null;
  /** When the last live attack-tagged line landed (`ATTACK_ROUND_GAP_MS`). */
  private lastAttackAt = Number.NEGATIVE_INFINITY;

  get state(): GameState {
    return this._state;
  }

  get roomTracker(): RoomTracker | null {
    return this.tracker;
  }

  get roomGraph(): RoomGraph | null {
    return this.graph;
  }

  /**
   * SYS-platform-beta/party-drops-session-memory: who dropped out of the party in this room, and the leader to rejoin, for the
   * whole session. Every runner reads this one memory (`shareDrops`), so a run started after a member dropped still aids, holds
   * and invites. Stepped here on each state change that touches what it reads; a runner never steps it.
   */
  readonly partyDrops = new PartyDrops(() => localStorage);

  /** When this client last sent a line, the player's or the runner's (the server counts either), or entered the game. */
  private lastLineAt = 0;
  /** The knocked-out member this client has waited for so long without a line that the inactivity sign-out is near, or null. */
  readonly inactiveAlert = (): DownWait | null => {
    const now = this.now();
    return inactiveAlert(this.partyDrops.downWait(now), this.lastLineAt, now, this._state.serverOptions?.inactiveSeconds);
  };

  /**
   * SYS-platform-beta/nav-key-door-party, the member's half: the follow-through past a key door its leader went through
   * (a follower numbered above its leader is left behind when the room is not in the leader's trail, s639). Fed each line while following; the member's auto-combat sends its `next`.
   */
  readonly keyDoor = new KeyDoorFollow();
  /** SYS-platform-beta/party-typed-exits, the member's half: following the leader through a typed exit it asked about. */
  readonly exitFollow = new ExitFollow();
  /**
   * automation-no-effect-handling (owner s683): what failed on which monster, one per connection, shared by Travel, loops and
   * Auto-Combat. A new connection (a log off, then on) or a fresh entry starts it over; a resumed socket keeps it.
   */
  readonly noEffect = new NoEffectMemory();

  private set(next: GameState): void {
    const prev = this._state;
    this._state = next;
    if (next.currentRoomId !== prev.currentRoomId) {
      this.keyDoor.moved();
      // nav-quest-darkwood-landing: a phrase that prints the same text either way, but lands here only past the stage.
      const typed = this.landingPhrase && this.landingPhrase.from === prev.currentRoomId ? this.landingPhrase.text : this.lastSent;
      this.landingPhrase = null;
      const landed = next.characterName ? landingFloors(this.questLandings, prev.currentRoomId, next.currentRoomId, typed) : [];
      if (landed.length) learnQuestFloors(next.characterName, landed);
    }
    if (
      next.party !== prev.party || next.playerDrops !== prev.playerDrops || next.invitesReceived !== prev.invitesReceived ||
      next.currentRoomId !== prev.currentRoomId || next.roomDark !== prev.roomDark || next.occupants !== prev.occupants ||
      next.monstersInRoom !== prev.monstersInRoom || next.hp !== prev.hp || next.sessionDeaths !== prev.sessionDeaths ||
      next.downPings !== prev.downPings || next.upPings !== prev.upPings || next.kicked !== prev.kicked || next.playersOnline !== prev.playersOnline ||
      next.heavyMoves !== prev.heavyMoves || next.weight !== prev.weight || next.encumbrance !== prev.encumbrance || next.purse !== prev.purse ||
      next.heavyCalls !== prev.heavyCalls || next.leaderCalls !== prev.leaderCalls || next.heldMoves !== prev.heldMoves || next.freedLines !== prev.freedLines || next.upLines !== prev.upLines
    ) {
      const burden = burdenOf(next);
      this.partyDrops.step({
        party: next.party, roomPlayers: hereList(next).players.map(bareName), playerDrops: next.playerDrops, roomDark: next.roomDark,
        room: next.currentRoomId, self: next.characterName, hp: next.hp, invitesReceived: next.invitesReceived, deaths: next.sessionDeaths,
        downPings: next.downPings, upPings: next.upPings, kicked: next.kicked, deathHp: next.serverOptions?.deathHp, heavyMoves: next.heavyMoves, heldMoves: next.heldMoves, freedLines: next.freedLines, holdUp: holdUp(next.upLines), burden: burden?.percent ?? null, carriedWeight: burden?.current ?? null, copper: next.purse?.copper ?? null, heavyCalls: next.heavyCalls, leaderCalls: next.leaderCalls, online: next.playersOnline.length ? next.playersOnline.map((p) => givenName(p.name).toLowerCase()) : null,
      }, this.now());
    }
    this.events.state?.(next);
    this.darkCheck(prev, next);
  }

  /** The cast table has loaded (nav.json `buffCasts`): learn buff spells from the cast lines from now on. */
  setBuffCasts(casts: readonly BuffCast[]): void {
    this.buffLearner = new BuffSourceLearner(casts);
  }

  /** The quest-line table has loaded (nav.json `questDetectors`): learn the character's quest stages from the lines it is shown. */
  setQuestDetectors(detectors: QuestDetectors): void {
    this.questLearner = Object.keys(detectors).length ? new QuestLearner(detectors) : null;
  }

  /** The quest-landing table has loaded (nav.json `questLandings`): a move only a reached stage makes raises the floor too. */
  setQuestLandings(landings: QuestLandings): void {
    this.questLandings = landings;
  }

  /** The item-cure table has loaded (nav.json `items`, `itemCureTable`): the Cure Items list routes by it (owner pick 4a, s686). */
  setItemCures(table: ItemCureTable): void {
    this.itemCures = table;
    this.set({ ...this._state, itemCures: table });
  }

  /** The burn-out table has loaded (nav.json `lightOuts`): a light that goes out leaves the carried items at once. */
  setLightOuts(table: LightOuts): void {
    this.lightOuts = Object.keys(table).length ? table : null;
  }

  /** The catalogue has loaded (nav.json `items`): which carried items are lights, for `askPack` (lower-case names). */
  setLights(names: ReadonlySet<string>): void {
    this.lights = names;
  }

  private askPack(): void {
    if (!this.events.askPack) return;
    this.packAsks++;
    this.packAskedAt = this.now();
    if (this.events.askPack() === false) this.packAsks--;
  }

  /**
   * A trip is being looked at (Travel, a pick's confirmation, a map room): read the pack the same silent way, so the plan isn't
   * judged from an old `i`. Nothing more is asked while an ask is unanswered, unless it is so old that no answer is coming (the
   * server drops one asked with no character in the game). Stable, so effects can call it.
   */
  readonly checkPack = (): void => {
    if (this.packAsks > 0 && this.now() - this.packAskedAt < PACK_ANSWER_MS) return;
    this.packAsks = 0;
    this.askPack();
  };

  /** In the dark: the pack is asked for once with a light counted, and again when the game says a light isn't there. */
  private darkCheck(prev: GameState, next: GameState): void {
    if (!next.roomDark) {
      this.darkAsked = false;
      return;
    }
    const refused = next.itemMissing !== prev.itemMissing &&
      Object.entries(next.itemMissing).some(([name, n]) => n > (prev.itemMissing[name] ?? 0) && this.lights.has(name));
    if (!refused && (this.darkAsked || !next.inventory.some((i) => this.lights.has(i.name.toLowerCase())))) return;
    this.darkAsked = true;
    this.askPack();
  }

  /** `who`'s learned buff lines that are gone (they wore off): the record goes with them. */
  private forgetBuffs(who: string, before: readonly string[] | null | undefined, after: readonly string[]): Partial<GameState> {
    const gone = (before ?? []).filter((l) => !after.includes(l));
    return this.buffLearner?.forget(who, gone) ? { buffSources: this.buffLearner.entries() } : {};
  }

  /** The map graph has loaded: build the tracker (walking a secret exit finds it, nav/secrets.ts) and place the player. */
  setGraph(graph: RoomGraph): void {
    this.graph = graph;
    const tracker = new RoomTracker(graph);
    tracker.onExitUsed = (from, exit) => {
      // A live-state exit (trap, guard) walked through is there now, so it loses a gone mark too.
      if (isSecretExit(exit) || exit.exitType === 9 || exit.exitType === 0x10) addFoundExits(this._state.characterName, [foundKey(from.key, exit.direction)]);
    };
    this.tracker = tracker;
    // A `room` push can beat the graph (it's megabytes): place the player now, and redraw the map.
    const room = this._state.currentRoomId;
    if (room) {
      tracker.setCurrentRoom(room);
      this.set({ ...this._state });
    }
  }

  resetSession(): void {
    const now = this.now();
    this.set({
      ...this._state,
      sessionXp: 0,
      sessionKills: 0,
      sessionStartTime: now,
      sessionDamageDealt: 0,
      sessionDamageTaken: 0,
      sessionHitsDealt: 0,
      sessionHitsTaken: 0,
      sessionDodges: 0,
      sessionCrits: 0,
      sessionBestHit: 0,
      sessionDeaths: 0,
      sessionGoldGain: 0,
      sessionWealthSnapshots: [],
      sessionEvents: [],
    });
  }

  /** A command was sent (the parser, the quit flow, the tracker and the form detector watch them); `line` is its number (`sendLine`). */
  sendCommand(command: string, line?: number): void {
    this.lastLineAt = this.now();
    notifyCommand(command, this.parser, line);
    // v15-attack-cue: the pinned attack line stands until the next command (owner s698)
    if (this._state.attackLine) this.set({ ...this._state, attackLine: "" });
    // v15-bar-live-states: a cast refusal stands under its key until the next command.
    this.lastSent = command.trim();
    this.partyDrops.sent(command, this.now());
    // nav-quest-darkwood-landing: the move a landing phrase makes is silent; keep the phrase until the room changes.
    const room = this._state.currentRoomId;
    if (room && isLandingPhrase(this.questLandings, room, this.lastSent)) {
      this.landingPhrase = { from: room, text: this.lastSent };
    }
    if (this._state.castRefusal) this.set({ ...this._state, castRefusal: null });
    // A cast you sent (automation-light-late-recast: a hand cast of a light spell counts as the light going up).
    const cast = /^(?:c|cast|invo|invoke)\s+(\S+)/i.exec(command.trim());
    if (cast) {
      const word = cast[1].toLowerCase();
      this.set({ ...this._state, castsTyped: { ...this._state.castsTyped, [word]: (this._state.castsTyped[word] ?? 0) + 1 } });
    }
    // A use you or the runner sent (automation-item-use-learned-items): its reply decides whether the item is learned.
    const use = useSentOf(command, this._state);
    if (use) this.set({ ...this._state, useSent: use });
    // A new quit: the last one's interrupt or refusal no longer stands (the leave dialog waits for this one's answer).
    const isQuit = /^(q|quit)$/i.test(command.trim());
    this.quitAsked = isQuit;
    if (isQuit && this._state.quitting !== null) this.set({ ...this._state, quitting: null, quitBeats: 0 });
    this.tracker?.onMovement(command);
    this.formDetector?.notifyCommand(command);
  }

  /** The transcript hold ended (the permadeath sheet's "Back to characters"). */
  endTranscript(): void {
    this.transcriptHold = false;
  }

  /** The creation sheet was closed by the player. */
  dismissCreation(): void {
    this.creationActive = false;
  }

  /**
   * A new connection: fresh game state and per-socket parsing state. `resume` (an automatic resume of the same character after
   * a drop, SYS-platform-beta/ws-resume-keeps-automation): the game state is kept, so the drivers carry on, and the line count
   * goes on from `lineBase` (the dropped socket's lines, all read as finished); the server's pushes then bring it current. A
   * resume the server answers with `graceEnded` entered the character afresh: `freshEntry` clears what that session ended.
   */
  beginSocket(resume?: { lineBase: number }): void {
    this.endSocket();
    this.lineBase = resume?.lineBase ?? 0;
    // A fresh connection may be another character: its learned buff spells start over (the state's do too).
    if (!resume) {
      this.lastLineAt = this.now(); // a resumed session keeps the server's count, so it keeps this one
      this.buffLearner?.forgetAll();
      this.partyDrops.reset();
      this.keyDoor.moved();
      this.exitFollow.reset();
      this.noEffect.clear();
    }
    this.set(resume ? { ...this._state, linesDone: this.lineBase, relinks: this._state.relinks + 1 } : { ...createInitialState(), itemCures: this.itemCures });
    this.creationActive = false;
    this.transcriptHold = false;
    this.prompted = false;
    this.respawnLookDue = false;
    this.serverRoom = false;
    this.sneakMoved = false;
    this.shownExits = { line: [], searched: [] };
    this.packAsks = 0;
    this.linesAtDone = 0;
    this.refusalsAtDone = this._state.refusals;
    this.readsAtDone = 0;
    this.darkAsked = false;

    const formDetector = new FormDetector();
    formDetector.onFormDetected((mode, values) => this.events.form?.({ mode, values }));
    formDetector.onFormDismissed(() => this.events.form?.(null));
    this.formDetector = formDetector;
    this.lineBuffer = new LineBuffer((rawLine) => this.onLine(rawLine), this.flushDelay);
  }

  /**
   * SYS-platform-beta/resume-fresh-entry-stale-state (s556 kic): a resume kept the game state for the held character
   * (`beginSocket`'s resume), but the server entered it afresh. The fight, rest, quit, party and room contents the page knew
   * ended with the old session; the that closed the fight went to a dead socket, so a kept `inCombat` froze the
   * run and auto-combat ("engaged", nothing to send). Those are cleared here; the entry's own pushes (room, look, prompt, party)
   * fill them again. The counters the drivers diff against (lines, drops, invites, casts…) and the session totals are kept:
   * the drivers carry on (ws-resume-keeps-automation), and a counter set back to 0 would hide their next events.
   */
  private freshEntry(): void {
    this.noEffect.clear();
    this.set({
      ...this._state,
      inCombat: false,
      combatTarget: "",
      enemyCondition: null,
      enemyTier: null,
      enemyHealthPercent: null,
      resting: false,
      meditating: false,
      sneaking: null,
      sneakBlocked: false,
      quitting: null,
      quitBeats: 0,
      party: null,
      partyWaits: {},
      partyResumes: {},
      loopStarts: {},
      monstersInRoom: [],
      occupants: null,
      itemsOnGround: [],
      floorRoom: null,
    });
  }

  /** The `pack` frame as the `i` it stands for (coins first, as listed), and no light lit when none is listed as readied. */
  private carriedOf(pack: NonNullable<GameState["pack"]>): Partial<GameState> {
    const item = (i: { name: string; count: number; slot?: string | null }) => ({ name: i.name, quantity: i.count, slot: i.slot ?? null });
    const lit = this._state.litLight?.toLowerCase();
    const burning = !lit || pack.items.some((i) => i.slot !== null && i.name.toLowerCase() === lit);
    // An unchanged listing keeps its arrays, so what is worked out from them (useTravel's traveller) isn't worked out again.
    const same = (old: GameState["inventory"], now: GameState["inventory"]) =>
      old.length === now.length && old.every((o, i) => o.name === now[i].name && o.quantity === now[i].quantity && o.slot === now[i].slot) ? old : now;
    const inventory = same(this._state.inventory, [...pack.coins, ...pack.items].map(item));
    const keys = same(this._state.keys, pack.keys.map(item));
    return { ...carriedNow(this._state, inventory, keys), ...(burning ? {} : { litLight: null }) };
  }

  /** The connection closed: drop its line buffer (a held partial line is discarded, as before). */
  endSocket(): void {
    this.lineBuffer?.dispose();
    this.lineBuffer = null;
    this.formDetector = null;
  }

  private onLine(rawLine: string): void {
    const stripped = stripAnsi(rawLine);
    if (stripped.length === 0 && rawLine.length === 0) return;
    this.events.line?.(stripped);

    // party-buff-names-from-casts: the cast lines name the spell behind a buff line (nav/buffSources.ts).
    // Only in a party: the tags show nowhere else, and a headless bot on its own pays nothing per line (perf guard).
    if (this.buffLearner && this._state.party) {
      const me = givenName(this._state.characterName).toLowerCase();
      let learned = false;
      for (const seg of castSegments(rawLine)) learned = this.buffLearner.feed(seg, me) || learned;
      if (learned) this.set({ ...this._state, buffSources: this.buffLearner.entries() });
    }

    // nav-quest-step-earned: a line only a reached quest stage prints raises the character's floor (nav/questLearn.ts).
    if (this.questLearner && this._state.characterName) {
      const learned = this.questLearner.feed(stripped);
      if (learned.length) learnQuestFloors(this._state.characterName, learned);
    }

    // runner-burnout-phantom-lamp: the game takes a burnt-out light from the pack; until the next `i` the client still had it, and
    // Travel planned `light` + `search` with it (nav/lightOut.ts).
    // runner-shared-lamp-line: a line several lights share (8604) drops the one last seen lit (heard before the table loads too).
    const litLead = litLightLead();
    const lit = litLead && stripped.includes(litLead) ? litLight(stripped) : null;
    // runner-shared-lamp-line, automation-carried-light: the light last seen lit (GameState `litLight`), until it goes out.
    if (lit) this.set({ ...this._state, litLight: lit });
    else if (this.lightOuts) {
      if (isLightOut(stripped, this.lightOuts)) {
        const inventory = this._state.inventory.length ? withoutBurntLight(stripped, this._state.inventory, this.lightOuts, this._state.litLight) : null;
        // out: nothing is lit until the next "You lit the"
        this.set({ ...this._state, ...(inventory ? { inventory } : {}), litLight: null });
        this.askPack();
      }
    }

    // nav-key-door-party: only while following (perf guard: a bot on its own pays nothing per line).
    if (this._state.party?.following) {
      const g = this._state;
      const exits = g.currentRoomId ? this.graph?.rooms.get(g.currentRoomId)?.exits : undefined;
      this.keyDoor.hear(stripped, {
        following: g.party!.following, gate: (dir) => exits?.find((e) => e.direction.toLowerCase() === dir)?.gate,
        items: [...g.inventory, ...g.keys].map((i) => i.name),
      }, this.now());
    }

    const sneak = sneakLine(stripped);
    if (sneak) {
      if (sneak.moved) this.sneakMoved = true;
      // A refusal is "not now", not the room: the next sneak answer, whatever it is, replaces it
      // (SYS-platform-beta/autocombat-sneak-retry-stall).
      this.set({ ...this._state, sneaking: sneak.sneaking, sneakBlocked: sneak.blocked === true });
    }

    // The quit meditation, for the shell's leave flow (SYS-platform-beta/companions-leave-all): its start, beats, end.
    const quit = quitLine(stripped);
    if (quit) {
      const g = this._state;
      let next = g;
      if ("downed" in quit) {
        if (this.quitAsked) next = { ...g, quitting: "refused" };
        this.quitAsked = false;
      } else if ("quit" in quit) {
        this.quitAsked = false;
        next = { ...g, quitting: quit.quit, quitBeats: quit.quit === "meditating" ? 0 : g.quitBeats };
      } else if (g.quitting === "meditating") next = { ...g, quitBeats: g.quitBeats + 1 };
      if (next !== g) this.set(next);
    }

    // Secret exits the game shows (nav/secrets.ts): the exits line and SEARCH's found-an-exit lines are
    // credited to the room the player is in at the next prompt, after the move's `room` push.
    const found = foundExitDirection(stripped);
    if (found) this.shownExits.searched.push(found);
    if (stripped.trim()) {
      const g = this._state;
      // Not announced on its own: the next state change carries it, as in the hook before the split.
      this._state = { ...g, heardCount: g.heardCount + 1, heardTail: [...g.heardTail, stripped.trim()].slice(-HEARD_TAIL) };
    }
    const updates = processLine(stripped, this._state, this.parser);
    // v15-bar-live-states: a cast refusal (already cast this round; can't use that spell) as printed, and the command it answered.
    if (updates && ((updates.castLocks ?? 0) > this._state.castLocks || (updates.castRefused ?? 0) > this._state.castRefused))
      updates.castRefusal = { line: stripped.trim(), after: this.lastSent };
    if (updates?.exits && exitsLine(stripped)) this.shownExits.line = updates.exits as string[];
    if (updates) {
      const tracker = this.tracker;
      // SYS-platform-beta/client-stale-room-after-death: a respawn is the one line that clears the room. A tracker that kept it gave
      // the room of the death back at the next line read as a room's name (it empties `exits`, which counts as a room shown below).
      if (updates.currentRoomId === null) tracker?.forget();
      if (this.serverRoom && updates.exits && tracker) {
        // The engine's `room` message places the player; the room text only refreshes the view. The name is the map's
        // too: the text guess once took an `i` line for it (the encumbrance line, client-death-marker-roomname).
        updates.currentRoomId = tracker.currentRoomKey;
        const named = updates.currentRoomId ? this.graph?.rooms.get(updates.currentRoomId)?.name : undefined;
        if (named) updates.roomName = named;
      } else if (updates.roomName && updates.exits && tracker) {
        tracker.onRoomDetected(updates.roomName, updates.exits as string[], null);
        updates.currentRoomId = tracker.currentRoomKey;
      } else if (updates.exits && tracker) {
        const name = updates.roomName ?? this._state.roomName;
        if (name) {
          tracker.onRoomDetected(name, updates.exits as string[], null);
          updates.currentRoomId = tracker.currentRoomKey;
        }
      }
      this.set({ ...this._state, ...updates });
    }
  }

  /** One message from the engine (a JSON frame, or raw text from a pre-JSON path). */
  handle(data: string | ArrayBuffer): void {
    const lineBuffer = this.lineBuffer;
    if (!lineBuffer) return;
    let raw: string;
    if (typeof data === "string") raw = data;
    else if (data instanceof ArrayBuffer) raw = this.decoder.decode(data);
    else return;

    // A frame that is not JSON is text from a pre-JSON path: the terminal's own. JSON that is not a message is dropped
    // (SYS-platform-beta/server-message-unchecked-cast): no handler meets a frame without a string `type`.
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.formDetector?.processRawData(raw);
      lineBuffer.feed(raw);
      return;
    }
    if (!isServerMessage(parsed)) return;
    const msg = parsed;
    try {
      switch (msg.type) {
        case "narrative": {
          this.endCreation();
          const eventNotice = typeof msg.announce === "number" && (msg as { kind?: string }).kind === "event";
          // An operator broadcast goes to the notices, not the line matchers (its words are not game lines). An event notice
          // (`kind: "event"`, SYS-platform-beta/event-shown-once, owner s821) is shown once, in the game text: not the notices, not Chat.
          if (typeof msg.announce === "number") { if (!eventNotice) this.events.announce?.(msg.announce, String(msg.text)); }
          // A replayed line (ws-resume-replay-gap) is one this page never read: the matchers read it once, as if live
          // (ws-resume-replay-state: skipping them left a lost in the drop unread, so auto-combat stood "fighting").
          else {
            // client-respawn-auto-look: only a live respawn arms the look; a replayed one is an old death, its look long sent
            // or the resume's own (the server's rejoin look, the first prompt's prime).
            if (msg.replay !== true && String(msg.text).split("\n").some((l) => respawnedLine(stripAnsi(l).replace(/\r/g, "")))) this.respawnLookDue = true;
            lineBuffer.feed(msg.partial ? msg.text : msg.text + "\n");
            // The `? exp` table (typed or the time-to-level card's quiet ask): kept for the card (model/stream/expTable.ts).
            const expTable = msg.partial ? null : parseExpTable(String(msg.text));
            if (expTable) this.set({ ...this._state, expTable: { ...this._state.expTable, ...expTable } });
          }
          // v15-attack-cue: a live line the server tagged as an attack on this character is pinned until the next command;
          // a replayed one is an old blow (the resume's catch-up), not one landing now.
          if (msg.attack === true && msg.replay !== true) {
            const line = stripAnsi(String(msg.text)).replace(/\r/g, "").trim();
            if (line) {
              // A new round of blows: the first tagged line after a quiet gap (one round's blows share a server tick).
              const at = this.now();
              const round = at - this.lastAttackAt >= ATTACK_ROUND_GAP_MS;
              this.lastAttackAt = at;
              if (round || line !== this._state.attackLine)
                this.set({ ...this._state, attackLine: line, attackRound: this._state.attackRound + (round ? 1 : 0) });
            }
          }
          if (this.events.chat && msg.chat !== undefined && !eventNotice) {
            // The pane's copy; an absent or malformed tag is not chat (chat/chatTag.ts).
            const tag = parseChatTag(msg.chat);
            const text = stripAnsi(String(msg.text)).replace(/\r/g, "").replace(/\s+$/, "");
            if (tag && text) this.events.chat(tag, text, typeof msg.announce === "number" ? msg.announce : undefined);
          }
          break;
        }
        case "prompt":
          this.endCreation();
          // A prompt ends its line: the next narrative can arrive in the same tick (a kill's
          // the coin-drop line follows the killing round's prompt), and held for
          // the flush delay it would join the prompt and miss its matcher.
          lineBuffer.feed(msg.text);
          lineBuffer.flush();
          {
            const tracker = this.tracker;
            const here = tracker?.currentRoom;
            const shown = this.shownExits;
            if (here && (shown.line.length || shown.searched.length)) {
              addFoundExits(
                this._state.characterName,
                [...secretsShown(here, shown.line, shown.searched), ...liveExitsShown(here, shown.line, shown.searched)],
                liveExitsGone(here, shown.line, shown.searched),
              );
            }
            this.shownExits = { line: [], searched: [] };
            tracker?.onPrompt();
          }
          {
            // The prompt message carries the real maximum; the prompt text has only current HP.
            const maxHp = typeof msg.maxHp === "number" && msg.maxHp > 0 ? { maxHp: msg.maxHp } : {};
            // The same for mana: the text's figure is only the highest seen so far (the mana % rules need the real one).
            const maxMa = typeof msg.maxMa === "number" && msg.maxMa > 0 ? { maxMa: msg.maxMa } : {};
            // A room display ended: its floor is the room the `room` push (sent before the prompt) placed the player in.
            const floor = this._state.floorRoom === null && this._state.currentRoomId ? { floorRoom: this._state.currentRoomId } : {};
            this.set({ ...this._state, ...maxHp, ...maxMa, ...floor, prompts: this._state.prompts + 1 });
          }
          // The connection's first game prompt: the player is in. Once per socket, so a reconnect primes again.
          if (!this.prompted) {
            this.prompted = true;
            // client-respawn-auto-look: the prime's own `l` fills the room; a second look would be a double.
            this.respawnLookDue = false;
            this.events.firstPrompt?.();
          } else if (this.respawnLookDue) {
            this.respawnLookDue = false;
            // The room may be known already (the player typed look first, or a look in flight answered): then none is due.
            if (!this._state.currentRoomId) this.events.respawnLook?.();
          }
          break;
        case "graceEnded":
          // SYS-platform-beta/resume-fresh-entry-stale-state: this resume entered the character afresh (the grace ran out or the
          // engine restarted), so the page's view of the fight, the room and the party is stale.
          this.freshEntry();
          this.events.graceEnded?.();
          break;
        case "moved":
          this.events.moved?.();
          break;
        case "error":
          if (this.creationActive) this.events.creationError?.(msg.text);
          else lineBuffer.feed(msg.text + "\n"); // error frames are whole lines (only narrative is ever partial)
          break;
        case "statEditor":
          this.events.statEditor?.(msg);
          break;
        case "capabilities":
          this.set({ ...this._state, caps: parseCapabilities(msg.caps) });
          break;
        case "originals":
          // client-matchers-from-server: the world's text the matchers read lines by (sent at sign-in, before any game line).
          if (receiveOriginals(this.storage(), msg.hash, msg.strings, msg.commandWords) === "missing") console.warn("originals: server named a set this client does not hold", msg.hash);
          break;
        case "serverOptions":
          // The sysop's name for the fifth currency, for every reader of coin text (currency.ts).
          setCurrencyName(msg.currencyName);
          noteDataTags(msg.dataTags); // client-map-refetch-after-publish
          const options = parseServerOptions(msg);
          setGameSpeed(options.gameSpeed ?? 1); // SYS-platform-beta/test-rig-speed: 1 on every real host
          this.set({ ...this._state, serverOptions: options });
          break;
        case "drops": {
          // SYS-platform-beta/loop-drops-option: the engine answers a `dropsQuery` only in its `data` mode.
          const drops = parseDrops(msg.monsters);
          const byId = parseDropsById(msg.ids);
          this.set({ ...this._state, loopDrops: { ...this._state.loopDrops, ...drops }, loopDropsById: { ...this._state.loopDropsById, ...byId } });
          break;
        }
        case "packNumbers": {
          // SYS-platform-beta/v15-pack-item-numbers-screen: what the Pack shows per item (interface/packNumbers.tsx).
          const packNumbers = parsePackNumbers(msg.items);
          if (packNumbers) this.set({ ...this._state, packNumbers });
          break;
        }
        case "pack": {
          // SYS-platform-beta/v15-pack-frame: what `i` prints, as data, for the Lazarus Pack screen (interface/PackScreen.tsx).
          // A runner's or the entry's own read (automation-inventory-silent) is marked; it settles no unmarked ask.
          // Counted before the parse: the engine numbered it as a line even when its frame is refused here.
          const read = msg.read === true;
          if (read) this.readsAtDone++;
          const pack = parsePack(msg);
          if (!pack) break;
          const asked = read || this.packAsks > 0;
          if (asked && !read) this.packAsks--;
          this.set({ ...this._state, pack, ...(asked ? this.carriedOf(pack) : {}) });
          break;
        }
        case "roomRead": {
          // SYS-platform-beta/automation-look-silent: what a `look` here would show now, asked by a runner. The `occupants` frame, when
          // the list changed, came just before. It says nothing about whether the character can act, so `cannotAct` stays.
          this.readsAtDone++;
          const st = this._state;
          if (msg.state === "seen") {
            const items = msg.floor === null ? [] : floorItems(msg.floor);
            if (items) this.set({ ...st, itemsOnGround: items, floorRoom: st.currentRoomId });
          } else if (msg.state === "dark") this.set({ ...st, tooDark: st.tooDark + 1, roomDark: true });
          else if (msg.state === "blind") this.set({ ...st, blindLooks: st.blindLooks + 1, blind: true });
          else if (msg.state === "refused" || msg.state === "elsewhere") this.set({ ...st, unreadRooms: st.unreadRooms + 1 });
          if (msg.state === "elsewhere" || (msg.state === "seen" && (st.roomDark || st.blind))) this.events.lookAgain?.();
          break;
        }
        case "woundRead": {
          // SYS-platform-beta/automation-look-silent: the health line `look <foe>` would print, asked by the wound stop.
          this.readsAtDone++;
          const wound = msg.line === null ? null : woundOf(this._state, msg.name, msg.line);
          if (wound) this.set({ ...this._state, ...wound });
          break;
        }
        case "statSheet": {
          // SYS-platform-beta/v15-statsheet-frame: what `st` just printed, as data, for the Lazarus Stat Sheet.
          const statSheet = parseStatSheet(msg);
          if (statSheet) this.set({ ...this._state, statSheet });
          break;
        }
        case "bankBook": {
          // SYS-platform-beta/v15-bank-frame: the book(s) `bankbook` just printed, as data, for the Lazarus Bank screen.
          const bankBook = parseBankBook(msg);
          if (bankBook) this.set({ ...this._state, bankBook });
          break;
        }
        case "spellBook": {
          // SYS-platform-beta/v15-spellbook-screen: what `spells` / `powers` just printed, as data, for the Lazarus Spell Book.
          const spellBook = parseSpellBook(msg);
          if (spellBook) this.set({ ...this._state, spellBook });
          break;
        }
        case "shop": {
          // SYS-platform-beta/v15-shop-screen: what `list` just printed, as data, for the Lazarus Shop (interface/ShopScreen.tsx).
          const shopList = parseShop(msg);
          if (shopList) this.set({ ...this._state, shopList: { ...shopList, roomId: this._state.currentRoomId } });
          break;
        }
        case "appraise": {
          // SYS-platform-beta/v15-shop-screen: a price `appraise` printed; the Shop's Sell tab shows it beside the item.
          const a = parseAppraise(msg);
          if (a) this.set({ ...this._state, appraisals: addAppraisal(this._state.appraisals, { ...a, roomId: this._state.currentRoomId }) });
          break;
        }
        case "shopSaid": {
          // SYS-platform-beta/lazarus-buy-sell-parity: the game's answer to a buy, sell or appraise in a shop; the Shop shows it under Shopkeeper Said.
          const line = parseShopSaid(msg);
          if (line) this.set({ ...this._state, shopSaid: { roomId: this._state.currentRoomId, line } });
          break;
        }
        case "deaths":
          // SYS-platform-beta/death-history: the answer to the Deaths section's `deathsQuery`.
          this.set({ ...this._state, deaths: parseDeaths(msg.deaths) });
          break;
        case "occupants": {
          const occupants = parseOccupants(msg);
          if (occupants) this.set({ ...this._state, occupants });
          break;
        }
        case "online": {
          // SYS-platform-beta/who-autorefresh: the server pushes the list; a typed `who` still updates it too.
          const players = Array.isArray(msg.players)
            ? (msg.players as { name: unknown; title: unknown; word?: unknown; bot?: unknown }[]).map((p) => ({
                name: String(p.name),
                title: String(p.title),
                ...(typeof p.word === "string" ? { word: p.word } : {}),
                ...(p.bot === true ? { bot: true as const } : {}),
              }))
            : [];
          this.set({ ...this._state, playersOnline: players });
          break;
        }
        case "party": {
          // SYS-platform-beta/client-group-panel: what PARTY would print, pushed on change.
          const party = parseParty(msg);
          if (party) this.set({ ...this._state, party, partyDeadly: keepDeadly(this._state.partyDeadly, party) });
          break;
        }
        case "partySignal": {
          // SYS-platform-beta/party-channel (ADR-0032): a party member's client tells ours something, out of band.
          const signal = parsePartySignal(msg.signal);
          if (signal && typeof msg.from === "string") {
            const who = msg.from.trim().toLowerCase();
            const gone = signal.kind === "buffs" ? this.forgetBuffs(who, this._state.partyBuffs[who]?.up, signal.up) : {};
            this.set({ ...this._state, ...applyPartySignal(this._state, msg.from, signal, this.now()), ...gone });
          }
          break;
        }
        case "room": {
          // The map places the player by the engine's room number, not by matching the room's name.
          const map = Number(msg.map);
          const room = Number(msg.room);
          if (Number.isInteger(map) && Number.isInteger(room)) {
            this.serverRoom = true;
            // Before the graph has loaded there's no tracker yet; the graph's load picks the room up from the state.
            this.tracker?.setCurrentRoom(roomKey(map, room));
            const moved = this._state.currentRoomId !== null && this._state.currentRoomId !== roomKey(map, room);
            // A move that printed no "Sneaking..." was made in the open, as the player sees it.
            const sneak = moved ? { sneakBlocked: false, ...(this.sneakMoved ? {} : { sneaking: false }) } : {};
            const left = moved ? { shopSaid: null } : {}; // lazarus-buy-sell-parity: the shop's last answer goes on leaving the shop
            if (moved) this.sneakMoved = false;
            const named = this.graph?.rooms.get(roomKey(map, room))?.name;
            this.set({ ...this._state, currentRoomId: roomKey(map, room), ...sneak, ...left, ...(named ? { roomName: named } : {}) });
          }
          break;
        }
        case "visited": {
          // SYS-platform-beta/visited-rooms-tracking: the full set once per socket, then the rooms first entered since.
          const visitedRooms = applyVisited(this._state.visitedRooms, msg);
          if (visitedRooms) this.set({ ...this._state, visitedRooms });
          break;
        }
        case "purse": {
          // The Pack's wealth follows deposits, withdrawals, pickups and purchases, as `i` would print it.
          const wealth = wealthLine(msg);
          if (wealth !== null) {
            const purse = { copper: Number(msg.copper), silver: Number(msg.silver), gold: Number(msg.gold), platinum: Number(msg.platinum), runic: Number(msg.runic) };
            this.set({ ...this._state, wealth, copper: purseCopper(msg), purse });
          }
          break;
        }
        case "self": {
          // The travel runner's view of the character (nav-engine-push): the spellbook, and the carried weight (nav-loot-pickup).
          const spells = Array.isArray(msg.spells)
            ? (msg.spells as Record<string, unknown>[]).map((s) => ({
                short: String(s.short), name: String(s.name), mana: Number(s.mana) || 0, heals: s.heals === true,
                attack: s.attack === "monster" || s.attack === "room" ? (s.attack as "monster" | "room") : null,
                heal: healOf(s.heal),
                onUser: s.onUser === true, onParty: s.onParty === true,
                ...(typeof s.selfCast === "boolean" ? { selfCast: s.selfCast } : {}),
                ...(typeof s.onMonster === "boolean" ? { onMonster: s.onMonster } : {}), cures: s.cures === true, lasting: s.lasting === true, ...(s.altersStats === true ? { altersStats: true } : {}), ...(s.frees === true ? { frees: true } : {}), ...(s.clearsSight === true ? { clearsSight: true } : {}), ...(s.defends === true ? { defends: true } : {}), ...(Array.isArray(s.ends) ? { ends: s.ends.map(String) } : {}), ...(typeof s.lights === "boolean" ? { lights: s.lights } : {}),
                wearOff: typeof s.wearOff === "string" ? s.wearOff : null,
                ...(s.upLine === null || typeof s.upLine === "string" ? { upLine: s.upLine as string | null } : {}),
                ...(s.castLine === null || typeof s.castLine === "string" ? { castLine: s.castLine as string | null } : {}),
                healAmount: healOf(s.healAmount),
              }))
            : [];
          const w = msg.weight as { carried?: unknown; max?: unknown } | undefined;
          const weight = w && Number.isInteger(w.carried) && Number.isInteger(w.max) ? { carried: w.carried as number, max: w.max as number } : null;
          // The name too, so per-character storage (danger list, death marker) never waits on `st` (client-character-name-source).
          const name = typeof msg.name === "string" && msg.name.trim() ? { characterName: msg.name.trim() } : {};
          // The class, so the loop runner's class trainers never wait on `st` either (nav-stat-goal-no-trainer-trip).
          const cls = typeof msg.className === "string" && msg.className.trim() && msg.className !== "Unknown" ? { className: msg.className.trim() } : {};
          // The panel's avatar (SYS-platform-beta/avatar-compositor).
          const look = lookOf(msg.look);
          // What `st` shows of the active spells (buff-recast-while-active): the buff keeper's start and wear-off view.
          const upLines = Array.isArray(msg.upLines) ? { upLines: (msg.upLines as unknown[]).map(String) } : {};
          // Which spell prints each of them (buff-strip-server-names); null from an older engine, or when it doesn't match the lines.
          const upSpells = upLines.upLines ? upSpellsOf(msg.upSpells, upLines.upLines) : null;
          const worn = upLines.upLines ? this.forgetBuffs("self", this._state.upLines, upLines.upLines) : {};
          // Strength and Picklocks for the door odds (nav-door-odds-from-stats); the lasting sight for dark rooms (nav-dark-search-race-sight).
          const doorStats = Number.isInteger(msg.str) && Number.isInteger(msg.picklocks) ? { doorStats: { str: msg.str as number, picklocks: msg.picklocks as number } } : {};
          const sight = Number.isInteger(msg.sight) ? { sight: msg.sight as number } : {};
          // What lowers a monster's damage to this character (lethal-warning-ignores-death-hp), for Travel's Deadly Rooms.
          const guard = Number.isInteger(msg.dr) && Number.isInteger(msg.magicRes) ? { guard: { ...(Number.isInteger(msg.ac) ? { ac: msg.ac as number } : {}), dr: msg.dr as number, magicRes: msg.magicRes as number, ...(msg.antiMagic === true ? { antiMagic: true as const } : {}) } } : {};
          const traps = Number.isInteger(msg.traps) ? { traps: msg.traps as number } : {};
          // The gang `who` shows on the player's own row (chat-fixed-channel-tabs); absent = none.
          const gang = typeof msg.gang === "string" && msg.gang.trim() ? msg.gang.trim() : null;
          this.set({ ...this._state, spells, weight, ...name, ...cls, ...upLines, upSpells, ...worn, ...(look ? { look } : {}), ...doorStats, ...sight, ...guard, ...traps, gang });
          break;
        }
        case "lookAt": {
          // SYS-platform-beta/avatar-others-look: the card beside the terminal. A malformed look draws the silhouette, never a guess.
          if (typeof msg.name !== "string" || !msg.name.trim()) break;
          const prev = this._state.lookCard;
          const lookCard = { name: msg.name.trim(), look: msg.look === null ? null : lookOf(msg.look), room: this._state.currentRoomId, n: (prev?.n ?? 0) + 1, at: this.now() };
          this.set({ ...this._state, lookCard });
          break;
        }
        case "done":
          // The line's output came first: settle any held partial line before the runner reads the state.
          lineBuffer.flush();
          answerDone(this.parser, Number.isInteger(msg.lines) ? this.lineBase + msg.lines : Infinity);
          if (Number.isInteger(msg.lines)) {
            // A line that finished with no refusal said went through, whatever it was (nav-confused-still-tries-to-leave).
            // A silent read says nothing about whether the character can act.
            const commands = msg.lines - this.linesAtDone - this.readsAtDone;
            const from = this.linesAtDone;
            this.linesAtDone = msg.lines;
            this.readsAtDone = 0;
            const went = commands > 0 && this._state.cannotAct && this._state.refusals === this.refusalsAtDone;
            // Which lines were refused (refused-cure-item-not-retried). Finished together with fewer refusals than lines, none is named.
            const said = this._state.refusals - this.refusalsAtDone;
            const refused = commands > 0 && said >= commands ? Array.from({ length: msg.lines - from }, (_, i) => this.lineBase + from + 1 + i) : [];
            this.refusalsAtDone = this._state.refusals;
            this.set({
              ...this._state, linesDone: this.lineBase + msg.lines, ...(went ? { cannotAct: false } : {}),
              ...(refused.length ? { refusedLines: [...this._state.refusedLines, ...refused].slice(-REFUSED_LINES_KEPT) } : {}),
            });
          }
          break;
        case "exp":
          // The experience bar: the server pushes what `exp` prints; a typed `exp` still updates it too.
          this.set({
            ...this._state,
            xpTotal: Number(msg.xp),
            level: Number(msg.level),
            xpNeeded: Number(msg.needed),
            xpBanked: typeof msg.banked === "number" ? msg.banked : 0,
            xpLevelTotal: Number(msg.total),
            xpPercent: Number(msg.percent),
          });
          break;
        case "clearInput":
          // `set interrupt` (F-267): the web client keeps the typed line (owner s753, client-drop-interrupt-option).
          break;
        case "nameCheckResult":
          this.events.nameCheck?.(msg);
          break;
        case "characterLost":
          this.transcriptHold = true;
          this.events.characterLost?.();
          break;
        case "creationStart":
          this.creationActive = true;
          this.events.creationStart?.(msg);
          break;
        default: {
          // Every message type is handled above or named in STREAM_CORE_IGNORES: a new one fails the typecheck here.
          const ignored: StreamCoreIgnores = msg.type;
          void ignored;
        }
      }
    } catch (err) {
      // A handler that throws loses its one frame, never the stream (it once fed the frame's JSON to the line matchers).
      console.error("stream: a server frame's handler failed", msg.type, err);
    }
  }

  private endCreation(): void {
    if (this.creationActive && !this.transcriptHold) {
      this.creationActive = false;
      this.events.creationEnd?.();
    }
  }
}

/** A `self` spell's heal amount, when the engine sent a well-formed one. */
function healOf(raw: unknown): { min: number; max: number } | null {
  const h = raw as { min?: unknown; max?: unknown } | null;
  return h && Number.isFinite(h.min) && Number.isFinite(h.max) ? { min: h.min as number, max: h.max as number } : null;
}
