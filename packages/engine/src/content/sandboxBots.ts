import type { RunTally } from "@lazarus/protocol/offlineCard";
import type { GameData } from "../types/templates.js";
import type { LoopbackSocket } from "../offline/loopbackSocket.js";
import type { OfflineHandle, RunnerStatus, RunSpec } from "../offline/offlineRunner.js";
import { classCreatable } from "../net/creation.js";
import { BOT_RUN_SETTINGS } from "../platform/bots/governor.js";
import { botClasses } from "../platform/bots/roster.js";
import { mulberry32 } from "../util/rng.js";
import { mapKey } from "./livePatch.js";
import { realBuild } from "./realBuild.js";
import { newCharacters, reachFrom, walkWorld, type Walker, type WalkWorld } from "./exitReach.js";
import { anchor, type RecordsOf } from "./worldChecklist.js";
import type { SandboxCharacterSetup } from "./sandbox.js";

/*
 * The bot playtest (SYS-platform-beta/editor-bot-playtest B1; mmud/docs/ideas/editor-experience.md §18): bots walk or hunt an
 * area of the draft in its sandbox, and the report says which rooms no bot could reach, where bots died and where they got
 * stuck. Nothing new in the game: each bot is a sandbox character set up as a real build (content/realBuild.ts, §17.1), handed
 * to the sandbox's own offline runner (offline/offlineRunner.ts: web-client `headless/`, unchanged; T5: never the live
 * server's), and the runner plays it as it plays an offline character. Rooms no exit these bots can pass leads to from
 * the start room are a fact of the draft's graph (exitReach.ts `reachFrom`), not of a run.
 */

// cap: internal  sandbox host load (main s795c, design §18.4): bots in one playtest
export const PLAYTEST_BOTS_MAX = 4;
// cap: internal  sandbox host load (main s795c, design §18.4): a playtest's length in game minutes
export const PLAYTEST_MINUTES_MAX = 10;
// cap: input  rooms named in one playtest ask (as SANDBOX_RESET_ROOMS_MAX)
export const PLAYTEST_ROOMS_MAX = 2000;
/**
 * The live bots' settings without their errands: a playtest is a few minutes in the builder's area at the band asked, so a bot that
 * walked off to a bank or a trainer would report rooms the builder didn't ask about, at a level out of the band.
 */
export const PLAYTEST_RUN_SETTINGS: Readonly<Record<string, unknown>> = Object.freeze({ ...BOT_RUN_SETTINGS, bankAt: 0, trainOnLevel: false });
/** The sandbox's 1 s tick: ticks in a game minute. */
const TICKS_PER_MINUTE = 60;

/** What the builder asks for: the area's rooms (`map/room`), how many bots, their level band, walk or hunt, how long. */
export interface BotPlaytestAsk {
  rooms: string[];
  count: number;
  band: { min: number; max: number };
  /** walk: Travel to each room of the area in turn; hunt: the planner's loop for the band, from the area's first room. */
  kind: "walk" | "hunt";
  minutes: number;
}

export interface BotDeath {
  room: string;
  roomName: string;
  /** The last blow's striker as the game's line named them; "" when unknown. */
  killedBy: string;
}

/** A run that stopped short (the runner's own words), and where the bot stood. */
export interface BotStop {
  room: string | null;
  note: string;
}

export interface BotResult {
  character: number;
  name: string;
  race: string;
  className: string;
  level: number;
  /** Rooms the bot stood in (`map/room`), in the order first entered. */
  entered: string[];
  deaths: BotDeath[];
  stops: BotStop[];
}

export interface BotPlaytestReport {
  running: boolean;
  kind: BotPlaytestAsk["kind"];
  ticks: number;
  ticksMax: number;
  bots: BotResult[];
  /** The area's rooms that no exits these bots can pass lead to from the start room (from the graph), less any a bot entered. */
  unreachable: string[];
  /** The area's rooms reachable on paper that no bot entered (a gate, a key, a door the runner would not pass, or time). */
  unentered: string[];
  /** Why it ended early (the runner failed), else null. */
  failed: string | null;
}

/** The runner calls the playtest makes (offline/offlineRunner.ts `OfflineRunner`). */
export interface PlaytestRunner {
  open(account?: string | null): Promise<OfflineHandle>;
  start(handle: OfflineHandle, spec: RunSpec): Promise<string | null>;
  stop(handle: OfflineHandle, why: string): void;
  close(): Promise<void>;
}

/** The sandbox calls the playtest makes (content/sandbox.ts `SandboxEngine`). */
export interface PlaytestSandbox {
  addCharacter(name: string, setup: SandboxCharacterSetup): { ok: true; character: number } | { ok: false; message: string };
  handOver(n: number, sock: LoopbackSocket): { ok: true } | { ok: false; message: string };
  dropCharacter(n: number): void;
  roomOf(n: number): string | null;
  onStep(f: () => void): () => void;
  characterCount(): number;
}

/** Why the ask cannot run, or null. `roomExists` reads the draft's rooms. */
export function checkPlaytest(ask: BotPlaytestAsk, roomExists: (room: string) => boolean): string | null {
  if (!Number.isInteger(ask.count) || ask.count < 1 || ask.count > PLAYTEST_BOTS_MAX) return `A playtest takes 1 to ${PLAYTEST_BOTS_MAX} bots.`;
  if (!Number.isInteger(ask.minutes) || ask.minutes < 1 || ask.minutes > PLAYTEST_MINUTES_MAX) return `A playtest runs 1 to ${PLAYTEST_MINUTES_MAX} minutes.`;
  const { min, max } = ask.band ?? {};
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min) return "The level band is two whole numbers from 1, the lower first.";
  if (ask.kind !== "walk" && ask.kind !== "hunt") return "A playtest walks or hunts.";
  if (!Array.isArray(ask.rooms) || ask.rooms.length === 0) return "Choose an area with rooms in it.";
  if (ask.rooms.length > PLAYTEST_ROOMS_MAX) return `A playtest takes at most ${PLAYTEST_ROOMS_MAX} rooms.`;
  const missing = ask.rooms.find((r) => typeof r !== "string" || !roomExists(r));
  return missing === undefined ? null : `There is no rooms record ${String(missing)}.`;
}

/** One bot's first name (letters only, as the game asks): `Scout` and two letters, the playtest's then the bot's. */
export function botName(run: number, i: number): string {
  const letter = (n: number) => String.fromCharCode(97 + (n % 26));
  return `Scout${letter(run)}${letter(i)}`;
}

/** Levels spread over the band, lowest first (one bot: the band's low end). */
export function bandLevels(band: { min: number; max: number }, count: number): number[] {
  if (count === 1) return [band.min];
  return Array.from({ length: count }, (_, i) => band.min + Math.round((i * (band.max - band.min)) / (count - 1)));
}

/**
 * Each bot's real build (§17.1's test-character rule): a class the bots play (platform/bots/roster.ts `botClasses`; a world
 * with none of those, its creatable classes), in turn; a race drawn with `seed`; its level from the band; then realBuild's
 * trained stats, the level kit from the world's shops, its spells and purse. Returns why one cannot be built.
 */
export function botBuilds(gd: GameData, ask: Pick<BotPlaytestAsk, "count" | "band">, seed: number): SandboxCharacterSetup[] | string {
  const rng = mulberry32(seed);
  const classes = botClasses(gd);
  const pool = classes.length ? classes : [...gd.classes.values()].filter((c) => classCreatable(c)).sort((a, b) => a.id - b.id);
  const races = [...gd.races.values()].sort((a, b) => a.id - b.id);
  if (!pool.length || !races.length) return "The world has no race and class a bot can take.";
  const out: SandboxCharacterSetup[] = [];
  const levels = bandLevels(ask.band, ask.count);
  for (let i = 0; i < ask.count; i++) {
    const cls = pool[i % pool.length]!;
    const race = races[rng.roll(0, races.length - 1)]!;
    const b = realBuild(gd, { raceId: race.id, classId: cls.id, level: levels[i]! });
    if (typeof b === "string") return b;
    out.push({ raceId: b.raceId, classId: b.classId, level: b.level, stats: b.stats, worn: b.worn, items: b.items, spells: b.spells, copper: b.copper });
  }
  return out;
}

/** Records by kind from a sandbox's record snapshot (`kind\tid` → JSON; sandboxApply.ts `recordSnapshot`). */
export function recordsOfSnapshot(snapshot: ReadonlyMap<string, string>): RecordsOf {
  const byKind = new Map<string, Record<string, unknown>[]>();
  for (const [key, data] of snapshot) {
    const kind = key.slice(0, key.indexOf("\t"));
    let list = byKind.get(kind);
    if (!list) byKind.set(kind, (list = []));
    list.push(JSON.parse(data) as Record<string, unknown>);
  }
  return (kind) => byKind.get(kind) ?? [];
}

/** A bot as the exit tests see him (exitReach.ts). A trap's damage is not weighed: a bot's death is its own finding. */
export const walkerOf = (b: SandboxCharacterSetup): Walker =>
  ({ level: b.level ?? 1, classId: b.classId ?? 0, raceId: b.raceId ?? 0, str: b.stats?.str ?? 0, copper: b.copper ?? 0 });

/** The area's rooms that none of `who` can get to from the world's start room, in the ask's order; without `who`, a new character. */
export function unreachableRooms(records: RecordsOf, rooms: readonly string[], who?: readonly Walker[]): string[] {
  const walk = walkWorld(records);
  const start = anchor(records("world")[0], "startRoom");
  const reaches = who ? who.map((w) => reachFrom(walk, start, [w])) : [reachFrom(walk, start, newCharacters(records))];
  return rooms.filter((r) => !reaches.some((reach) => reach.has(r)));
}

/** `map/room` (the sandbox's) as the map's `map:room` (the runner's). */
const navRoom = (room: string): string => room.replace("/", ":");

/** The planner's refusal when no monster's level fits the band (automation nav/generate.ts `generateLoops`): the builder is told which field sets it. */
export const NO_LEVEL_FIT = /^No room.* spawns monsters for levels /;

interface Bot {
  result: BotResult;
  walker: Walker;
  entered: Set<string>;
  handle: OfflineHandle;
  /** Walk: the area's rooms left to visit, in order. */
  targets: string[];
  /** A run is going (its start answered with no refusal): its stop is read; any other stop is an echo. */
  active: boolean;
  seenDeaths: Set<string>;
  hunted: boolean;
}

export interface PlaytestDeps {
  sandbox: PlaytestSandbox;
  runner: PlaytestRunner;
  gameData: GameData;
  records: RecordsOf;
  /** The race draws' seed (the sandbox's seed: one seed, one playtest). */
  seed: number;
  /** Characters the sandbox may still take (sandboxHost.ts SANDBOX_CHARACTERS_MAX less those in it). */
  free: number;
}

/**
 * One playtest in one sandbox: started once, reported while it runs and after; it ends itself after `minutes` of the
 * sandbox's ticks (a paused sandbox's playtest waits with it), signing its bots out and closing the runner.
 */
export class BotPlaytest {
  private bots: Bot[] = [];
  private ticks = 0;
  private ticksMax = 0;
  private running = false;
  private failed: string | null = null;
  private unreachable: string[] = [];
  private world: WalkWorld | null = null;
  private ask: BotPlaytestAsk | null = null;
  private offStep: (() => void) | null = null;
  private ended: Promise<void> | null = null;

  constructor(private readonly d: PlaytestDeps, private readonly run = 0) {}

  get isRunning(): boolean {
    return this.running;
  }

  /** Adds and hands over the bots and starts their runs; resolves with why it could not start, or null. */
  async start(ask: BotPlaytestAsk): Promise<string | null> {
    const gd = this.d.gameData;
    const bad = checkPlaytest(ask, (r) => gd.rooms.has(mapKeyOf(r)));
    if (bad) return bad;
    if (ask.count > this.d.free) return `This sandbox has room for ${this.d.free} more characters; the playtest needs ${ask.count}.`;
    const builds = botBuilds(gd, ask, this.d.seed);
    if (typeof builds === "string") return builds;
    this.ask = ask;
    this.ticksMax = ask.minutes * TICKS_PER_MINUTE;
    this.unreachable = unreachableRooms(this.d.records, ask.rooms, builds.map(walkerOf));
    this.running = true;
    this.offStep = this.d.sandbox.onStep(() => this.step());
    const startRoom = anchor(this.d.records("world")[0], "startRoom");
    try {
      for (let i = 0; i < builds.length; i++) {
        const setup = builds[i]!;
        const name = botName(this.run, i);
        // walk: from the world's start room, so a gated way in shows; hunt: in the area, where the planner plans
        const room = ask.kind === "hunt" ? ask.rooms[(i * ask.rooms.length / builds.length) | 0] : (gd.rooms.has(mapKeyOf(startRoom)) ? startRoom : undefined);
        const added = this.d.sandbox.addCharacter(name, { ...setup, ...(room ? { room } : {}) });
        if (!added.ok) throw new Error(added.message);
        const handle = await this.d.runner.open(null);
        const over = this.d.sandbox.handOver(added.character, handle.socket);
        if (!over.ok) throw new Error(over.message);
        const n = added.character;
        const offset = (i * ask.rooms.length / builds.length) | 0;
        const bot: Bot = {
          result: { character: n, name, race: gd.races.get(setup.raceId!)?.name ?? "", className: gd.classes.get(setup.classId!)?.name ?? "",
            level: setup.level ?? 1, entered: [], deaths: [], stops: [] },
          walker: walkerOf(setup), entered: new Set(), handle, active: false, seenDeaths: new Set(), hunted: false,
          targets: ask.kind === "walk" ? [...ask.rooms.slice(offset), ...ask.rooms.slice(0, offset)] : [],
        };
        this.bots.push(bot);
        this.see(bot);
        handle.onStatus = (s) => this.onStatus(bot, s);
        handle.onReport = (t) => this.onReport(bot, t);
      }
    } catch (err) {
      await this.end(err instanceof Error ? err.message : String(err));
      return this.failed;
    }
    for (const bot of this.bots) void this.next(bot);
    return null;
  }

  report(): BotPlaytestReport {
    const entered = new Set(this.bots.flatMap((b) => [...b.entered]));
    const unreachable = new Set(this.unreachable);
    return {
      running: this.running,
      kind: this.ask?.kind ?? "walk",
      ticks: this.ticks,
      ticksMax: this.ticksMax,
      bots: this.bots.map((b) => ({ ...b.result, entered: [...b.entered], deaths: [...b.result.deaths], stops: [...b.result.stops] })),
      unreachable: [...unreachable],
      unentered: (this.ask?.rooms ?? []).filter((r) => !unreachable.has(r) && !entered.has(r)),
      failed: this.failed,
    };
  }

  /** Ends it now (a sandbox stop or restart, a builder's Stop, or its time); the report stays readable. */
  stop(): Promise<void> {
    return this.end(null);
  }

  private end(failed: string | null): Promise<void> {
    if (this.ended) return this.ended;
    this.running = false;
    if (failed !== null) this.failed = failed;
    this.offStep?.();
    for (const b of this.bots) b.active = false;
    this.ended = (async () => {
      for (const b of this.bots) {
        this.d.runner.stop(b.handle, "The playtest ended.");
        this.d.sandbox.dropCharacter(b.result.character);
      }
      await this.d.runner.close();
    })();
    return this.ended;
  }

  private step(): void {
    if (!this.running) return;
    this.ticks++;
    for (const b of this.bots) this.see(b);
    if (this.ticks >= this.ticksMax) void this.end(null);
  }

  private see(b: Bot): void {
    const at = this.d.sandbox.roomOf(b.result.character);
    if (!at || b.entered.has(at)) return;
    b.entered.add(at);
    // a bot that got in by a way the records do not show (a lock he picked, a phrase) settles that room and the ones his
    // exits lead on to from it: those are rooms no bot entered, not rooms with no way in (editor-bot-report-odd)
    if (!this.unreachable.length) return;
    const on = reachFrom((this.world ??= walkWorld(this.d.records)), at, [b.walker]);
    this.unreachable = this.unreachable.filter((r) => r !== at && !on.has(r));
  }

  /** A run's stop: a walk's arrival goes on to the next room; anything else is a stuck spot (a walk then tries the next room). */
  private onStatus(b: Bot, s: RunnerStatus): void {
    if (s.running || !b.active || !this.running) return;
    b.active = false;
    if (!s.note.startsWith("Done")) b.result.stops.push({ room: this.d.sandbox.roomOf(b.result.character), note: s.note || "The run stopped." });
    void this.next(b);
  }

  private onReport(b: Bot, t: RunTally): void {
    for (const d of t.deaths) {
      const key = `${d.at}\t${d.room}`;
      if (b.seenDeaths.has(key)) continue;
      b.seenDeaths.add(key);
      b.result.deaths.push({ room: d.room.replace(":", "/"), roomName: d.roomName, killedBy: d.killedBy ?? "" });
    }
  }

  /** Starts the bot's next run: a walk's next room, or (once) a hunt's planned loop. */
  private async next(b: Bot): Promise<void> {
    while (this.running) {
      let spec: RunSpec;
      const ask = this.ask!;
      if (ask.kind === "hunt") {
        if (b.hunted) return; // one loop: a hunt that stopped stays stopped (its stop is the finding)
        b.hunted = true;
        spec = { pick: { kind: "planned", band: ask.band }, settings: { ...PLAYTEST_RUN_SETTINGS }, monsters: {}, loot: [] };
      } else {
        const room = b.targets.shift();
        if (room === undefined) return;
        if (b.entered.has(room)) continue; // already stood there on the way
        const name = this.d.gameData.rooms.get(mapKeyOf(room))?.name ?? room;
        spec = { pick: { kind: "place", entry: { id: `playtest-${room}`, name, area: "", kind: "other", rooms: [navRoom(room)] } },
          settings: { ...PLAYTEST_RUN_SETTINGS }, monsters: {}, loot: [] };
      }
      const refused = await this.d.runner.start(b.handle, spec);
      if (!this.running) return;
      if (!refused) {
        b.active = true;
        return;
      }
      const note = NO_LEVEL_FIT.test(refused) ? `${refused} Bots take a monster's level from its Charm Level (99 and up: from its experience and hit points).` : refused;
      b.result.stops.push({ room: this.d.sandbox.roomOf(b.result.character), note });
      if (ask.kind === "hunt") return;
    }
  }
}

/** `map/room` as GameData's room key. */
const mapKeyOf = (room: string): string => mapKey("rooms", room) as string;
