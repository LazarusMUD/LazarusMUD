import { TypedLines } from "./typedLines.js";
import { NO_STORE, type BankAskView } from "./partyBank.js";
import { trainNeeds, type TrainView } from "./partyTrain.js";
import { PartyDrops, type DropsView, type WayBack } from "./droppedMembers.js";
import { DownWatch, HoldSignal, partyHold, RestWatch, type PartyView } from "./partyProtocol.js";
import { LOOK_NOTE, PartyAid, PartySupport, type CureClock } from "./partySupport.js";
import { freesDropped } from "./partyCure.js";
import { moveDirection, moveDestination, type SavedPath } from "./paths.js";
import type { RoomGraph } from "../model/stream/room-graph.js";
import { PlayerPause } from "./pause.js";
import { LinkHold, RelinkSync } from "./linkHold.js";
import { CastRound, CombatLayer, type CombatView, type FightView } from "./combat.js";
import { NoEffectMemory } from "./noEffect.js";
import type { KnownSpell } from "../model/stream/game-state.js";
import { castsHeldBlindCures, curesMembersHeldBlind, DEFAULT_PROFILE, type CombatProfile } from "./profile.js";
import { RefusedHeals } from "./refusedHeals.js";
import { careReasons } from "./careReasons.js";
import { COINS_LEFT, HeavyLoot } from "../nav/pickups.js";
import { stillInFlight, type MoveInFlight } from "../nav/moveInFlight.js";
import type { Weight } from "../nav/loot.js";
import { RunReasons, buffReasons, type DueReason, type ReasonWords, type RunReason } from "./reasons.js";
import { BuffKeeper, type BuffView, type BuffWait } from "./buffs.js";
import { noTell, type CureAsk, type PartyAil, type PartyTeller } from "../model/partySignal.js";
import { BLIND_NOTE, BlindWatch } from "./blind.js";
import { MAX_FLEE_STEPS } from "../nav/travel/limits.js";
import { CANNOT_ACT_NOTE, CannotActWatch, DOWN_NOTE, HELD_NOTE, HELD_PROBE_MS, urgentNow } from "./cannotAct.js";
import { FEAR_NOTE, FearHold, fearView, isFightLine } from "./fear.js";
import { CoinSplit, splitView, type CoinSplitView } from "./coinSplit.js";
import { CarriedLight } from "./carriedLight.js";
import { WeaponSwap, weaponView, type ArmStep, type WeaponView } from "./weapons.js";
import { darkHeld, darkHold } from "./darkHold.js";
import { may, stepOrder, type StepKind, type Tier } from "./stepOrder.js";
import type { ItemUseView } from "./itemUse.js";

/**
 * The loop runner (`SYS-platform-beta/client-automation`): walks a saved path one step per room
 * arrival (the engine's `room` push), fighting what's hostile, picking up coins and resting or running
 * on HP thresholds. It only ever sends what a player would type, one command at a time, waiting for
 * the game's answer (a room change, or the engine finishing that line) before the next. Client only: no game behaviour
 * changes. It stops, and says why, on anything it wasn't built for: another player, a room off the
 * path, a move or attack that doesn't happen, death, or the player sending a line that takes control (`passthrough.ts`).
 * A line that only changes what it re-reads (a cast, wearing something) holds it until done (`pause.ts`).
 */

/** The profile's thresholds (`profile.ts`; below `runBelow` it steps back the way it came and stops) and the laps. */
export interface RunnerSettings extends Pick<CombatProfile, "restBelow" | "restUntil" | "runBelow"> {
  /** Laps of a loop before stopping; 0 = until stopped. */
  laps: number;
}

export const DEFAULT_SETTINGS: RunnerSettings = { restBelow: 60, restUntil: 95, runBelow: 25, laps: 0 };

/** What the runner reads from the game state each time it changes. */
export interface RunnerView extends ItemUseView, Partial<WeaponView>, Pick<BuffView, "wornOff" | "upLines" | "upSpells" | "castFails" | "castLocks" | "castReady" | "tooDark" | "roomDark" | "castsTyped" | "lightCalls" | "partyBuffs"> {
  /**
   * automation-carried-light-recorded-path (`carriedLight.ts`): the brightest light carried (catalogue light, web-client `lampOf`),
   * and whether a carried light is lit (`lampLitOf`); absent = none known.
   */
  lamp?: string | null;
  lampLit?: boolean;
  /** What the loot rows want from a shop, which a path never visits (`pathTradeWait`); null = nothing. */
  tradeWait?: ReasonWords | null;
  /** Spells refused as too powerful (`GameState.castRefused`): the opener skips them. */
  castRefused?: number;
  /** The character's level: a changed one forgets the refused heals (`RefusedHeals`); absent = unknown. */
  level?: number;
  /** automation-no-effect-handling: weapon / spell no-effect lines seen (`GameState.weaponNoEffect`, `spellNoEffect`). */
  weaponNoEffect?: number;
  spellNoEffect?: number;
  /** automation-caster-attack-ladder: landed attack-spell casts and the last wound tier `look` showed (`CombatView`). */
  castLands?: Readonly<Record<string, number>>;
  /** lines seen (`GameState.roomNoEffect`, automation-room-spell-ladder). */
  noEffect?: number;
  foeCondition?: string | null;
  foeTier?: number | null;
  foeConditionOf?: string | null;
  conditionLines?: number;
  /** lines seen (`GameState.tooSick`): REST refused while poisoned. */
  tooSick?: number;
  /** lines seen (`GameState.illLines`): the slow tick's poison damage (automation-self-cure-poison). */
  ill?: number;
  /** Game lines seen, and the last few (`GameState.heardTail`): a party healer's bare Enter answer (party-heal-sneak-statline-on). */
  heardCount?: number;
  heardTail?: readonly string[];
  room: string | null;
  hp: number;
  maxHp: number;
  /** Mana, the most mana and the pool's kind (the prompt push); null mana = none. */
  ma: number | null;
  maxMa: number | null;
  kai: boolean;
  /** The class fights with martial arts (Mystic in vanilla): the profile's martial verb is used (`CombatView.martialClass`). */
  martialClass?: boolean;
  inCombat: boolean;
  resting: boolean;
  meditating: boolean;
  /** The spellbook (the `self` push), for the profile's heal and attack spells. */
  spells: readonly KnownSpell[];
  /** Players here outside the party (`party.ts` `strangers`): the room spell waits while one is here (owner 2026-11-09). */
  strangers: readonly string[];
  /** Attacks by a player seen so far and the last attacker (`GameState.playerAttacks`); optional so a view without them reads none. */
  playerAttacks?: number;
  playerAttacker?: string;
  /** Every player in the room (client-party-support: the members here it can cast at). */
  roomPlayers: readonly string[];
  /** The party and its `wait` signals (client-party-protocol, party channel): the next move holds for a member below the marks. */
  party: PartyView["party"];
  partyWaits: PartyView["partyWaits"];
  partyResumes?: PartyView["partyResumes"];
  /** party-auto-aid-downed-leaves-party: the drop and invite lines seen (`GameState.playerDrops`, `invitesReceived`). */
  playerDrops?: Readonly<Record<string, number>>;
  invitesReceived?: Readonly<Record<string, number>>;
  /** party-rejoin-after-drop: the `heavy` calls from members our move dropped too heavy (`GameState.heavyCalls`). */
  heavyCalls?: DropsView["heavyCalls"];
  /** party-member-bank-request: the members' `bank` asks (`GameState.bankCalls`); a path has no bank trips, so each is refused. */
  bankCalls?: BankAskView["bankCalls"];
  /** party-leader-ask-reasons: the members' `train` asks, for the run line (`GameState.trainCalls`). */
  trainCalls?: TrainView["trainCalls"];
  /** party-coin-split (`coinSplit.ts`): this character's name, its coin pickups and `share` calls. */
  self?: string;
  coinsPickedUp?: CoinSplitView["coinsPickedUp"];
  shareCalls?: CoinSplitView["shareCalls"];
  /** automation-cannot-act-hold (`GameState.cannotAct`): an ability-71 refusal ate the last command; the run holds and looks now and then. */
  cannotAct?: boolean;
  /** The lines so refused, by number (`GameState.refusedLines`). Absent = not known one by one. */
  refusedLines?: readonly number[];
  /** `GameState.sessionDeaths`: a death ends the path (a knock-down alone is waited out). Absent = not known. */
  deaths?: number;
  /** automation-fear-refusal (`GameState.afraid`): the fear refuses every attack and cast; the run holds them (fear.ts). */
  afraid?: boolean;
  /** automation-cure-blind-held (`GameState.blind`): blind, the run holds (no move on, no new fight) and looks each minute. */
  blind?: boolean;
  /**
   * automation-cures-beyond-poison-review (b): the held / blind signs `CombatLayer.recover` reads with `cureHeldBlind`
   * (`GameState.heldMoves`, `freedLines`, `blindLooks`); see `CombatView`.
   */
  heldMoves?: number;
  /** automation-cures-beyond-poison-review (b): members' held/blind state and the leader's asks (`GameState.partyAils`, `cureAsks`). */
  partyAils?: Readonly<Record<string, PartyAil>>;
  cureAsks?: Readonly<Record<string, CureAsk>>;
  freedLines?: number;
  blindLooks?: number;
  /** The monster to attack: one the engine marks hostile (`occupants.hostile`), else null. */
  hostile: string | null;
  /** Every monster here, and every one the engine marks hostile (the room spell's count). */
  monsters: readonly string[];
  hostiles: readonly string[];
  /** `g <n> <letter>` per coin type on the ground (`coinCommands`). */
  coins: readonly string[];
  /** Coins here won't fit under Pick Up While Carrying (`LootPlan.overLimit`), the pack's weight and that limit; absent = no limit. */
  coinsOver?: { over: boolean; weight: Weight | null; limit: number } | null;
  /** The not-here answers to a pickup (`GameState.getNoMatch`): someone else took the coins. */
  getNoMatch?: number;
  /** How many of the lines sent on this connection the engine has finished (`done`, nav-runner-sync). */
  linesDone: number;
  /** Resumes on a new socket so far (`RelinkSync`); absent = none. */
  relinks?: number;
}

export interface RunnerStatus {
  running: boolean;
  path: string;
  /** 0-based step about to be taken. */
  step: number;
  steps: number;
  lap: number;
  /** What it's doing now ("walking", "fighting", "resting"…), or why it stopped. */
  note: string;
  /** Buffs that are down and wait, and why (`BuffKeeper.waits`, SYS-platform-beta/buff-skip-visible); absent = none. */
  buffWaits?: BuffWait[];
  /** Why a feature isn't acting, newest first (`RunReasons`); absent = none. */
  reasons?: RunReason[];
}

/**
 * Where a stopped path picks up again (`SYS-platform-beta/nav-resume`): the first step taken from the player's room, looking
 * on from the step it stopped at (round past the end for a loop, else back from the start). -1 when the room isn't on the path.
 */
export function resumeStep(path: SavedPath, room: string, stoppedAt: number): number {
  const n = path.steps.length;
  for (let i = 0; i < n; i++) {
    const at = (stoppedAt + i) % n;
    if (path.steps[at].from === room) return at;
  }
  return -1;
}

/**
 * How long a move or a command may go unanswered before the runner gives up on it. Both stay over the page's link-quiet
 * window (web client LINK_QUIET_MS, 12 s; pinned in liveness.test.ts), so a silent cut holds the run before either fires.
 */
// cap: derived over the 12 s link-quiet window in packages/web-client/src/hooks/liveness.ts
export const MOVE_TIMEOUT_MS = 20000;
// cap: derived same as MOVE_TIMEOUT_MS in packages/automation/src/automation/runner.ts
export const ANSWER_TIMEOUT_MS = 20000;
/** Coin pickups that left the coins before giving up. */
// cap: safety retry count (3 coin pickups) before the run gives up on them
const MAX_TRIES = 3;
/** How many path steps back a too-heavy member may stand (party-rejoin-after-drop: its call can come after the next move). */
const BACK_STEPS = 3;

type Pending =
  /** `back`: a walk back for a too-heavy member (party-rejoin-after-drop); the arrival puts the path at that step, not the next. */
  | { kind: "move"; from: string; to: string | null; at: number; line: number; heldMoves: number; back?: number }
  /** `line`: the command's number on the connection. `step`: a path step that isn't a move, so the answer moves the path on. */
  | { kind: "answer"; line: number; at: number; step: boolean };

export class LoopRunner {
  private stepIndex = 0;
  private lap = 1;
  /** A walk back undid a lap's turn: its end was already shared, so the next turn isn't a lap end (party-rejoin-after-drop). */
  private relap = false;
  private pending: Pending | null = null;
  private running = true;
  private note = "starting";
  private coinTries = 0;
  /** `getNoMatch` when coins were last tried. */
  private coinNoMatch = 0;
  private readonly heavy = new HeavyLoot();
  private readonly combat: CombatLayer;
  /** What each typed line marked, taken back when the game refuses it (`typedLines.ts`): one for every layer below. */
  private readonly typed = new TypedLines();
  /** Heals and cures the game refused. */
  private readonly heals = new RefusedHeals();
  private readonly support = new PartySupport(this.heals, this.typed);
  private readonly aid = new PartyAid(this.typed);
  private readonly downs = new DownWatch();
  private readonly rests = new RestWatch();
  /** Who dropped out of the party here, and the leader to rejoin: the session's (`shareDrops`), else this runner's own. */
  private drops = new PartyDrops(NO_STORE);
  private ownDrops = true;
  /** The profile's fight weapon (client-backstab-weapon-swap); this runner never backstabs. */
  private readonly weapons = new WeaponSwap(this.typed);
  /** One cast per round (client-heal-selection-live). */
  private readonly round = new CastRound();
  private readonly buffs = new BuffKeeper(this.typed);
  private buffWaits: BuffWait[] = [];
  private readonly why = new RunReasons();
  private reasons: RunReason[] = [];
  /** party-coin-split: the lap's coins shared with SHARE at each lap end. */
  private readonly split = new CoinSplit(this.typed);
  /** automation-carried-light-recorded-path: a carried light lit once per dark room with no light spell ready. */
  private readonly carriedLight = new CarriedLight(this.typed);
  /** party-wait-rests: `wait`/`resume` to the party as this runner's hold starts and ends. */
  private readonly holdSignal = new HoldSignal();
  private readonly blindWatch = new BlindWatch();
  private readonly cannotActWatch = new CannotActWatch(this.typed);
  private readonly fear = new FearHold();
  private lapDone = false;
  private lastView: RunnerView | null = null;
  /** `playerAttacks` as of the run's start, then as last answered: an attack from before the run never stops it. */
  private pvpSeen = -1;
  private readonly pause = new PlayerPause(ANSWER_TIMEOUT_MS);
  /** The page's link-quiet signal (`LinkHold`, client-travel-stops-on-silent-drop): a silent cut holds the run. */
  readonly link = new LinkHold();
  private readonly relink = new RelinkSync();

  /** Read the session's drop memory (`StreamCore.partyDrops`, party-drops-session-memory) instead of this runner's own. */
  shareDrops(drops: PartyDrops): this {
    this.drops = drops;
    this.ownDrops = false;
    return this;
  }

  constructor(
    private readonly path: SavedPath,
    /** The laps, and the combat profile (`profile.ts`): thresholds, heal and attack spells, mana recovery. */
    private settings: RunnerSettings & Partial<CombatProfile>,
    /** Only for the way back when running; null before the map has loaded. */
    private readonly graph: RoomGraph | null,
    /** Sends a line; returns its number on this connection (for `linesDone`). */
    private readonly put: (command: string) => number,
    private readonly onChange: (status: RunnerStatus) => void,
    private readonly now: () => number,
    /** The step to begin at: the one taken from the player's room, so a loop can start anywhere on it. */
    startAt = 0,
    /** The lap to count from: a resumed loop keeps its count (nav-resume). */
    lap = 1,
    /** Puts a party-channel signal out at once (ADR-0032); not a typed line, so no line number and no pacing. */
    private readonly tell: PartyTeller = noTell,
    /** What failed on which monster (automation-no-effect-handling): one per connection, shared with the other runners (owner s683). */
    noEffect: NoEffectMemory = new NoEffectMemory(),
  ) {
    this.stepIndex = startAt;
    this.lap = lap;
    // The whole profile (client-mana-recovery): it heals, casts and recovers mana as the other runners do. It never backstabs.
    this.combat = new CombatLayer(settings, new Set(), noEffect, this.heals, this.typed);
    onChange(this.status);
  }

  /** Every line this types. */
  private send(text: string): number {
    const line = this.put(text);
    this.cannotActWatch.sent(text, line, this.now());
    return line;
  }

  /** A settings edit while the path runs (SYS-platform-beta/run-settings-live): from the next decision, as the travel runner. */
  reconfigure(settings: RunnerSettings & Partial<CombatProfile>): void {
    this.settings = settings;
    this.combat.retune(settings);
  }

  get status(): RunnerStatus {
    return {
      running: this.running,
      path: this.path.name,
      step: this.stepIndex,
      steps: this.path.steps.length,
      lap: this.lap,
      note: this.note,
      ...(this.running && this.buffWaits.length ? { buffWaits: this.buffWaits } : {}),
      ...(this.running && this.reasons.length ? { reasons: this.reasons } : {}),
    };
  }

  /**
   * The move this path typed and has not landed from yet, or null; as `TravelRunner.moveInFlight`, a path that stopped with one
   * on its way still tells it. Its line number only when the map shows the exit leads straight to the next room.
   */
  moveInFlight(): MoveInFlight | null {
    const left = this.leftMoving;
    if (!this.running) return left && this.now() - left.at < ANSWER_TIMEOUT_MS ? left : null;
    if (this.stepping) return { from: this.stepping.from, at: this.stepping.at, line: this.stepping.line };
    const p = this.pending;
    if (p?.kind !== "move") return null;
    return { from: p.from, at: p.at, ...(p.to !== null && this.dirTo(p.from, p.to) ? { line: p.line } : {}) };
  }
  private leftMoving: MoveInFlight | null = null;

  /** The move the run this path takes over from left unanswered (path-start-trip-move-in-flight); set before the first look. */
  after: MoveInFlight | null = null;

  /** The same wait as `TravelRunner.after`; once answered, the path goes on from the step taken in the room it is in, or stops. */
  private beforeUnanswered(v: RunnerView): boolean {
    if (!this.after) return false;
    if (stillInFlight(this.after, v.room, v.linesDone, this.now())) return true;
    this.after = null;
    const at = resumeStep(this.path, v.room!, this.stepIndex);
    if (at >= 0) this.stepIndex = at;
    return false; // off the path: `walk` stops it
  }

  /** Ends the run; `why` is shown to the player. */
  stop(why: string): void {
    if (!this.running) return;
    this.leftMoving = this.moveInFlight();
    this.running = false;
    this.pending = null;
    this.note = why;
    this.onChange(this.status);
  }

  /** Every game-state change, and a timer tick (for timeouts). */
  update(view: RunnerView): void {
    const before = JSON.stringify(this.status);
    this.lastView = view;
    if (!this.running) return;
    const link = this.link.check();
    if (link === "hold") return;
    if (link === "resumed") {
      if (this.pending) this.pending.at = this.now();
      this.pause.rearm(this.now());
      this.relink.rearm(this.now());
    }
    const moving = this.pending?.kind === "move" || this.pause.active;
    const at = this.relink.check(view, moving, this.now(), ANSWER_TIMEOUT_MS, () => this.send(""));
    if (at === "late") this.stop("Stopped: the game didn't answer.");
    if (at === "wait" || at === "late") return;
    // The move didn't leave its room: the path sends it again (`RelinkSync`).
    if (at === "synced" && this.pending?.kind === "move" && view.room === this.pending.from) this.pending = null;
    this.decide({ ...view, castReady: this.round.ready(this.now()) });
    this.buffWaits = this.buffs.waits(this.settings, view, this.now());
    this.reasons = this.why.update([...buffReasons(this.buffWaits), ...careReasons({
      combat: this.combat, support: this.support, buffs: this.buffs, settings: this.settings, view: { ...view, dropped: this.drops.members }, now: this.now(), afraid: this.fear.holding, lightNote: false,
    }), view.tradeWait ?? null, this.heavyWait(view), ...this.drops.bankHost.needs(view, this.now()), ...trainNeeds(view, this.now())], this.now());
    if (JSON.stringify(this.status) !== before) this.onChange(this.status);
  }

  /** Coins left for the carry limit, for the run line (automation-silent-feature-sweep, lot (c)). */
  private heavyWait(v: RunnerView): DueReason | null {
    if (!v.coinsOver) return null;
    this.heavy.update(v.coinsOver.over, v.coinsOver.weight, v.coinsOver.limit);
    return this.heavy.wait;
  }

  /** A timer tick with no new state: only timeouts can fire. */
  tick(): void {
    if (this.lastView) this.update(this.lastView);
  }

  /** The player sent a line that holds the run until it is done (`passthrough.ts` `pause`); `line` is its number, `moves` whether it can move them (`mayMove`). */
  holdFor(line: number, moves = true): void {
    this.pause.hold(line, this.now(), moves);
  }

  /** party-leader-down-member-behind: knocked down or up again, said to the members who followed (ADR-0032 `leader` route). */
  private tellLeader(): void {
    const t = this.drops.leaderTell();
    if (t) this.tell(t.to, t.signal);
  }

  private decide(v: RunnerView): void {
    if (this.ownDrops) this.drops.step(v, this.now());
    // run-cannot-move-hold: a death ends the path; a knock-down is waited out, whoever aids or heals the character up again.
    this.deathsSeen ??= v.deaths ?? 0;
    if ((v.deaths ?? 0) > this.deathsSeen) return this.stop("Stopped: you died.");
    if (!v.room) return this.stop("Stopped: the client doesn't know which room you're in.");
    // A player who only walks in stops nothing (owner 2026-11-09); one who attacks stops the path (the player decides).
    const attacks = v.playerAttacks ?? 0;
    if (this.pvpSeen < 0) this.pvpSeen = attacks;
    if (attacks > this.pvpSeen) {
      this.pvpSeen = attacks;
      if (v.playerAttacker) return this.stop(`Stopped: ${v.playerAttacker} attacked you.`);
    }
    if (v.maxHp > 0 && v.hp <= 0) {
      this.holdMove(v);
      this.tellLeader();
      this.note = DOWN_NOTE;
      return;
    }
    this.tellLeader();
    if (this.beforeUnanswered(v)) {
      this.note = "waiting for your last move";
      return;
    }
    // automation-cannot-act-hold: the last line was refused. Something urgent goes on below, one line a refusal; else a look now and then.
    const { act, eaten } = this.cannotActWatch.step(v, () => urgentNow({
      hostile: v.hostiles.length > 0 || v.hostile !== null, inCombat: v.inCombat, leaving: this.stepping !== null, hurt: this.combat.mustRun(v),
    }), this.now());
    for (const { text: line, back } of eaten) {
      this.round.eaten(line, this.combat.castsAttack(line));
      this.combat.lineEaten(line, back);
    }
    if (act !== "free") {
      this.holdMove(v);
      this.pause.notMoved(v.linesDone);
      this.note = CANNOT_ACT_NOTE;
      // Not `command`: the look must not take the place of a move still to be read (it landed as the hold began).
      if (act === "look") this.send("l");
      if (act !== "try") return;
    }
    if (this.stepping) return this.stepOut(v, act === "try");
    if (this.held && (v.freedLines ?? 0) > this.held.freed) this.held = null;
    // automation-fear-refusal: afraid, no cast is chosen (the fear refuses heals and buffs too) and fight lines are held, one let
    // through now and then as the probe; moves and item heals go on. The refused attack was no failed try.
    const wasAfraid = this.fear.holding;
    if (this.fear.update(v.afraid === true, this.now())) {
      if (!wasAfraid) this.combat.attackEaten();
      if (!this.fear.probeDue(this.now())) v = fearView(v);
    }

    const view: CombatView = v;
    const fv: FightView = { ...v, foes: v.hostiles };
    // A room spell's fight is held across a kill's (automation-room-spell-ladder).
    this.combat.watchRoom(fv, this.now());
    // Low HP doesn't wait for an attack's answer; a move already sent is leaving anyway.
    // A heal for the fight (client-heal-in-combat) comes before the run mark: while one is due, the fight goes on.
    const heal = this.combat.fightHeal(view, fv);
    // Held (run-cannot-move-hold), there is no stepping back: it fights, heals and cures on until it can move.
    const low = this.combat.mustRun(view) && !heal && !this.heldNow();
    // Nor for a path step whose landing the recording doesn't say: it may be a move too (travel-escape-move-in-flight).
    const stepSent = this.pending?.kind === "move" || (this.pending?.kind === "answer" && this.pending.step);
    if (low && !stepSent && !this.pause.moving(v.linesDone, this.now())) return this.run(v, this.combat.runWhy(view));
    if (this.pending && !this.settle(v)) return;
    if (low && !this.heldNow() && !this.pause.moving(v.linesDone, this.now())) return this.run(v, this.combat.runWhy(view));
    const held = this.pause.check(this.path.steps[this.stepIndex]?.from ?? null, v.room, v.linesDone, this.now());
    if (held === "wait") {
      this.note = "waiting for your command";
      return;
    }
    if (held === "moved") return this.stop("Stopped: you moved.");

    if (heal && heal !== "hold") {
      this.combat.fightHealSent({ spell: heal.spell, v: view });
      this.note = `healing (${heal.spell.short}) in the fight`;
      return this.command(heal.command, v);
    }
    // automation-item-use: no heal spell due, a heal item over the run mark (owner Q2a). A use breaks no combat: no attack again.
    const healItem = heal ? null : this.combat.healItem(view, this.now());
    if (healItem) {
      this.note = `using ${healItem.item} in the fight`;
      return this.command(healItem.command, v);
    }
    // A member here who is down is aided next, in a fight too (party-auto-aid-downed): AID breaks no combat.
    const aid = this.aid.next(this.settings, { ...v, dropped: this.drops.members });
    if (aid?.command) {
      this.note = aid.note;
      return this.command(aid.command, v);
    }
    // A dropped member left the party list: the leader re-invites, the member joins back (party-auto-aid-downed-leaves-party).
    // party-rejoin-after-drop: a member the leader's move dropped too heavy tells that leader (ADR-0032 `heavy` route).
    for (let t = this.drops.heavyTell(this.now()); t; t = this.drops.heavyTell(this.now())) this.tell(t.to, t.signal);
    const dropCmd = this.drops.command(this.typed);
    if (dropCmd) {
      this.note = `party: ${dropCmd}`;
      return this.command(dropCmd, v);
    }
    // party-member-bank-request: a path makes no bank trips, so a member's bank ask is refused ("no bank in reach").
    for (const t of this.drops.bankHost.next(this.settings.partyBankAsks ?? DEFAULT_PROFILE.partyBankAsks, "noBanks", false, v, this.now()).tells) this.tell(t.to, t.signal);
    // Then your poison (automation-self-cure-poison, owner s647): after your fight heal, before a member's heal or cure.
    const cure = heal ? null : this.combat.ownCastDue(view, fv) ? this.combat.selfCure(view, true) : null;
    if (cure && cure !== "hold") {
      this.combat.fightHealSent();
      this.note = `${cure.what} (${cure.spell.short}) in the fight`;
      return this.command(cure.command, v);
    }
    // automation-item-use: no cure spell to cast, a cure item (same poison signs; `fightCure`), before a spell opens the fight too
    // (automation-cure-item-before-opener). A use breaks no combat.
    const cureItem = heal || cure ? null : this.combat.ownCastDue(view, fv) ? this.combat.cureItem(view, true, this.now()) : null;
    if (cureItem) {
      this.note = `${cureItem.what} (${cureItem.item}) in the fight`;
      return this.command(cureItem.command, v);
    }
    // A member under their fight line is healed next (automation-healing-redesign), else cured (automation-party-cure-in-fight):
    // the round's one cast, so attack again next.
    const mate = heal || cure ? null : this.combat.castDue(fv) ? this.support.fightHeal(this.settings, { ...v, dropped: this.drops.members }, this.cureClock()) : null;
    for (const t of this.support.takeTells()) this.tell(t.to, t.signal);
    const lookMate = this.support.takeLook();
    if (lookMate !== null) {
      this.note = LOOK_NOTE;
      return this.command(lookMate, v);
    }
    if (mate?.command) {
      this.combat.fightHealSent();
      this.note = `${mate.note} in the fight`;
      return this.command(mate.command, v);
    }
    // A cure or member heal held for the next round counts as this round's cast, like a held heal of your own.
    const cast = heal ?? (cure || mate ? "hold" : null);
    // A too-dark room is lit before anything else (automation-light-late-recast): the cast ends autocombat, so attack again next.
    const lit = cast ? null : this.buffs.lightNow(this.settings, v, this.now());
    if (lit?.command) {
      if (v.inCombat || this.combat.engaged(view)) this.combat.fightHealSent();
      this.note = lit.note;
      return this.command(lit.command, v);
    }
    // No light spell ready: a carried light, lit once, then one look (automation-carried-light-recorded-path, as Auto-Combat).
    const lamp = cast ? null : this.carriedLight.step({
      room: v.room, roomDark: v.roomDark, rule: v.roomDark === true ? this.buffs.lightRule(this.settings, v) : null, cast: lit, lamp: v.lamp ?? null, lampLit: !!v.lampLit,
    });
    if (lamp) {
      if (v.inCombat || this.combat.engaged(view)) this.combat.fightHealSent();
      this.note = lamp.note;
      return this.command(lamp.command, v);
    }
    // No light of ours for it (automation-light-party-ask): ask the party members here.
    const ask = cast ? null : this.buffs.askLight(this.settings, v);
    if (ask) {
      this.note = "asking the party for light";
      this.tell(ask.to, ask.signal);
    }
    const fb = this.combat.fightBuff(this.buffs, this.settings, view, this.now(), cast);
    if (fb && fb !== "hold") {
      this.combat.fightHealSent();
      this.note = `${fb.note} in the fight`;
      return this.command(fb.command, v);
    }
    if (this.combat.engaged(view)) {
      const out = this.combat.spellStep(fv, this.now());
      if (out) {
        this.note = out.note;
        return this.command(out.command, v);
      }
      if (!this.combat.onSpell()) {
        const arm = this.weapons.arm((v.hostile ? this.combat.weaponFor(v.hostile, view) : null) ?? this.settings.fightWeapon ?? "", weaponView(v));
        if (arm) return this.armStep(arm, v);
      }
      this.note = "fighting";
      return;
    }
    // autocombat-delay-after-heal: a fight our own line broke is attacked again before the checks that keep a new one from starting.
    const owed = this.combat.owed(fv);
    if (owed) {
      this.note = `attacking ${owed.split(" ").slice(1).join(" ")} again`;
      return this.command(owed, v);
    }
    // automation-cure-blind-held (owner s648): blind, the room it knows is stale, so no new fight unless something strikes it.
    const blind = this.blindWatch.update(v.blind === true, v.hp, this.now());
    // automation-no-effect-handling: a monster nothing we fight with can hurt (the game said so) is left be.
    const hopeless = v.hostile ? this.combat.hopeless(v.hostile, view) : false;
    if (v.hostile && !hopeless && (!blind || this.blindWatch.takeStruck())) {
      if (this.combat.opensWithWeapon(fv)) {
        const arm = this.weapons.arm(this.combat.weaponFor(v.hostile, view) ?? this.settings.fightWeapon ?? "", weaponView(v));
        if (arm) return this.armStep(arm, v);
      }
      const a = this.combat.attack(v.hostile, "a", fv, this.now());
      if (a.kind === "stop") return this.stop(a.why);
      if (a.kind === "leave") {
        this.note = a.why;
        return;
      }
      if (a.kind === "again") return;
      this.note = `attacking ${v.hostile}`;
      return this.command(a.command, v);
    }
    this.combat.calm();

    if (v.coins.length > 0 && this.coinTries < MAX_TRIES) {
      this.coinTries++;
      this.coinNoMatch = v.getNoMatch ?? 0;
      this.typed.together(v.coins, () => (this.coinTries = Math.max(0, this.coinTries - 1)));
      this.note = "picking up coins";
      for (const c of v.coins.slice(0, -1)) this.send(c);
      return this.command(v.coins.at(-1)!, v);
    }
    if (v.coins.length > 0 && this.coinTries === MAX_TRIES) {
      this.coinTries++; // told once in this room
      if ((v.getNoMatch ?? 0) === this.coinNoMatch) this.why.tell(COINS_LEFT, this.now());
    }

    const help = this.support.next(this.settings, { ...v, dropped: this.drops.members }, this.cureClock());
    for (const t of this.support.takeTells()) this.tell(t.to, t.signal);
    const look = this.support.takeLook();
    if (look !== null) {
      this.note = LOOK_NOTE;
      return this.command(look, v);
    }
    if (help) {
      this.note = help.note;
      return help.command ? this.command(help.command, v) : undefined;
    }
    const recovery = this.combat.recovery(view);
    // The order's facts for this decision (SYS-platform-beta/runner-defend-first-foundation, `stepOrder.ts`): the one order the
    // Travel runner runs too. A path has no obstacle work (a recorded path with doors runs as a Travel loop), so tier 4 is never
    // due here. Its carried light was lit above (`carriedLight`); short of mana in the dark with none, it rests by the marks or stops.
    const darkView = {
      roomDark: v.roomDark, rule: this.buffs.lightRule(this.settings, v), cast: lit, lamp: v.lamp ?? null,
      lampTried: this.carriedLight.triedIn(v.room), lampLit: !!v.lampLit,
    };
    this.tier = stepOrder({
      defend: v.inCombat || (!!v.hostile && !blind),
      dark: darkHeld(darkView),
      recover: recovery === "needed" && !v.hostile,
      obstacle: false,
    });
    if (recovery === "needed") {
      const r = this.combat.recover(view, this.now());
      if (r.kind === "stop") return this.stop(r.why);
      // While Resting buffs go out just before the rest (automation-rest-time-heal-spells).
      const restBuff = r.kind === "rest" ? this.buffs.next(this.settings, v, this.now(), false, true) : null;
      if (restBuff) {
        this.note = restBuff.note;
        return restBuff.command ? this.command(restBuff.command, v) : undefined;
      }
      this.note = this.combat.noteFor(r, view);
      const line = CombatLayer.lineFor(r);
      if (line) return this.command(line, v);
      return;
    }
    // The light step (owner s650 "dark + no sight: hold, never move"): the cast itself went out above, before the fight.
    const darkStep = darkHold({ ...darkView, engaged: false, restDue: false });
    if (darkStep) {
      if (darkStep.kind === "stop") return this.stop(darkStep.why);
      this.note = darkStep.note;
      if (darkStep.kind !== "wait") return this.command(darkStep.command, v);
      return;
    }
    if (this.lapDone) {
      this.lapDone = false;
      for (const t of this.split.lapEnd(this.settings, splitView(v))) this.tell(t.to, t.signal);
    }
    const share = this.split.next(this.settings, splitView(v));
    if (share) {
      this.note = "sharing this lap's coins";
      return this.command(share, v);
    }
    const buff = this.buffs.next(this.settings, v, this.now());
    if (buff) {
      this.note = buff.note;
      return buff.command ? this.command(buff.command, v) : undefined;
    }

    // party-rejoin-after-drop: a member our move dropped too heavy can follow again; back to the room it fell behind in.
    // automation-cures-beyond-poison-review (b): a held one too, first, when someone can free it there.
    const heavy = blind ? null : this.drops.heavyMembers.back(freesDropped(curesMembersHeldBlind(this.settings), castsHeldBlindCures(this.settings) ? v : { ...v, spells: [] }), this.settings.partyWaitHp !== 0);
    if (heavy && (!this.may("move") || this.walkBack(v, heavy))) return;

    // Blind holds the run in place like a party hold (owner s648), so the party is told to wait too.
    const hold = blind ? BLIND_NOTE : partyHold(this.settings, { ...v, downed: this.downs.update(this.settings, v.party, this.drops.members.down(this.now())), dropped: this.drops.members.down(this.now()), heavy: this.drops.hold(this.settings.partyWaitHp !== 0, this.now()), topUps: this.rests.update(v.party, v.partyResumes, this.now()) }, this.now());
    this.rests.held(hold);
    const holdTell = this.holdSignal.next(this.settings, v.party, hold !== null);
    if (holdTell) this.tell(holdTell.to, holdTell.signal);
    if (hold) {
      this.note = hold;
      const look = blind ? this.blindWatch.relook(this.now()) : null;
      if (look) return this.command(look, v);
      // The party waits, so top up while it does (SYS-platform-beta/party-wait-rests); nothing hostile is here.
      const idle = v.inCombat ? null : this.combat.idleRest(view);
      if (idle) {
        this.note = `${hold}; ${this.combat.noteFor(idle, view)}`;
        const line = CombatLayer.lineFor(idle);
        if (line) return this.command(line, v);
      }
      return;
    }
    this.combat.idleDone();
    if (this.may("move")) this.walk(v);
  }

  /** The tier this decision's facts set (`stepOrder`); a move line asks `may` first. */
  private tier: Tier = 5;

  private may(kind: StepKind): boolean {
    return may(this.tier, kind);
  }

  /** `RunnerView.deaths` when the path began. */
  private deathsSeen: number | null = null;
  /** The game refused a move because the player is held: when a move goes again, unless the wear-off line (`freedLines`) comes first. */
  private held: { next: number; freed: number } | null = null;

  private heldNow(): boolean {
    return this.held !== null && this.now() < this.held.next;
  }

  /**
   * As `TravelRunner.holdMove`: while the character is down or can't act nothing times out, a move that landed stays to be read,
   * and a move or step the hold ate is dropped, so the path sends it again.
   */
  private holdMove(v: RunnerView): void {
    const now = this.now();
    this.pause.rearm(now);
    const p = this.pending;
    if (!p) return;
    if (v.linesDone < p.line) this.pending = { ...p, at: now };
    else if (p.kind === "answer" || v.room === p.from) this.pending = null;
  }

  /** Whether the last command has been answered; stops the run if it went wrong. */
  private settle(v: RunnerView): boolean {
    const p = this.pending!;
    const late = this.now() - p.at;
    if (p.kind === "answer") {
      if (v.linesDone < p.line && late < ANSWER_TIMEOUT_MS) return false;
      this.pending = null;
      if (p.step) this.advance();
      return this.running;
    }
    if (v.room === p.from) {
      if ((v.heldMoves ?? 0) > p.heldMoves) {
        this.pending = null;
        this.held = { next: this.now() + HELD_PROBE_MS, freed: v.freedLines ?? 0 };
        this.note = HELD_NOTE;
        return this.running;
      }
      if (late < MOVE_TIMEOUT_MS) return false;
      this.pending = null; // given up on: nothing is on its way
      this.stop(`Stopped: the move "${this.path.steps[this.stepIndex].command}" didn't happen.`);
      return false;
    }
    this.pending = null;
    this.held = null;
    if (p.to !== null && v.room !== p.to) {
      this.stop("Stopped: that move went somewhere off the path.");
      return false;
    }
    if (p.back !== undefined) this.stepIndex = p.back;
    else this.advance();
    this.coinTries = 0;
    return this.running;
  }

  private advance(): void {
    this.stepIndex++;
    if (this.stepIndex < this.path.steps.length) return;
    if (!this.path.loop) return this.stop("Done: the path is finished.");
    if (this.settings.laps > 0 && this.lap >= this.settings.laps) return this.stop(`Done: ${this.lap} laps.`);
    this.stepIndex = 0;
    this.lap++;
    this.lapDone = !this.relap;
    this.relap = false;
  }

  private walk(v: RunnerView): void {
    const step = this.path.steps[this.stepIndex];
    if (v.room !== step.from) return this.stop("Stopped: you're not on the path.");
    if (!step.command) return this.stop("Stopped: the recording can't repeat this step.");
    if (this.heldNow()) {
      this.note = HELD_NOTE;
      return;
    }
    this.note = "walking";
    const heldMoves = v.heldMoves ?? 0;
    const line = this.send(step.command);
    if (moveDirection(step.command)) {
      this.pending = { kind: "move", from: v.room, to: this.expectedRoom(), at: this.now(), line, heldMoves };
    } else {
      // Not a move (opening a door): the next step's room says whether it moved anyway.
      const next = this.expectedRoom();
      if (next !== null && next !== v.room) this.pending = { kind: "move", from: v.room, to: next, at: this.now(), line, heldMoves };
      else this.pending = { kind: "answer", line, at: this.now(), step: true };
    }
  }

  /** The room the current step should reach: the next step's room, or the start for a loop's last step. */
  private expectedRoom(): string | null {
    const next = this.path.steps[this.stepIndex + 1] ?? (this.path.loop ? this.path.steps[0] : undefined);
    return next?.from ?? null;
  }

  private armStep(step: ArmStep, v: RunnerView): void {
    if (step.kind === "stop") return this.stop(step.why);
    this.note = step.note;
    this.command(step.command, v);
  }

  private command(text: string, _v: RunnerView): void {
    // autocombat-delay-after-heal: a cast that breaks the fight takes the attack with it, in the same breath.
    // Confused, one line at a time: the attack goes next, once the cast is answered (`owed`).
    const follow = this.combat.takeFollow();
    const back = this.cannotActWatch.holding ? null : follow;
    if (this.fear.holding && isFightLine(text)) {
      // Held or the probe: neither is a try that stops the run (a probe the fear refuses tells only that it goes on).
      this.combat.attackEaten();
      if (!this.fear.allows(text, this.now())) {
        this.note = FEAR_NOTE;
        return;
      }
    }
    this.round.sent(text, this.now(), this.combat.castsAttack(text));
    this.pending = { kind: "answer", line: this.send(text), at: this.now(), step: false };
    if (back) this.pending = { kind: "answer", line: this.send(back), at: this.now(), step: false };
  }

  /** Low HP or mana (`why`, `CombatLayer.runWhy`): step back toward the previous room on the path, and on while a monster is there, then stop. */
  private run(v: RunnerView, why: string): void {
    const back = this.stepBack(v.room!);
    if (!back) return this.stop(`Stopped: ${why} and no way back.`);
    this.pending = null;
    this.stepping = { from: v.room!, back, why, line: this.send(back), at: this.now(), steps: 1 };
    this.note = `stepping back (${back}): ${why}`;
  }

  /** The step back of `run`, until the game has answered it: a refusal that ate it must not end the path in the room it runs from. */
  private stepping: { from: string; back: string; why: string; line: number; at: number; steps: number } | null = null;

  /**
   * The step back is answered: stop, or step back again while something hostile is here. Monsters follow
   * (SYS-monster-movement/post-boot-follow-chance), and a path that stopped beside one left the player under its blows.
   * `again`: it was refused, so it goes once more (SYS-platform-beta/nav-confused-still-tries-to-leave).
   */
  private stepOut(v: RunnerView, again: boolean): void {
    const { from, back, why, line, at, steps } = this.stepping!;
    if (v.room === from && again) {
      this.stepping = { from, back, why, line: this.send(back), at: this.now(), steps };
      return;
    }
    // A follower's arrival is told after the room is: the whole answer first.
    if (v.linesDone < line && this.now() - at < ANSWER_TIMEOUT_MS) return;
    if (v.room !== from && v.hostiles.length > 0 && steps < MAX_FLEE_STEPS) {
      const i = this.prevStep();
      if (i >= 0 && this.path.steps[i].from === v.room) this.stepIndex = i;
      const next = this.stepBack(v.room!);
      if (!next) return this.stop(`Stopped: ${why} and no way back.`);
      this.stepping = { from: v.room!, back: next, why, line: this.send(next), at: this.now(), steps: steps + 1 };
      this.note = `stepping back (${next}): ${why}`;
      return;
    }
    this.stop(`Stepped back (${back}) and stopped: ${why}.`);
  }

  /** The path step before the current one (a loop wraps), or -1 at a path's start. */
  private prevStep(): number {
    return this.stepIndex > 0 ? this.stepIndex - 1 : this.path.loop ? this.path.steps.length - 1 : -1;
  }

  private stepBack(room: string): string | null {
    const i = this.prevStep();
    return i < 0 ? null : this.dirTo(room, this.path.steps[i].from);
  }

  /** The move from `room` straight to `to`, or null (the same room, no map, or not next door). */
  private dirTo(room: string, to: string): string | null {
    if (to === room || !this.graph) return null;
    const dirs = ["n", "s", "e", "w", "ne", "nw", "se", "sw", "u", "d"];
    const graph = this.graph;
    return dirs.find((d) => moveDestination(graph, room, d) === to) ?? null;
  }

  /**
   * A too-heavy member is `ready` (`HeavyMembers.back`): it stands where one of the path's last steps left it (the runner may
   * have moved on before the member's call came). The runner steps back along the path, one room per move, each arrival
   * putting the path at that step again; `invite` goes once it is there (`PartyDrops.command`). Anywhere else (unknown, or not
   * one of the last `BACK_STEPS` steps' rooms) the path can't say the way, and the run stops and says so.
   */
  /** The clock and the members our move dropped held who are here, for `PartySupport`'s held/blind cures. */
  private cureClock(): CureClock {
    return { now: this.now(), heldHere: this.drops.heavyMembers.heldHere() };
  }

  /** false: a held member with no known way back, so the run holds for it as before (nothing sent). */
  private walkBack(v: RunnerView, b: WayBack): boolean {
    if (this.heldNow()) {
      this.note = HELD_NOTE;
      return true;
    }
    const i = this.prevStep();
    const n = this.path.steps.length;
    const behind = (d: number) => (this.path.loop ? (this.stepIndex - d + n * BACK_STEPS) % n : this.stepIndex - d);
    let onPath = false;
    for (let d = 1; d <= BACK_STEPS && !onPath; d++) onPath = behind(d) >= 0 && this.path.steps[behind(d)].from === b.room;
    const dir = i >= 0 && onPath ? this.dirTo(v.room!, this.path.steps[i].from) : null;
    if (!dir) {
      this.drops.heavyMembers.forget(b.name);
      if (b.lost) {
        this.stop(`Stopped: ${b.name} was left behind, and the way back to them isn't known.`);
        return true;
      }
      if (b.held) return false;
      this.stop(`Stopped: ${b.name} can follow again, but the way back to them isn't known.`);
      return true;
    }
    if (this.stepIndex === 0) {
      this.lap--;
      this.relap = true;
    }
    this.note = `going back for ${b.name}`;
    this.pending = { kind: "move", from: v.room!, to: this.path.steps[i].from, at: this.now(), line: this.send(dir), heldMoves: v.heldMoves ?? 0, back: i };
    return true;
  }
}
