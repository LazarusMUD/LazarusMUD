import { signalFrame } from "@lazarus/automation/model/partySignal";
import { clientLine } from "@lazarus/automation/automation/worldCommand";
import { parseServerMessage } from "@lazarus/protocol/serverMessage";
import { joinedLeader, rankCommand } from "../companions/companions.js";
import { loadRanks } from "../companions/useRanks.js";
import { BuffReporter, healsParty } from "@lazarus/automation/automation/buffReport";
import { DeadlyReporter } from "@lazarus/automation/automation/deadlyReport";
import { AilReporter, curesParty, curesSelf, HeldWatch } from "@lazarus/automation/automation/partyCure";
import { castsHeldBlindCures } from "@lazarus/automation/automation/profile";
import type { LostAsk } from "@lazarus/automation/automation/droppedMembers";
import { purseCopper } from "@lazarus/automation/automation/partyFunds";
import { MOVED_STOP, StreamCore } from "../stream/streamCore.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { exitLands } from "@lazarus/automation/model/stream/room-graph";
import type { StatEditorData } from "../components/StatEditor.js";
import { lightNames } from "@lazarus/automation/nav/lightOut";
import { itemCureTable } from "@lazarus/automation/automation/itemUse";
import { planOfPick, runLight, startLap, type RunPick } from "@lazarus/automation/nav/offline";
import type { Destination } from "@lazarus/automation/nav/destinations";
import { DEFAULT_BUDGET, generatedEntry, hardRooms } from "@lazarus/automation/nav/generate";
import { HeavyRounds, roomsOfMonsters, tooHeavy } from "@lazarus/automation/nav/heavyRound";
import { botStartBand, pocketReturn } from "@lazarus/automation/nav/planLoops";
import { hurtingSpells, roomsOfSpells, type HurtingRooms, type RoomHurtsFile } from "@lazarus/automation/nav/roomHurts";
import { withoutRooms } from "@lazarus/automation/nav/skipBoss";
import { huntRoomsOf, leastCrowded } from "./spread.js";
import { SettingsSync, forgetLocal } from "../storage/serverSettings.js";
import { TravelRunner, type TravelSettings, type TravelStatus } from "@lazarus/automation/nav/travel";
import { mayAskStat } from "../stream/quietReply.js";
import { ONE_WAY_CHOICES } from "@lazarus/automation/nav/routeJumps";
import { exitFollowStep } from "../automation/exitFollowHost.js";
import { lampOf, lapRooms, learnedDanger, lethalFor, lethalWho, lootList, travellerOf, travelTarget, travelView, TripDangers, withBossRooms } from "../nav/useTravel.js";
import { loadTravel, parseSettings } from "../nav/travelStore.js";
import { automationBlock, VANILLA_SERVER_OPTIONS } from "@lazarus/automation/model/serverOptions";
import type { StatKey } from "@lazarus/automation/nav/stats";
import { HangupWatch, noteDeath, noteSentLine, setInPlay } from "../death/recovery.js";
import { dropsQueries, KeySources } from "../nav/keyOffers.js";
import { launchRunner } from "../nav/runnerLaunch.js";
import { AutoCombat, type AutoCombatStatus, type MonsterRuleOf } from "@lazarus/automation/automation/autocombat";
import { armAutoCombat, autoCombatView } from "../automation/useAutoCombat.js";
import { type RunSpec, type PlannedPick, type RunDeath, type RunTally, QUIT_RETRY_MS, ROOM_WAIT_MS, STAT_WAIT_MS, type RoomWait, type StatWait, WIND_MOVES, TRAIL_ROOMS, PVP_ROOM_MS, MOVE_WAIT_MS, type HeadlessClientOptions } from "./headlessTypes.js";
import { earns, type PlanAnswer, type WayOut } from "./planner.js";
import { READ_PACK } from "@lazarus/automation/automation/readPack";
import { readFrame } from "../stream/lines.js";
// Moved to headlessTypes.ts (SYS-platform-beta/hot-file-splits-second-tier); re-exported so no importer changes.
export { ROOM_WAIT_MS, STAT_WAIT_MS } from "./headlessTypes.js";
export type { RunSpec, PlannedPick, RunDeath, RunTally, HeadlessClientOptions } from "./headlessTypes.js";


/** Why a bot goes round a room whose own spell hurts it, and nothing worse (`HurtingRooms.crossable`). */
const HURTS_WHY = "where the room itself hurts";

/**
 * One character played without a browser (ADR-0027 decision 1): the tab's own stream decoder (`StreamCore`) and travel
 * runner (`TravelRunner`, with its combat layer), wired as `useStreamTap` + `useTravel` wire them: engine frames in,
 * command frames out, at the runner's own pace. Framework-free; the host ticks it every 500 ms as the hook's interval does.
 */
const NO_HURTS: RoomHurtsFile = { spells: [] };

/** Open headless clients per account in this worker: the account's stores are forgotten when its last one closes. */
const openPerAccount = new Map<string, number>();

/** A bot's refusal with a person on every lap it was offered; the server sends the bot out on it (engine net/server/bots.ts). */
export const LOOPS_TAKEN = "Players hunt every loop in reach.";

export class HeadlessClient {
  readonly core: StreamCore;
  private runner: TravelRunner | null = null;
  /** The running run's settings (`parseSettings`): its heal mark says whether this client heals the party. */
  private runSettings: TravelSettings | null = null;
  /**
   * The tab's Auto-combat toggle as a following member runs it (`useAutoCombat`): `assist` starts it. A member's support
   * (heals, cures, the leader's `cure` asks) runs here; a travel run and this never run together.
   */
  private combat: AutoCombat | null = null;
  private combatStatus: AutoCombatStatus | null = null;
  /** The rooms the running loop hunts (`huntRoomsOf`); null with no loop running. The host's crowd count reads it. */
  hunting: ReadonlySet<string> | null = null;
  private statEditor: StatEditorData | null = null;
  /** `command` frames sent on this connection (`stream/lines.ts`: the engine's `done` count agrees). */
  private linesSent = 0;
  /** Trace only: lines the runner sent on this client (one client per socket in the soak rig) and when it opened. */
  private sockCmds = 0;
  private readonly openedAt: number;
  private readonly now: () => number;
  /**
   * Calls in progress (a frame, a sent line, a decide, a run step). A state change inside one waits for the outermost to return,
   * as the tab's React effect runs after the call stack: deciding inside `command()` ran the runner again before its own
   * caller had noted the line, so a cast read as taken before its fizzle (SYS-platform-beta/headless-decide-reentry).
   */
  private depth = 0;
  private dirty = false;
  private sync: SettingsSync | null = null;
  /** The name the sync runs for, so the close forgets that character's stores. */
  private syncedName: string | null = null;
  private synced = false;
  /** A run asked for before the server's copy of the stores arrived: it starts once it has. */
  private pending: { spec: RunSpec; done: (refused: string | null) => void } | null = null;
  /** A planned start waiting for the room its `l` asked for (`awaitRoom`). */
  private roomWait: RoomWait | null = null;
  /** A run that needs Agility, waiting for the reply to the `st` this client sent for it (nav-jump-agility-needs-st, owner s638). */
  private statWait: StatWait | null = null;
  /** `st` was sent for Agility and Agility hasn't been read since: it is not sent again (a reply with no Agility line must not loop). */
  private statAsked = false;
  /** A `planned` run waiting for the planner's answer: a start or stop meanwhile answers it at once and the answer is dropped. */
  private planning: { done: (refused: string | null) => void } | null = null;
  /** Planned runs started on this connection, for each one's loop id. */
  private plannedRuns = 0;
  /**
   * The running pick's hit-cap rooms (`hardRooms`; a planned pick with `maxHit`), else empty: the run routes round them as
   * it does round learned danger, and a wind-down never steps into one (owner s517, SYS-platform-beta/bots-walk-room-danger).
   */
  private hard: ReadonlyMap<string, string> = new Map();
  /** The tallies when the run started (`report` counts from here). */
  private base: { xp: number; kills: number; copper: number; loot: Readonly<Record<string, number>> } | null = null;
  private readonly deaths: RunDeath[] = [];
  private seenDeaths = 0;
  /** The hang-up check and in-play record (death/recovery.ts `HangupWatch`). */
  private readonly hangup = new HangupWatch();
  /** The last monster fought, kept past the death line that clears `combatTarget`. */
  private lastTarget = "";
  /**
   * Who last hurt the character in this room: `GameState.lastHitBy` taken when it or the damage taken changes, dropped on a
   * room change (a poison or room-spell death elsewhere names nobody, not an old attacker) and after a death.
   */
  private hurtBy = { name: "", damage: 0, hitBy: "", room: null as string | null };
  /** A stop in progress: leave a room with monsters (a few moves), then `quit` as a player does (ADR-0027 decision 4). */
  private winding: {
    why: string; moves: number; move: { from: string | null; at: number } | null; quitAt: number | null;
    /** A player attacked in this room lately: leave it even when nothing else says so. */
    leave: boolean;
    /** Rooms the wind-down was hurt in and left: never walk back into them. */
    hurtIn: Set<string>;
    /** `sessionDamageTaken` on entering the room, then as of the last move: a blow since then (seen or not) means walk on. */
    damage: number;
    /** `playerAttacks` likewise: a player's blow is no `sessionDamageTaken` (only a monster's line is counted there). */
    attacks: number;
    /** `hpDrops` likewise: a blow whose line names no damage (a grip-attack line, line 3) shows only as HP lost. */
    drops: number;
    /**
     * The run's own last move, typed before the stop and not landed yet: the wind-down waits for it (or `MOVE_WAIT_MS`)
     * before it picks a way, else its move would run from the room that move lands in (offline-retrace-live, s358).
     */
    settle: { from: string | null; at: number } | null;
  } | null = null;
  /** The rooms the character came through, oldest first, without loops (`windStep` walks back along it). */
  private readonly trail: string[] = [];
  /** `sessionDamageTaken` when the character came into this room: a blow in it before the run stopped counts too. */
  private roomDamage = 0;
  private roomAttacks = 0;
  private roomDrops = 0;
  /**
   * Times HP fell between two states in the same room (offline-dark-room-unseen-hits): the blow a hit line can't be read for,
   * as `TravelRunner`'s `hurtUnseen` reads it (`v.hp < this.lastHp`).
   */
  private hpDrops = 0;
  private hpSeen: { room: string | null; hp: number } | null = null;
  /** Rooms where a player attacked, with when (`PVP_ROOM_MS`): a wind-down never walks back into the attacker. */
  private readonly pvpRooms = new Map<string, number>();
  private readonly buffReporter = new BuffReporter();
  private readonly deadlyReporter = new DeadlyReporter();
  private readonly tripDangers = new TripDangers();
  /** automation-cures-beyond-poison-review (b): this character's held/blind state to its party, as the tab sends it. */
  private readonly ailReporter = new AilReporter();
  private readonly heldWatch = new HeldWatch();
  private readonly exitHeld = new HeldWatch();
  /**
   * SYS-platform-beta/headless-key-offers-parity: the key sources a run may fetch from, as the tab keeps them (`keyOffers.ts`):
   * floors seen this sitting, lairs by the LOOPDROPS option, keyed doors' guards.
   */
  private readonly keys = new KeySources();
  /** LOOPDROPS `data`: the spawn table's drop rows were asked for on this connection. */
  private dropsAsked = false;
  private pvpSeen = 0;
  /** The leader the last party push named (null none; undefined no push yet), for the rank on a join. */
  private followSeen: string | null | undefined = undefined;

  constructor(private readonly opts: HeadlessClientOptions) {
    this.now = opts.now ?? Date.now;
    this.core = new StreamCore({
      state: (s) => this.onState(s),
      statEditor: (data) => {
        this.statEditor = data;
        this.onState(this.state);
      },
      // The tab primes the character's inventory (silently) and room on its first prompt (CharacterView primeRef): the same here.
      firstPrompt: () => {
        this.say(READ_PACK);
        this.say("l");
      },
      moved: () => this.held(() => this.stopTravel(MOVED_STOP)),
      lookAgain: () => void this.say("look"),
      askPack: () => this.opts.send(JSON.stringify({ type: "query", what: "pack" })),
    }, { now: this.now });
    this.core.setGraph(opts.graph);
    // party-buff-names-from-casts: a headless member names its buffs in its reports too (nav/buffSources.ts).
    if (opts.catalog?.buffCasts?.length) this.core.setBuffCasts(opts.catalog.buffCasts);
    // nav-quest-step-earned: it learns the quest stages it is shown too, into the same per-character store.
    if (opts.catalog?.questDetectors) this.core.setQuestDetectors(opts.catalog.questDetectors);
    if (opts.catalog?.questLandings) this.core.setQuestLandings(opts.catalog.questLandings);
    if (opts.catalog?.lightOuts) this.core.setLightOuts(opts.catalog.lightOuts);
    if (opts.catalog?.items) {
      this.core.setItemCures(itemCureTable(opts.catalog.items));
      this.core.setLights(lightNames(opts.catalog.items));
    }
    this.core.beginSocket();
    // This connection's hang-up check waits for the prime's `i` (the first `i` it sees): no grace resume here.
    this.hangup.begin(this, 0, this.now(), false);
    this.openedAt = this.now();
  }

  get state(): GameState {
    return this.core.state;
  }

  get status(): TravelStatus | null {
    return this.runner?.status ?? null;
  }

  /** The answer to the status's question about a lost member (`TravelStatus.lost`), as the tab's card gives it. */
  answerLost(ask: LostAsk, goBack: boolean): void {
    this.runner?.answerLost(ask, goBack);
  }

  /** The member auto-combat's status (`assist`); null when it never started. */
  get assistStatus(): AutoCombatStatus | null {
    return this.combatStatus;
  }

  /**
   * The tab's Auto-combat toggle (`useAutoCombat.start`) with these settings (read as `parseSettings` reads them): what a
   * following member runs. Ends a travel run first. Returns why it can't start, or null.
   */
  assist(spec: Pick<RunSpec, "settings" | "monsters"> & Partial<Pick<RunSpec, "loot" | "lootLimits">>): string | null {
    const blocked = automationBlock(this.state.serverOptions ?? VANILLA_SERVER_OPTIONS);
    if (blocked) return blocked;
    this.runner?.stop("Stopped.");
    this.combat?.stop("Auto-combat off.");
    const settings = parseSettings(spec.settings as Record<string, unknown>);
    this.runSettings = settings;
    const rule: MonsterRuleOf = (m) => spec.monsters[m] as ReturnType<MonsterRuleOf>;
    this.combat = new AutoCombat(settings, rule, (c) => this.say(c), (st) => { this.combatStatus = st; }, this.now,
      settings.pickupLimit, settings.trainOnLevel, false, (to, signal) => this.opts.send(signalFrame(to, signal)), this.core.noEffect);
    armAutoCombat(this.combat, this.core.partyDrops); // not the key door: this client's tick already walks it (`tickNow`)
    // As the tab (CharacterView `partyLoot`): the character's item list and pickup limit (SYS-platform-beta/party-member-item-pickups).
    this.combat.setLoot(lootList(spec.loot ?? [], this.opts.catalog ?? null, spec.lootLimits ?? {}));
    this.combat.setLeaveCoins(settings.leaveCoins);
    this.combat.update(this.combatView(this.state), false);
    return null;
  }

  /**
   * The member auto-combat's view, as the tab builds it (`useAutoCombat` `viewOf`): this room's key-item sales
   * (CharacterView `sellsAt`, for a `needs` in the leader's shop) and the bank keep (shown only with Bank Coins on).
   */
  private combatView(state: GameState): ReturnType<typeof autoCombatView> {
    const s = this.runSettings;
    const sells = state.currentRoomId ? this.opts.graph.rooms.get(state.currentRoomId)?.sells ?? [] : [];
    return { ...autoCombatView(state), sellsHere: sells, bankKeep: s && s.bankAt > 0 ? s.bankKeep : 0, lamp: lampOf(state, this.opts.catalog?.items)?.item ?? null };
  }

  /** A travel run or the member auto-combat is on: the reports say what its settings cure and heal. */
  private supporting(): boolean {
    return this.runSettings !== null && (this.runner?.status.running === true || this.combat?.status.on === true);
  }

  /**
   * One frame from the engine. The runner sees the state once the frame is decoded, as the tab's runner does: React
   * batches a socket message's state changes into one render, and `useTravel` updates the runner once per render.
   */
  receive(frame: string): void {
    // The settings replies, as `useServerSettings` takes them off the socket.
    if (this.sync && frame.includes('"settings"')) {
      const msg = parseServerMessage(frame);
      if (msg?.type === "settings") this.sync.onMessage(msg);
    }
    this.held(() => this.core.handle(frame));
  }

  /** Runs `fn` as one call: state changes inside it decide once it and every outer call returned, until no change is left. */
  private held<T>(fn: () => T): T {
    this.depth++;
    let out: T;
    try {
      out = fn();
    } finally {
      this.depth--;
    }
    while (this.depth === 0 && this.dirty) {
      this.dirty = false;
      this.held(() => this.decide());
    }
    return out;
  }

  /** A line this client sends on its own (prime, Travel, auto-combat), its verb as the running world spells it (example-world-client-verbs). */
  private say(text: string): number {
    const read = readFrame(text);
    if (read !== null) {
      return this.held(() => {
        this.linesSent = Math.max(this.linesSent, this.state.linesDone);
        this.opts.send(read);
        return ++this.linesSent;
      });
    }
    return this.command(clientLine(text));
  }

  /** Sends a typed line, as `sendLine` + the tap's notify; returns its number on the connection. */
  command(text: string): number {
    // A line typed on this connection by someone else (the soak rig puts a seeded kit on before the run) moves the server's
    // count past ours; numbering on from ours, every answered-yet check (`linesDone < line`) passed at once and the
    // runner typed a line per frame until the edge closed the socket 1008 (SYS-platform-beta/load-runner-burst-1008, s536).
    return this.held(() => {
      this.linesSent = Math.max(this.linesSent, this.state.linesDone);
      noteSentLine(this.state.characterName, text);
      this.opts.send(JSON.stringify({ type: "command", text }));
      const line = ++this.linesSent;
      this.core.sendCommand(text, line);
      return line;
    });
  }

  /**
   * Starts a run; `done` gets why it can't, or null (the tab's `useTravel.start`). With an account, the run waits for the
   * server's copy of the character's stores, as the tab's runner reads them.
   */
  start(spec: RunSpec, done: (refused: string | null) => void): void {
    this.held(() => this.startNow(spec, done));
  }

  private startNow(spec: RunSpec, done: (refused: string | null) => void): void {
    this.pending?.done("Replaced by a new run.");
    this.pending = null;
    this.endPlanning("Replaced by a new run.");
    if (this.opts.account && !this.synced) {
      this.pending = { spec, done };
      return;
    }
    this.launch(spec, done);
  }

  /** A planned pick asks the planner first (off this thread), then plays its least crowded loop; any other pick starts at once. */
  private launch(spec: RunSpec, done: (refused: string | null) => void): void {
    this.held(() => this.launchNow(spec, done));
  }

  private launchNow(spec: RunSpec, done: (refused: string | null) => void): void {
    if (spec.oneWay === "jump" && this.awaitStat(spec, done)) return;
    const pick = spec.pick;
    if (pick.kind !== "planned") return done(this.begin(spec as RunSpec & { pick: RunPick }, undefined));
    const blocked = automationBlock(this.state.serverOptions ?? VANILLA_SERVER_OPTIONS);
    if (blocked) return done(blocked);
    const here = this.state.currentRoomId;
    if (!this.opts.plan) return done("No planner.");
    if (!here) return this.awaitRoom(spec, done);
    // A bot's pick carries the hardest blow its HP can take (`maxHit`, bots-class-aware-loops).
    const req = { ...botStartBand(pick, this.state.level, this.opts.catalog?.spawnTable), budget: pick.budget ?? DEFAULT_BUDGET, ...(pick.pocket ? { pocket: true } : {}),
      ...(pick.maxHit !== undefined ? { maxHit: pick.maxHit } : {}) };
    const hurts = pick.bot ? this.hurtsNow() : [];
    const settings = parseSettings(spec.settings as Record<string, unknown>);
    const heavyStart = pick.bot ? settings.heavyStart ?? 0 : 0;
    if (pick.returnToPocket && pick.pocket && this.opts.catalog?.spawnTable) {
      const table = this.opts.catalog.spawnTable;
      const hard = pick.maxHit !== undefined ? hardRooms(table, pick.maxHit) : new Set<string>();
      const who = travellerOf(this.state, settings, this.opts.catalog?.items, this.opts.catalog);
      let round = hurts;
      let start = heavyStart;
      // The search and the run (`begin`, below) shut the same rooms, or the walk is sent a way it then refuses.
      const search = () => pocketReturn(table, this.opts.graph, here, who, new Set([...hard, ...this.roomsOf(round), ...roomsOfMonsters(table, this.heavyNow(start))]));
      let back = search();
      // No way back: lower the marks in the plan's order (`planned`, below).
      while (back !== "in" && "why" in back && (start > 0 || round.length)) {
        if (round.length) {
          this.opts.trace?.("hurting_rooms_allowed", { at: "return", from: here, spells: round, refused: back.why });
          round = [];
        } else {
          this.opts.trace?.("heavy_round_lowered", { at: "return", from: here, level: this.state.level, start, refused: back.why });
          start--;
        }
        back = search();
      }
      if (back !== "in") {
        if ("why" in back) return done(back.why);
        const name = this.opts.graph.rooms.get(back.goal)?.name ?? back.goal;
        // The walk is a destination run whose route goes round the hard rooms (`danger`); on arrival the pick plans as usual.
        this.opts.trace?.("return_to_pocket", { why: "return-to-pocket", from: here, goal: back.goal, steps: back.steps, level: this.state.level,
          ...(pick.maxHit !== undefined ? { maxHit: pick.maxHit } : {}) });
        const entry: Destination = { id: "return-to-pocket", name, area: "", kind: "other", rooms: [back.goal] };
        this.afterReturn = null;
        const refused = this.begin({ ...spec, pick: { kind: "place", entry } }, pick.maxHit, pick.bot ? { round: hurts, start } : undefined);
        // set after `begin`, whose stop of the last run reports a status of its own
        if (!refused) this.afterReturn = { ...spec, pick: { ...pick, returnToPocket: false } };
        return done(refused);
      }
    }
    const mine = { done };
    this.planning = mine;
    const plan = this.opts.plan;
    const who = travellerOf(this.state, settings, this.opts.catalog?.items, this.opts.catalog);
    let round = hurts;
    let start = heavyStart;
    // A walk through rooms that hurt starts at full HP (`TravelRunner` crossingNext) and may end at the rest mark, not under it.
    const spare = this.state.maxHp * (1 - settings.restBelow / 100);
    const ask = () => {
      const heavy = this.heavyNow(start);
      return plan({ req, here, who, ...(round.length ? { hurts: round } : {}), ...(hurts.length ? { crossing: { hurts, hp: spare, ...(this.state.guard ? { guard: this.state.guard } : {}) } } : {}), ...(heavy.length ? { heavy } : {}) });
    };
    // What a bot gives up for a lap, in order: crossing rooms that hurt (the planner's own answer, `across`), fighting in them,
    // then the heavy-round rule a round at a time. It plays rather than not. Laps that earn nothing count as none until nothing
    // else is left (SYS-platform-beta/loop-worth-counts-calm); then it walks them with every rule it had.
    let idle: { answer: PlanAnswer; round: number[]; start: number } | null = null;
    const planned = async (): Promise<PlanAnswer> => {
      for (;;) {
        const answer = await ask();
        if (this.planning !== mine) return answer;
        let refused = "No loop here earns anything.";
        if (!Array.isArray(answer.result)) refused = answer.result.why;
        else if (answer.result.some(earns)) return answer;
        else idle ??= { answer, round, start };
        if (round.length) {
          this.opts.trace?.("hurting_rooms_allowed", { at: "plan", from: here, spells: round, refused });
          round = [];
        } else if (start > 0) {
          this.opts.trace?.("heavy_round_lowered", { at: "plan", from: here, level: this.state.level, start, refused });
          start--;
        } else if (idle) {
          ({ round, start } = idle);
          return idle.answer;
        } else return answer;
      }
    };
    planned().then((answer) => {
      if (this.planning !== mine) return; // answered already by a stop or a new start
      this.planning = null;
      const result = answer.result;
      if (!Array.isArray(result)) return done(answer.out && pick.bot ? this.leaveWalledIn(spec, pick, answer.out, { round: hurts, start }) : result.why);
      if (answer.across) this.opts.trace?.("hurting_rooms_allowed", { at: "walk", from: here, spells: round, ...answer.across });
      // SYS-platform-beta/bots-yield-to-players: no lap a person hunts. A bot held to the start pocket (`returnToPocket`) shares it:
      // there the server counts places instead (engine governor.ts `newBotLimit`).
      const free = pick.bot && this.opts.taken ? result.filter((lap) => !this.opts.taken!(huntRoomsOf(lap))) : result;
      if (result.length && !free.length && pick.returnToPocket === undefined) return done(LOOPS_TAKEN);
      const best = leastCrowded(free.length ? free : result, this.opts.crowd);
      if (!best) return done("The planner found no loop here.");
      // s519: the blow cap rides the trace, so a live pass checks walked rooms against it without guessing HP
      this.opts.trace?.("planned", { source: answer.source, ms: answer.ms, area: best.area, level: best.level, rank: result.indexOf(best),
        ...(pick.maxHit !== undefined ? { maxHit: pick.maxHit } : {}) });
      done(this.begin({ ...spec, pick: { kind: "saved-loop", entry: generatedEntry(best, `planned-${++this.plannedRuns}`) } }, pick.maxHit, pick.bot ? { round, start } : undefined));
    }, (err: unknown) => {
      if (this.planning !== mine) return;
      this.planning = null;
      done(`The planner failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  /** A bot with no lap in reach takes the planner's way out as a walk of its own, and plans again where it ends. */
  private leaveWalledIn(spec: RunSpec, pick: PlannedPick, out: WayOut, bot: { round: readonly number[]; start: number }): string | null {
    const { goal, path, hp, lap } = out;
    this.opts.trace?.("way_out", { from: this.state.currentRoomId, goal, steps: path.length, hp, lap });
    const settings = parseSettings(spec.settings as Record<string, unknown>);
    // A rest due part-way over a stretch would turn it back: rest under what the stretch leaves, less a tenth for bad rolls.
    // cap: safety: never under the mark it runs at
    const restBelow = Math.max(settings.runBelow, Math.min(settings.restBelow, 90 - Math.ceil((100 * hp) / Math.max(1, this.state.maxHp))));
    const entry: Destination = { id: "way-out", name: this.opts.graph.rooms.get(goal)?.name ?? goal, area: "", kind: "other", rooms: [goal] };
    this.afterReturn = null;
    const refused = this.begin({ ...spec, settings: { ...spec.settings, restBelow }, pick: { kind: "place", entry } }, pick.maxHit, { ...bot, open: path });
    // set after `begin`, whose stop of the last run reports a status of its own
    if (!refused) this.afterReturn = spec;
    return refused;
  }

  /**
   * A planned start with no room known types `l`, as a player would, and plans once the room frame comes back; after
   * ROOM_WAIT_MS without one it refuses. A respawn clears the room (matchers RESPAWNED_RE) and the engine sends `room` again
   * only when a room is next shown (session `forgetRoom`), so every retry after a death was refused until the soak's
   * socket timed out (SYS-platform-beta/load-planner-refusals-room-pocket: s552 gates 7 and 10, 7-8 a gate, each after
   * "you're down").
   */
  private awaitRoom(spec: RunSpec, done: (refused: string | null) => void): void {
    const setTimer = this.opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    const wait: RoomWait = { spec, done, timer: null };
    this.roomWait = wait;
    wait.timer = setTimer(() => {
      if (this.roomWait !== wait) return;
      this.roomWait = null;
      done("The character's room isn't known.");
    }, ROOM_WAIT_MS);
    this.say("l");
  }

  /**
   * A run that confirmed a jump needs the character's Agility (`STAT_AGILITY_RE`): with none read, it types `st` once, as the
   * tab does for a plan (nav-jump-agility-needs-st, owner s638), and starts when the screen has been read, or after
   * STAT_WAIT_MS without it. In a fight or a modal editor nothing is sent, and the run starts at once (its jump refuses with the hint).
   * True while it waits.
   */
  private awaitStat(spec: RunSpec, done: (refused: string | null) => void): boolean {
    if (this.state.agility !== undefined) return false;
    if (!mayAskStat({ agility: undefined, asked: this.statAsked, inCombat: this.state.inCombat, editorOpen: !!this.statEditor, running: false })) return false;
    this.statAsked = true;
    const setTimer = this.opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    const wait: StatWait = { spec, done, timer: null };
    this.statWait = wait;
    wait.timer = setTimer(() => {
      if (this.statWait !== wait) return;
      this.statWait = null;
      this.launch(spec, done);
    }, STAT_WAIT_MS);
    this.say("st");
    return true;
  }

  /** A planned run still waiting for its answer (or for its room) is answered now with `why`; its plan, when it comes, starts nothing. */
  private endPlanning(why: string): void {
    const p = this.planning;
    this.planning = null;
    p?.done(why);
    const clear = this.opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
    const w = this.roomWait;
    this.roomWait = null;
    if (w) {
      clear(w.timer);
      w.done(why);
    }
    const sw = this.statWait;
    this.statWait = null;
    if (sw) {
      clear(sw.timer);
      sw.done(why);
    }
  }

  private hurtSeen: { inventory: unknown; race: string; ids: number[] } | null = null;

  /**
   * The room spells that hurt this character now, by what it wears and carries (`nav/roomHurts.ts`). `active` stays empty: bots
   * never drink, and the waterskin's spell shows no line the client could read. So the desert always counts for a bot without
   * the wristband (main, s877d).
   */
  private hurtsNow(): number[] {
    const { inventory, race } = this.state;
    if (!this.opts.hurts) return [];
    if (this.hurtSeen?.inventory !== inventory || this.hurtSeen.race !== race) {
      const names = (of: typeof inventory) => new Set(of.map((i) => i.name.toLowerCase()));
      const ids = hurtingSpells(this.opts.hurts, { worn: names(inventory.filter((i) => i.slot)), carried: names(inventory), active: new Set(), race });
      this.hurtSeen = { inventory, race, ids };
    }
    return this.hurtSeen.ids;
  }

  private roomsOf(spells: readonly number[]): ReadonlySet<string> {
    return roomsOfSpells(this.opts.hurts ?? NO_HURTS, spells);
  }

  /** A bot's rests read its own hurting rooms, judged anew each time; one trace line a run when it rests in one after all. */
  private hurtingRooms(): HurtingRooms {
    let told = false;
    return {
      rooms: () => this.roomsOf(this.hurtsNow()),
      crossable: () => {
        const learned = learnedDanger(this.state.characterName).rooms;
        return new Set([...this.roomsOf(this.hurtsNow())].filter((r) => !learned.has(r) && this.hard.get(r) === HURTS_WHY));
      },
      gaveUp: (room) => {
        if (!told) this.opts.trace?.("hurting_rooms_allowed", { at: "rest", from: room, spells: this.hurtsNow() });
        told = true;
      },
    };
  }

  private heavySeen: { of: string; monsters: number[] } | null = null;
  private heavyRounds: HeavyRounds | null = null;

  /** The monsters even full HP is not over `start` heavy rounds of (`nav/heavyRound.ts`), worked out anew when HP or armour changes. */
  private heavyNow(start: number): number[] {
    const table = this.opts.catalog?.spawnTable;
    if (!table || !(start > 0)) return [];
    const of = JSON.stringify([start, this.state.maxHp, this.state.guard]);
    if (this.heavySeen?.of !== of) this.heavySeen = { of, monsters: tooHeavy(table, this.state.guard ?? {}, this.state.maxHp, start) };
    return this.heavySeen.monsters;
  }

  /**
   * `bot`: an engine bot's run, with the room spells its ways go round and the heavy rounds of HP it starts a fight over
   * (its settings', or lower when nothing was found at that mark), and the rooms of a way out it takes though they hurt (`open`).
   */
  private begin(spec: RunSpec & { pick: RunPick }, maxHit: number | undefined, bot?: { round: readonly number[]; start: number; open?: readonly string[] }): string | null {
    const blocked = automationBlock(this.state.serverOptions ?? VANILLA_SERVER_OPTIONS);
    if (blocked) return blocked;
    const table = this.opts.catalog?.spawnTable;
    const hard = new Map<string, string>();
    for (const r of bot ? this.roomsOf(bot.round) : []) hard.set(r, HURTS_WHY);
    if (maxHit !== undefined && table) for (const r of hardRooms(table, maxHit)) hard.set(r, `where monsters hit harder than ${maxHit}`);
    const heavyStart = bot?.start ?? 0;
    if (table && heavyStart > 0) for (const r of roomsOfMonsters(table, this.heavyNow(heavyStart))) hard.set(r, "where monsters hit too hard for this HP");
    for (const r of bot?.open ?? []) hard.delete(r);
    this.heavyRounds = table && heavyStart > 0 ? new HeavyRounds(table) : null;
    this.hard = hard;
    const catalog = this.opts.catalog;
    const pick = spec.pick;
    const picked = planOfPick(spec.pick, catalog ?? null, loadTravel(this.opts.account ?? null).loops);
    if ("why" in picked) return picked.why;
    const settings = parseSettings(spec.settings as Record<string, unknown>);
    // Never a player's: only a run begun as a bot's keeps the rule, whatever the settings sent say.
    if (heavyStart > 0) settings.heavyStart = heavyStart;
    else delete settings.heavyStart;
    // skip-boss-own-room: the pick names the whole loop; the rooms the tab's lap left out are left out here too.
    const plan = picked.kind === "loop" && spec.skipRooms?.length
      ? { ...picked, entry: withoutRooms(picked.entry, spec.skipRooms, this.opts.graph, catalog, travellerOf(this.state, settings, catalog?.items, catalog)) }
      : picked;
    this.walkEnd = null;
    this.runner?.stop("Stopped.");
    if (bot) this.combat?.stop("Stopped."); // what a bot without a plan waited with (`HeadlessHost` "hold")
    this.hunting = plan.kind === "loop" ? huntRoomsOf(plan.entry) : null;
    const st = this.state;
    this.base ??= { xp: st.sessionXp, kills: st.sessionKills, copper: st.sessionCopper, loot: { ...st.sessionLoot } };
    const target = travelTarget(plan, catalog, () => this.state.className);
    const oneWay = spec.oneWay && ONE_WAY_CHOICES.includes(spec.oneWay) ? spec.oneWay : undefined;
    this.runSettings = settings;
    const rules = new Map(Object.entries(spec.monsters));
    this.tripDangers.begin(this.state, catalog?.spawnTable);
    this.runner = launchRunner({
      run: { target, settings, monsters: rules, loot: lootList(spec.loot, catalog, spec.lootLimits ?? {}, spec.lootTrade ?? {}) },
      graph: this.opts.graph, traveller: () => travellerOf(this.state, settings, this.opts.catalog?.items, this.opts.catalog), oneWay, deadlyOk: spec.deadlyOk === true,
      ...(bot && this.opts.hurts ? { hurting: this.hurtingRooms() } : {}),
      after: this.runner?.moveInFlight() ?? null,
      send: (c, o) => {
        // I37 soak-planner-move-burst-throttled: what each sent line waits on, against the socket's own count and the runner's step.
        const before = { sentBefore: this.linesSent, ...(this.opts.trace ? this.runner?.traceState() : {}) };
        const waits = this.say(c);
        this.opts.trace?.("cmd", { text: c, echo: !!o?.echo, room: this.state.currentRoomId, hp: this.state.hp, resting: this.state.resting,
          line: this.state.linesDone, waits, ...before, sockCmds: ++this.sockCmds, sockAgeMs: this.now() - this.openedAt });
        return waits;
      },
      onStatus: (st) => this.onRunStatus(st), now: this.now, lap: startLap(spec), light: runLight(spec) ?? this.runner?.status.light, submitStats: (stats) => this.submitStats(stats),
      danger: withBossRooms(this.danger(), spec.skipRooms, lapRooms(target)), tell: (to, signal) => this.opts.send(signalFrame(to, signal)), noEffect: this.core.noEffect,
      shares: { keys: this.keys, graph: () => this.opts.graph, state: () => this.state, catalog: () => this.opts.catalog, drops: this.core.partyDrops },
      view: () => this.view(),
    });
    return null;
  }

  /** The pick that plans once the walk back to the pocket is done (`PlannedPick.returnToPocket`); null otherwise. */
  private afterReturn: RunSpec | null = null;
  /** The note of the walk's Done that began the plan, whose repeat report is dropped until the next run begins. */
  private walkEnd: string | null = null;

  /** A run's status: the walk back to the pocket ending in "Done" starts the planned run; any other stop ends it as usual. */
  private onRunStatus(st: TravelStatus): void {
    // The runner reports its own Done twice (`stop`, then `update` seeing the status changed). The first starts the plan; the
    // second must not reach the host as the end of the run (live s520: the engine ended the bot on it).
    if (this.walkEnd !== null && !st.running && st.note === this.walkEnd) return;
    const next = this.afterReturn;
    if (next && !st.running) {
      this.afterReturn = null;
      if (/^Done:/.test(st.note)) {
        this.walkEnd = st.note;
        this.launch(next, (refused) => {
          if (refused) this.opts.onStatus?.({ ...st, note: refused.startsWith("Stopped") ? refused : `Stopped: ${refused}` });
        });
        return;
      }
    }
    this.opts.onStatus?.(st);
  }

  stop(why: string): void {
    this.held(() => this.stopNow(why));
  }

  private stopNow(why: string): void {
    this.stopTravel(why);
    this.combat?.stop(why);
  }

  /** The run and any start still waiting; the member auto-combat stays on, as the tab's does. */
  private stopTravel(why: string): void {
    this.pending?.done(why);
    this.pending = null;
    this.endPlanning(why);
    this.runner?.stop(why);
    this.hunting = null;
  }

  /**
   * The run ends and the character leaves the game as a player would (ADR-0027 decision 4): the run stops; while it is in
   * danger (monsters here, a fight, a blow since the last move even from something it can't see, or a player who attacked)
   * it walks back the way it came, else by a plain exit to a room with no harm and no learned danger (a few moves at most;
   * owner s354 "Run"); then it types `quit`, again every 15 s while the engine refuses it (below 1 HP). The engine hangs up a
   * wind-down that runs too long.
   */
  windDown(why: string): void {
    this.held(() => this.windDownNow(why));
  }

  private windDownNow(why: string): void {
    if (this.winding) return;
    this.pending?.done(why);
    this.pending = null;
    this.endPlanning(why);
    const here = this.state.currentRoomId;
    const leave = !!here && this.shunned(here);
    const inFlight = this.runner?.moveInFlight() ?? null;
    const settle = inFlight && inFlight.from === here ? { from: here, at: inFlight.at } : null;
    this.runner?.stop(why);
    this.hunting = null;
    this.winding = { why, moves: 0, move: null, quitAt: null, leave, hurtIn: new Set(), damage: this.roomDamage, attacks: this.roomAttacks, drops: this.roomDrops, settle };
    this.opts.trace?.("wind_start", { why, room: here, leave, inCombat: this.state.inCombat, settling: !!settle, trail: this.trail.slice(-6) });
    this.windStep();
  }

  /** What the run gained so far; zeros before a run started. */
  report(): RunTally {
    const st = this.state;
    const b = this.base ?? { xp: st.sessionXp, kills: st.sessionKills, copper: st.sessionCopper, loot: st.sessionLoot };
    const items: Record<string, number> = {};
    for (const [name, n] of Object.entries(st.sessionLoot)) {
      const got = n - (b.loot[name] ?? 0);
      if (got > 0) items[name] = got;
    }
    return { xp: st.sessionXp - b.xp, kills: st.sessionKills - b.kills, copper: Math.max(0, st.sessionCopper - b.copper), items, deaths: [...this.deaths] };
  }

  /** The 500 ms timer (`useTravel`'s interval while running): only the runner's timeouts can fire. */
  tick(): void {
    this.held(() => this.tickNow());
  }

  private tickNow(): void {
    // party-buff-reports: the minute's refresh comes due with nothing changing too.
    const report = this.buffReporter.next(this.reportView(this.state), this.now());
    if (report) this.opts.send(signalFrame(report.to, report.signal));
    // nav-key-door-headless-member: a member on autopilot left behind at a key door takes it on its own, as the tab's auto-combat
    // sends `StreamCore.keyDoor` (automation/autocombat.ts); StreamCore feeds it only while following. Not while winding down.
    if (this.state.party?.following && !this.winding) {
      const through = this.core.keyDoor.next(this.now());
      if (through) for (const c of through) this.say(c);
    }
    this.deadlyTell(this.state);
    this.followExit();
    if (!this.winding) this.askBank();
    if (this.runner?.status.running) this.runner.tick();
    if (this.combat?.status.on) this.combat.update(this.combatView(this.state), false); // the tab's 500 ms poll
    if (this.winding) this.windStep();
  }

  /**
   * party-bank-request-gaps: a following member held at its carry limit with coins past its keep asks its leader for a bank trip,
   * as the tab's auto-combat does (`automation/partyBank.ts` `BankRequest`); the leader's refusal shows in `bankCalls` and holds
   * the next ask. Nothing is shown to a player here (no terminal).
   */
  private askBank(): void {
    const st = this.state;
    const full = this.runner?.bankFull({ party: st.party, weight: st.weight }) ?? false;
    const ask = this.core.partyDrops.bankRequest.next({
      party: st.party, self: st.characterName, bankCalls: st.bankCalls, full,
      copper: purseCopper(st.purse), keep: Math.max(0, Math.floor(this.runSettings?.bankKeep ?? 0)) * 100,
    }, this.now());
    if (ask) this.opts.send(signalFrame(ask.to, ask.signal));
  }

  /** party-typed-exits: this member follows its leader through a typed exit, as the tab does (`useExitFollow`). Not winding down. */
  private followExit(): void {
    if (this.winding) return;
    const now = this.now();
    const next = exitFollowStep(this.core.exitFollow, this.state, this.opts.graph, this.opts.catalog, this.exitHeld.next(this.state, now), true, now);
    if (!next) return;
    if (next.tell) this.opts.send(signalFrame(next.tell.to, next.tell.signal));
    if (next.command) this.core.exitFollow.sent(this.say(next.command));
  }

  private windStep(): void {
    const w = this.winding;
    if (!w) return;
    const st = this.state;
    const now = this.now();
    if (w.quitAt !== null) {
      if (now - w.quitAt >= QUIT_RETRY_MS && st.hp > 0) {
        w.quitAt = now;
        this.opts.trace?.("wind_quit", { room: st.currentRoomId, moves: w.moves, retry: true });
        this.say("quit");
      }
      return;
    }
    if (st.hp <= 0) return; // wait for HP (or the death)
    if (w.settle) {
      if (st.currentRoomId === w.settle.from && now - w.settle.at < MOVE_WAIT_MS) return; // the run's last move is on its way
      if (st.currentRoomId !== w.settle.from) {
        // It landed: the wind-down starts over from this room, as if the stop had come here.
        if (w.settle.from && (st.sessionDamageTaken > w.damage || st.playerAttacks > w.attacks || this.hpDrops > w.drops)) w.hurtIn.add(w.settle.from);
        w.damage = this.roomDamage;
        w.attacks = this.roomAttacks;
        w.drops = this.roomDrops;
        w.leave = !!st.currentRoomId && this.shunned(st.currentRoomId);
      }
      this.opts.trace?.("wind_settled", { room: st.currentRoomId, landed: st.currentRoomId !== w.settle.from });
      w.settle = null;
    }
    if (w.move && st.currentRoomId === w.move.from && now - w.move.at < MOVE_WAIT_MS) return; // the move is on its way
    w.move = null;
    // Monsters here, a blow since the last move (a dark room's unseen attacker), or before the first move (a move doesn't
    // clear them) a fight or a player who attacked: walk out.
    const monsters = (st.occupants?.monsters ?? st.monstersInRoom).length > 0;
    const hurt = st.sessionDamageTaken > w.damage || st.playerAttacks > w.attacks || this.hpDrops > w.drops;
    if ((monsters || hurt || (w.moves === 0 && (st.inCombat || w.leave))) && w.moves < WIND_MOVES) {
      const back = this.retraceExit();
      const dir = back ?? this.calmExit();
      this.opts.trace?.("wind_step", {
        room: st.currentRoomId, dir, by: back ? "retrace" : dir ? "calm" : "none", monsters, hurt, inCombat: st.inCombat, move: w.moves + 1,
      });
      if (dir) {
        if (hurt && st.currentRoomId) w.hurtIn.add(st.currentRoomId);
        w.moves++;
        w.damage = st.sessionDamageTaken;
        w.attacks = st.playerAttacks;
        w.drops = this.hpDrops;
        w.move = { from: st.currentRoomId, at: now };
        this.say(dir);
        return;
      }
    }
    w.quitAt = now;
    this.opts.trace?.("wind_quit", { room: st.currentRoomId, moves: w.moves, retry: false });
    this.say("quit");
  }

  /** The plain exit back to the room the character came from (`trail`), unless that room has harm or learned danger; or null. */
  private retraceExit(): string | null {
    const here = this.state.currentRoomId;
    const at = here ? this.trail.lastIndexOf(here) : -1;
    const back = at > 0 ? this.trail[at - 1] : null;
    const node = here ? this.opts.graph.rooms.get(here) : undefined;
    if (!back || !node || this.avoided(back)) return null;
    return node.exits.find((e) => !e.gate && exitLands(e) === back)?.direction ?? null;
  }

  /** The room the character is in joins the trail; coming back to one already on it drops the loop in between. */
  private noteTrail(room: string | null): void {
    if (!room || this.trail[this.trail.length - 1] === room) return;
    this.opts.trace?.("room", { room, winding: !!this.winding });
    this.roomDamage = this.state.sessionDamageTaken;
    this.roomAttacks = this.state.playerAttacks;
    this.roomDrops = this.hpDrops;
    const at = this.trail.indexOf(room);
    if (at >= 0) this.trail.length = at + 1;
    else {
      this.trail.push(room);
      if (this.trail.length > TRAIL_ROOMS) this.trail.shift();
    }
  }

  /** A plain exit (no door, toll or spell) out of this room to one with no harm and no learned danger, or null. */
  private calmExit(): string | null {
    const here = this.state.currentRoomId;
    const node = here ? this.opts.graph.rooms.get(here) : undefined;
    if (!node) return null;
    const calm = node.exits.filter((e) => !e.gate && !this.avoided(e.destKey));
    return calm[0]?.direction ?? null;
  }

  /**
   * The run's danger rooms: the character's learned ones (`learnedDanger`; its one-round lethal ones are warned of, and the
   * runner goes round them when Go Around Deadly Rooms is on), then the pick's hit-cap rooms and a bot's hurting ones (`hard`).
   */
  private danger(): ReturnType<typeof learnedDanger> {
    const learned = learnedDanger(this.state.characterName, lethalFor(this.state, this.opts.catalog?.spawnTable));
    if (this.hard.size === 0) return learned;
    const rooms = new Map(learned.rooms);
    for (const [r, why] of this.hard) if (!rooms.has(r)) rooms.set(r, why);
    return { ...learned, rooms };
  }

  /** A room a wind-down won't step into: harm, learned danger, a hit-cap room, a recent player attack, or a room it was hurt in and left. */
  private avoided(room: string): boolean {
    return !!this.opts.graph.rooms.get(room)?.harm || learnedDanger(this.state.characterName).rooms.has(room) || this.hard.has(room) || this.shunned(room)
      || !!this.winding?.hurtIn.has(room);
  }

  /** A player attacked in this room within `PVP_ROOM_MS`. */
  private shunned(room: string): boolean {
    const at = this.pvpRooms.get(room);
    return at !== undefined && this.now() - at < PVP_ROOM_MS;
  }

  /** The connection is gone. */
  close(): void {
    // A quit under way when the connection went: a clean end, no record left (a wind-down the server hung up instead comes back
    // to the player as the card's `leftIn`, LobbyScreen).
    if (this.state.quitting === "meditating") setInPlay(this.state.characterName, null);
    this.stop("Disconnected.");
    this.sync?.stop();
    this.sync = null;
    const account = this.opts.account;
    if (account && this.syncedName !== null) {
      const left = (openPerAccount.get(account) ?? 1) - 1;
      if (left > 0) openPerAccount.set(account, left);
      else openPerAccount.delete(account);
      forgetLocal(localStorage, account, this.syncedName, left <= 0);
      this.syncedName = null;
    }
    this.core.endSocket();
  }

  private view() {
    const v = { ...travelView(this.state), statEditor: this.statEditor };
    return this.heavyRounds ? { ...v, heavyRound: this.heavyRounds.room(v.hostile, this.state.guard ?? {}, (m) => this.state.hardestHits[m]) } : v;
  }

  /**
   * The buff report's view (SYS-platform-beta/party-heals-headless): `heals` as the tab tells it, from the running run's
   * settings, so a leader counts a headless healer in its 50% hold for a downed member (partyProtocol `hasHealer`).
   */
  private reportView(state: GameState): GameState & { heals: boolean; cures: { frees: boolean; clearsSight: boolean } } {
    const running = this.supporting();
    const heals = running && healsParty(this.runSettings!, state.spells ?? []);
    // automation-cures-beyond-poison-review (b): with the run's "Cure Held and Blind" and "Cure Party Members" (U47 pick 2 D), as `heals`.
    const cures = curesParty(running && castsHeldBlindCures(this.runSettings!), state.spells ?? []);
    return { ...state, heals, cures };
  }

  /** The `ail` to the party when this character's held/blind state changes; `self` from the running run's settings. */
  private ailTell(state: GameState): void {
    const held = this.heldWatch.next(state, this.now());
    const blind = state.blind === true;
    const rs = this.supporting() ? this.runSettings : null;
    const on = rs?.cureHeldBlind === true && rs.healSpells === true;
    const spells = state.spells ?? [];
    const self = (held && curesSelf(on, "held", spells)) || (blind && curesSelf(on, "blind", spells));
    const tell = this.ailReporter.next({ party: state.party, held, blind, self });
    if (tell) this.opts.send(signalFrame(tell.to, tell.signal));
  }

  /** way-round-every-trip: the monsters deadly to this character, to the leader it follows (`DeadlyReporter`). */
  private deadlyTell(state: GameState): void {
    const tell = this.deadlyReporter.next(state, this.opts.catalog?.spawnTable, () => lethalWho(state), this.now());
    if (tell) this.opts.send(signalFrame(tell.to, tell.signal));
  }

  private onState(_state: GameState): void {
    if (this.depth > 0) this.dirty = true;
    else this.held(() => this.decide()); // a held partial line flushed by its timer: a state change of its own, as in the tab
  }

  private decide(): void {
    const state = this.state;
    this.startSync(state.characterName);
    // party-buff-reports: this character's `st` lines to its party, as the tab sends them.
    const report = this.buffReporter.next(this.reportView(state), this.now());
    if (report) this.opts.send(signalFrame(report.to, report.signal));
    this.ailTell(state);
    this.deadlyTell(state);
    this.noteDeaths(state);
    this.noteKeys(state);
    this.followExit();
    // Every join sends the character's rank, as the tab's join watch does: a broken group's ranks reset to mid, and a death
    // Rejoin can happen here with the tab closed (SYS-platform-beta/party-join-sends-battle-row).
    if (state.party) {
      const following = state.party.following;
      if (joinedLeader(this.followSeen, following)) {
        this.say(rankCommand(loadRanks(this.opts.account ?? null)[state.characterName.split(" ")[0].toLowerCase()] ?? "mid"));
      }
      this.followSeen = following;
    }
    if (state.playerAttacks > this.pvpSeen) {
      this.pvpSeen = state.playerAttacks;
      if (state.currentRoomId) this.pvpRooms.set(state.currentRoomId, this.now());
    }
    if (state.maxHp > 0) {
      if (this.hpSeen && this.hpSeen.room === state.currentRoomId && state.hp < this.hpSeen.hp) this.hpDrops++;
      this.hpSeen = { room: state.currentRoomId, hp: state.hp };
    }
    this.noteTrail(state.currentRoomId);
    // The operator can switch automation off mid-session (`serverOptions`): end a run in progress.
    const blocked = automationBlock(state.serverOptions ?? VANILLA_SERVER_OPTIONS);
    // way-round-every-trip: a member's list, someone joining or leaving, or its own level moved the deadly rooms, as in the tab.
    const lethal = this.runner?.status.running ? this.tripDangers.next(state, this.opts.catalog?.spawnTable) : null;
    if (lethal) this.runner!.redanger(lethal);
    if (blocked && this.runner?.status.running) this.runner.stop(blocked);
    if (blocked && this.combat?.status.on) this.combat.stop(blocked);
    const view = this.view();
    // P67 soak-planner-move-burst-throttled (trace only, SOAK_RUNNER_TRACE): each view a pending move is settled against, with
    // the game lines heard since the move went, so a refusal read before its answer shows as an empty `heard`.
    const before = this.opts.trace ? (this.runner?.traceState?.().pending as { kind: string; line: number; heard: number | null } | null | undefined) : null;
    this.runner?.update(view);
    if (before?.kind === "move") {
      const fresh = Math.min((view.heardCount ?? 0) - (before.heard ?? view.heardCount ?? 0), view.heardTail?.length ?? 0);
      this.opts.trace?.("view", { room: state.currentRoomId, linesDone: state.linesDone, moveLine: before.line, heardCount: view.heardCount ?? null,
        heard: fresh > 0 ? (view.heardTail ?? []).slice(-fresh) : [], after: this.runner?.traceState?.().pending ?? null });
    }
    if (this.combat?.status.on) this.combat.update(this.combatView(state), false);
    if (state.agility !== undefined) {
      this.statAsked = false;
      const sw = this.statWait;
      if (sw) {
        this.statWait = null;
        (this.opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>)))(sw.timer);
        this.launch(sw.spec, sw.done);
      }
    }
    const wait = this.roomWait;
    if (wait && state.currentRoomId) {
      this.roomWait = null;
      (this.opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>)))(wait.timer);
      this.launch(wait.spec, wait.done);
    }
  }

  /** The tab's key bookkeeping (`useTravel`): floors and kills for the key sources, and the LOOPDROPS `data` ask once. */
  private noteKeys(state: GameState): void {
    this.keys.note(this.opts.graph, state);
    const table = this.opts.catalog?.spawnTable;
    if (this.dropsAsked || !table || state.serverOptions?.loopDrops !== "data") return;
    this.dropsAsked = true;
    for (const q of dropsQueries(table)) this.opts.send(JSON.stringify(q));
  }

  /**
   * The tab's death bookkeeping (`death/recovery.ts`): the worn-gear snapshot, and on a death the marker and the learned danger
   * the player's browser reads back through the sync ("Outside X (your body)"); each death joins the run's report.
   */
  private noteDeaths(state: GameState): void {
    const name = state.characterName;
    if (!name) return;
    // The worn-gear snapshot, the in-play record and, on this connection's first `i`, the hang-up check (runner-hangup-gear-
    // recovery): one connection per client and no grace resume, so the server's answer is "not rejoined".
    this.hangup.update(state, this, this.now(), false);
    if (state.combatTarget) this.lastTarget = state.combatTarget;
    const h = this.hurtBy;
    // The latest blow names the killer, an unseen one (`lastHitBy` "") none (offline-dark-room-unseen-hits).
    const hit = (!!state.lastHitBy && state.lastHitBy !== h.hitBy) || state.sessionDamageTaken !== h.damage;
    if (hit) h.name = state.lastHitBy;
    // A room change with no blow in it forgets the attacker; checked after the death below (the death moves the character).
    const moved = !hit && state.currentRoomId !== h.room;
    h.room = state.currentRoomId;
    h.hitBy = state.lastHitBy;
    h.damage = state.sessionDamageTaken;
    if (state.sessionDeaths <= this.seenDeaths && moved) h.name = "";
    if (state.sessionDeaths > this.seenDeaths) {
      const marker = noteDeath(state, this.now());
      this.deaths.push({
        room: state.deathRoom ?? "", roomName: state.deathRoomName, fighting: this.lastTarget, killedBy: h.name,
        gear: marker?.gear.map((g) => g.name) ?? [], at: this.now(),
      });
      this.lastTarget = "";
      h.name = "";
    }
    this.seenDeaths = state.sessionDeaths;
  }

  /** The tab's settings sync, from the first frame that names the character (`useServerSettings`). */
  private startSync(name: string): void {
    const account = this.opts.account;
    if (this.sync || !account || !name.trim()) return;
    const setTimer = this.opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    const clearTimer = this.opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
    // One storage serves every offline character in the worker: start from nothing but the server's copy, so no earlier
    // holder of this name (or of this account, with none of its characters open) leaks into the sync's upload of local parts.
    const open = openPerAccount.get(account) ?? 0;
    forgetLocal(localStorage, account, name, open === 0);
    openPerAccount.set(account, open + 1);
    this.syncedName = name;
    this.sync = new SettingsSync(account, name, {
      send: (m) => this.opts.send(JSON.stringify(m)),
      storage: () => localStorage,
      setTimer, clearTimer,
      // Sent at once: the player may take the character back at any moment, closing this connection.
      delayMs: 0,
      onReady: () => {
        this.synced = true;
        const p = this.pending;
        this.pending = null;
        if (p) this.launch(p.spec, p.done);
      },
    });
    this.sync.start();
  }

  private submitStats(stats: Record<StatKey, number>): void {
    // the shown last name goes back unchanged so the SAVE keeps it (SYS-character-creation/train-stats-last-name)
    const familyName = this.statEditor?.familyName ?? "";
    this.statEditor = null;
    this.opts.send(JSON.stringify({ type: "statEditorSubmit", givenName: "", familyName, gender: 0, stats, hairLength: "", hairColor: "", eyeColor: "" }));
  }
}
