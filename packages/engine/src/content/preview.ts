import { PlayerDatabase } from "../data/database.js";
import { WorldState, createRoom } from "../world/state.js";
import { createDefaultDispatcher } from "../commands/index.js";
import { GameServer } from "../net/server.js";
import { GameLoop } from "../loop.js";
import { spawnMonster } from "../world/spawn.js";
import { bootResetExits } from "../world/exitRelock.js";
import { putBackPlaced, restoreHiddenFixtures } from "../world/roomState.js";
import { keyRing, placeItem } from "../commands/items.js";
import { equipQuietly, recalcStats, wearPlan, wieldPlan } from "../commands/equip.js";
import { cleanupCurrency, totalCopperOnHand } from "../commands/currency.js";
import { applyTrainedLevel } from "../commands/train.js";
import { cpCostForStat, statPointsForLevel } from "../player/leveling.js";
import { createScriptHost } from "../quests/host.js";
import {
  GRANT_SLOTS, ScriptStatus, performRandomBlock, performSpecialCommand, performTextBlockAsSpecialCommand, setScriptTrace,
  type ScriptRunMode,
} from "../quests/script.js";
import { updateEncumbrance } from "../player/encumbrance.js";
import { scryptHasher } from "../platform/passwords.js";
import { PRIVACY_NOTICE_VERSION } from "../platform/privacy.js";
import { LoopbackSocket } from "../offline/loopbackSocket.js";
import { mulberry32, type Clock, type Rng } from "../util/rng.js";
import type { GameData } from "../types/templates.js";
import { STAT_SLOT_KEY } from "@lazarus/game-model";
import { currentFactTables } from "../originals/factTables.js";
import { worldName } from "../originals/worldNames.js";
import { mapKey } from "./livePatch.js";
import type { Player } from "../types/player.js";
import type { Session } from "../net/session.js";

/*
 * SYS-platform-beta/editor-preview-printed (O39 row 9; editor-experience.md §3.3 "As printed"): a room, item or monster as
 * the game prints it. The real engine (WorldState, GameServer, the command dispatcher) is stood up over one world's GameData
 * (base + a draft), with no listening socket and no ticks beyond the ones a command needs; a viewer character signs in over a
 * loopback socket, stands in the room (or holds the item, or faces the monster) and types `look`. The text is the game's own
 * output, colours included: nothing here formats game text.
 *
 * Runs in the preview worker (content/previewWorker.ts, ADR-0035 rule 3): never on the tick thread. Not the test harness
 * (src/harness is not part of a compiled engine); the boot steps mirror src/index.ts's cold start for rooms.
 *
 * Regime: no monster fill, wander or respawn: a room shows its own text, exits and the items placed in it, with nobody else
 * there. The viewer is a fresh level-1 character of the world's first race and class that the world lets it create; a dark
 * room prints what such a character sees there (no light carried).
 */

export type PreviewKind = "rooms" | "items" | "monsters";

/** `notYet`: the world lacks something the preview needs (a race and a class, a room World names); not a fault. */
export type PreviewResult = { ok: true; text: string } | { ok: false; message: string; notYet?: true };

/** The world is not far enough along to run; `message` says what to add, in the builder's words. */
export class WorldNotReady extends Error {}

/**
 * A test run of a quest script (ADR-0036 rule 5; editor-quests S4): a pretend character stands in `room` and either types
 * `words` there (the game's own command path: the room's Command Text, `ask`, `use` ...) or has one block run on it as the
 * game runs it (`whole` = an ASK answer's or an item's script, `random` = a `random` op's block, `pattern` = a room script
 * scanned against `words`). Unset character fields keep the viewer's: the world's first creatable race and class, level 1,
 * nothing carried, no coins, no grants, no spells. `monsters` are placed in the room first (an ASK needs someone to ask).
 */
export interface ScriptTryAsk {
  room: string;
  run: { how: "type"; words: string } | { how: "block"; block: number; mode: ScriptRunMode; words?: string };
  character?: {
    raceId?: number;
    classId?: number;
    level?: number;
    items?: number[];
    grants?: { id: number; value: number }[];
    copper?: number;
    spells?: number[];
    /** Stats as trained (natural values): each from the race's base to its cap, within the level's character points. */
    stats?: Partial<Record<"str" | "int" | "wil" | "agi" | "hea" | "chr", number>>;
    /** Items put on in this order by the game's own wield / wear rules (after `items`, which are carried). */
    worn?: number[];
  };
  monsters?: number[];
  seed?: number;
}

/** A test character's set-up (Try It's `ScriptTryAsk.character`; the sandbox's characters, content/sandbox.ts). */
export type CharacterSetup = NonNullable<ScriptTryAsk["character"]>;

/**
 * Sets a signed-in character up as `c` asks (editor-sandbox-play S1: one function for Try It and the sandbox): race and class
 * (stats reset to the race's), level, stats as trained, carried items (replacing what it held), worn items, coins (worth `copper`,
 * in the largest ones), quest grants, spells; then the game's own stat and encumbrance recalcs. Unset fields keep the character's.
 * With `rng` (the sandbox), a level above the character's is trained one level at a time as the game trains it
 * (`applyTrainedLevel`: the HP rolls and character points); without (Try It), the level is only set. Worn items go on through
 * the game's own plans (`wieldPlan` / `wearPlan`, then `equipQuietly`), so an item the character may not use is refused with
 * the game's own line (editor-sandbox-real-build-gear). Returns why it could not.
 */
export function applyCharacterSetup(p: Player, gd: GameData, c: CharacterSetup, rng?: Rng): string | null {
  if (c.raceId !== undefined || c.classId !== undefined) {
    const race = gd.races.get(c.raceId ?? p.raceId);
    const cls = gd.classes.get(c.classId ?? p.classId);
    if (!race) return `There is no races record ${c.raceId}.`;
    if (!cls) return `There is no classes record ${c.classId}.`;
    p.raceId = race.id;
    p.classId = cls.id;
    p.naturalStats = { ...race.baseStats };
    p.stats = { ...race.baseStats };
  }
  const race = gd.races.get(p.raceId);
  const cls = gd.classes.get(p.classId);
  if (c.level !== undefined) {
    if (rng && race && cls && c.level > p.level) for (let lv = p.level + 1; lv <= c.level; lv++) applyTrainedLevel(p, lv, race, cls, gd, rng);
    else p.level = c.level;
  }
  if (c.stats !== undefined) {
    if (!race) return `There is no races record ${p.raceId}.`;
    let pool = race.statPointPool;
    for (let lv = 2; lv <= p.level; lv++) pool += statPointsForLevel(lv);
    let spent = 0;
    const want = { ...race.baseStats };
    for (const k of STAT_KEYS) {
      const v = c.stats[k] ?? race.baseStats[k];
      if (!Number.isSafeInteger(v) || v < race.baseStats[k] || v > race.maxStats[k]) {
        return `${statName(k)} is ${race.baseStats[k]} to ${race.maxStats[k]} for this race.`;
      }
      want[k] = v;
      spent += cpCostForStat(race.baseStats[k], v);
    }
    if (spent > pool) return `These stats cost ${spent} character points; a level ${p.level} character of this race has ${pool}.`;
    p.naturalStats = { ...want };
    p.stats = { ...want };
    p.statPointsRemaining = pool - spent;
  }
  for (let i = 0; i < p.inventory.length; i++) p.inventory[i] = null as never;
  for (let i = 0; i < p.equipment.length; i++) p.equipment[i] = null;
  p.weapon = null;
  recalcStats(p, gd);
  for (const id of c.items ?? []) {
    const it = gd.items.get(id);
    if (!it) return `There is no items record ${id}.`;
    if (!placeItem(p, { templateId: it.id, charges: it.uses }, it)) return `The character cannot carry item ${id} as well.`;
  }
  for (const id of c.worn ?? []) {
    const t = gd.items.get(id);
    if (!t) return `There is no items record ${id}.`;
    const item = { templateId: t.id, charges: t.uses };
    if (!placeItem(p, item, t)) return `The character cannot carry item ${id} as well.`;
    const index = p.inventory.indexOf(item);
    if (index === -1) return `Item ${id} (${t.name}) cannot be worn.`;
    const refused = t.type === 1 ? wieldPlan(p, t, gd).refused : (() => { const e = wearPlan(p, t, gd).end; return "refused" in e ? (e.refused ?? "") : null; })();
    if (refused !== null) return `Item ${id} (${t.name}) cannot be put on: ${stripAnsi(refused) || "the game refuses it."}`;
    equipQuietly(p, gd, index, t, item);
  }
  p.runic = p.platinum = p.gold = p.silver = 0;
  p.copper = c.copper ?? 0;
  cleanupCurrency(p); // the game's own exchange: all in copper, 200000 is too heavy to walk with
  p.abilityGrants = Array.from({ length: GRANT_SLOTS }, (_, i) => ({ ...(c.grants?.[i] ?? { id: 0, value: 0 }) }));
  for (let i = 0; i < p.spellbook.length; i++) p.spellbook[i] = c.spells?.[i] ?? null;
  recalcStats(p, gd);
  updateEncumbrance(p, gd);
  if (rng && c.level !== undefined) { p.hp = p.maxHp; p.sp = p.maxSp; }
  return null;
}

const STAT_KEYS = ["str", "int", "wil", "agi", "hea", "chr"] as const;
/** The running world's word for a stat (its `names` stats group, else vanilla's statnames; SYS-platform-beta/world-stat-names). */
const statName = (k: (typeof STAT_KEYS)[number]): string => worldName(currentFactTables()?.names, "stats", STAT_KEY_SLOT[k])!;
const STAT_KEY_SLOT = Object.fromEntries(Object.entries(STAT_SLOT_KEY).map(([v, k]) => [k, Number(v)])) as Record<(typeof STAT_KEYS)[number], number>;
const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, "").trim();

export type TryLineStatus = "done" | "failed" | "no-match" | "skipped";

/**
 * One line the run looked at, in order (`quests/script.ts` ScriptTraceLine) numbered as `content/questLines.ts` numbers them:
 * `line` from 1 (the `\n`-split line that holds the actions), `stoppedAt` = the index in that line's `:`-split tokens (a pattern
 * or threshold head is token 0) of the token the line stopped on, -1 = ran to its end.
 */
export interface TryLine {
  block: number;
  mode: ScriptRunMode;
  part: number;
  line: number;
  /** done / failed (stopped at `stoppedAt`) / no-match (ran, no op in it) / skipped (its pattern or threshold lost). */
  status: TryLineStatus;
  stoppedAt: number;
  depth: number;
}

/** What the run changed on the character and the world. Item lists are template ids, one entry per copy. */
export interface TryChanges {
  itemsGained: number[];
  itemsLost: number[];
  copperBefore: number;
  copperAfter: number;
  expGained: number;
  grantsSet: { id: number; value: number }[];
  grantsCleared: number[];
  spellsLearned: number[];
  spellsLost: number[];
  roomBefore: string;
  roomAfter: string;
  roomItemsAdded: number[];
  roomItemsRemoved: number[];
  monstersAdded: number[];
  /** Exits whose door state changed (opened, unlocked, revealed): the room's key and the exit's direction word. */
  exitsChanged: { room: string; dir: string }[];
}

export type ScriptTryResult =
  | { ok: true; text: string; blocks: { block: number; mode: ScriptRunMode; depth: number; roll?: number }[]; lines: TryLine[]; changes: TryChanges }
  | { ok: false; message: string; notYet?: true };

const FIXED_CLOCK: Clock = { now: () => 0, isoNow: () => new Date(0).toISOString() };
/** A fast hash: the viewer account lives in an in-memory DB that is never saved. */
const VIEWER_SCRYPT = { N: 16, r: 1, p: 1, keyLen: 16 };
const MAX_TICKS = 20;

/** One world's preview engine: built once per GameData, reused for every preview of it. */
export class PreviewEngine {
  private readonly world = new WorldState();
  private readonly db = new PlayerDatabase(":memory:");
  private readonly server: GameServer;
  private readonly loop = new GameLoop();
  private readonly frames: string[] = [];
  private readonly sock = new LoopbackSocket((f) => this.frames.push(f));
  private readonly session: Session;
  private readonly viewer: Player;
  private readonly home: Player["room"];
  private readonly rng: ReturnType<typeof mulberry32>;

  /** `seed`: the game RNG's seed (a test run's; a printed preview keeps 1). */
  constructor(private readonly gameData: GameData, seed = 1) {
    this.rng = mulberry32(seed);
    for (const [, t] of gameData.rooms) this.world.addRoom(createRoom(t));
    bootResetExits(this.world);
    putBackPlaced(this.world, gameData);
    restoreHiddenFixtures(this.world, gameData);
    this.server = new GameServer(0, this.world, gameData, createDefaultDispatcher(), this.db, {
      listen: false,
      rng: this.rng,
      clock: FIXED_CLOCK,
      passwords: scryptHasher(VIEWER_SCRYPT, { async: false }),
      passwordMin: 1,
      inviteGate: false,
      rateLimits: { maxAuthFailures: Infinity, maxAccountFailures: Infinity, maxCreatesPerIp: Infinity, maxBugReports: Infinity, messageBurst: Infinity },
      sliceClassGate: false,
      blankLastNameAllowed: true,
    });
    this.loop.register(this.server.createActionDelaySubsystem());
    this.loop.register(this.server.createOccupantsSubsystem());
    this.session = this.server.connectLocal(this.sock);
    this.viewer = this.createViewer();
    this.home = { ...this.viewer.room };
  }

  private createViewer(): Player {
    this.frames.length = 0;
    this.sock.receive(JSON.stringify({ type: "auth", name: "Preview", password: "x7-viewer-only", mode: "create", privacyVersion: PRIVACY_NOTICE_VERSION }));
    for (const [, race] of this.gameData.races) {
      for (const [, cls] of this.gameData.classes) {
        this.frames.length = 0;
        this.sock.receive(JSON.stringify({
          type: "creationSubmit", raceId: race.id, classId: cls.id, lawful: false, givenName: "Preview", familyName: "",
          gender: 0, stats: race.baseStats, hairLength: "none", hairColor: "black", eyeColor: "black",
        }));
        if (this.session.player) return this.session.player;
      }
    }
    throw new WorldNotReady("This needs a race and a class that a new character can take. Add them, and it works here.");
  }

  /** The game's own text for one record, or why there is none. */
  render(kind: PreviewKind, id: string): PreviewResult {
    const p = this.viewer;
    this.world.enterRoom(p, this.home, true, true);
    for (let i = 0; i < p.inventory.length; i++) p.inventory[i] = null as never;
    if (kind === "rooms") {
      const t = this.gameData.rooms.get(mapKey("rooms", id) as string);
      if (!t) return { ok: false, message: `There is no rooms record ${id}.` };
      this.world.enterRoom(p, t.coords, true, true);
      return this.look("look");
    }
    if (kind === "items") {
      const t = this.gameData.items.get(Number(id));
      if (!t) return { ok: false, message: `There is no items record ${id}.` };
      if (!placeItem(p, { templateId: t.id, charges: t.uses }, t)) return { ok: false, message: "the viewer could not hold the item" };
      updateEncumbrance(p, this.gameData);
      return this.look(`look ${t.name}`);
    }
    const t = this.gameData.monsters.get(Number(id));
    if (!t) return { ok: false, message: `There is no monsters record ${id}.` };
    const m = spawnMonster(t, p.room, this.rng, false);
    this.world.addMonster(m);
    try {
      return this.look(`look ${t.name}`);
    } finally {
      this.world.removeMonster(m.instanceId);
    }
  }


  /** A test run (ScriptTryAsk). Build a fresh engine for each: the run changes the world it runs in. */
  tryScript(ask: ScriptTryAsk): ScriptTryResult {
    const gd = this.gameData;
    const p = this.viewer;
    const t = gd.rooms.get(mapKey("rooms", ask.room) as string);
    if (!t) return { ok: false, message: `There is no rooms record ${ask.room}.` };
    const set = applyCharacterSetup(p, gd, ask.character ?? {});
    if (set) return { ok: false, message: set };
    this.world.enterRoom(p, t.coords, true, true);
    for (const id of ask.monsters ?? []) {
      const m = gd.monsters.get(id);
      if (!m) return { ok: false, message: `There is no monsters record ${id}.` };
      this.world.addMonster(spawnMonster(m, p.room, this.rng, false));
    }

    const before = this.snapshot();
    const blocks: { block: number; mode: ScriptRunMode; depth: number; roll?: number }[] = [];
    const lines: TryLine[] = [];
    setScriptTrace({
      block: (e) => void blocks.push(e),
      line: (e) => void lines.push({
        // as `WorldReads.scriptLines` numbers them: lines from 1, tokens with a pattern or threshold head as token 0
        block: e.block, mode: e.mode, part: e.part, line: e.line + 1, stoppedAt: e.stoppedAt < 0 ? -1 : e.stoppedAt + (e.mode === "whole" ? 0 : 1), depth: e.depth,
        status: !e.matched ? "skipped" : e.status === ScriptStatus.Done ? "done" : e.status === ScriptStatus.Failed ? "failed" : "no-match",
      }),
    });
    let text: string;
    try {
      if (ask.run.how === "type") {
        const r = this.look(ask.run.words);
        text = r.ok ? r.text : "";
      } else {
        const run = ask.run;
        if (!gd.textBlocks.has(run.block)) return { ok: false, message: `There is no textblocks record ${run.block}.` };
        this.frames.length = 0;
        const host = createScriptHost(this.server.commandContext(this.session, ""));
        if (run.mode === "whole") performTextBlockAsSpecialCommand(host, run.block);
        else if (run.mode === "random") performRandomBlock(host, run.block);
        else performSpecialCommand(host, run.block, run.words ?? "");
        text = this.narrative();
      }
    } finally {
      setScriptTrace(null);
    }
    return { ok: true, text, blocks, lines, changes: this.changes(before) };
  }

  private narrative(): string {
    return this.frames.flatMap((f) => {
      const m = JSON.parse(f) as { type: string; text?: string };
      return m.type === "narrative" && m.text ? [m.text] : [];
    }).join("");
  }

  private snapshot(): Snapshot {
    const p = this.viewer;
    const room = this.world.getRoom(p.room);
    return {
      items: [...p.inventory, ...keyRing(p)].flatMap((i) => (i ? [i.templateId] : [])),
      copper: totalCopperOnHand(p),
      exp: p.xp,
      grants: new Map((p.abilityGrants ?? []).filter((g) => g.id !== 0).map((g) => [g.id, g.value])),
      spells: p.spellbook.flatMap((s) => (s == null ? [] : [s])),
      room: roomKeyOf(p.room),
      roomItems: [...(room?.groundItems ?? []), ...(room?.hiddenItems ?? [])].map((i) => i.templateId),
      monsters: this.world.monstersInRoom(p.room).map((m) => m.templateId),
      doors: this.doorStates(),
    };
  }

  private doorStates(): Map<string, string> {
    const out = new Map<string, string>();
    for (const r of this.world.allRooms()) {
      for (const [dir, d] of r.doorStates) out.set(`${roomKeyOf(r.coords)} ${dir}`, JSON.stringify(d));
    }
    return out;
  }

  private changes(b: Snapshot): TryChanges {
    const a = this.snapshot();
    const exitsChanged: { room: string; dir: string }[] = [];
    for (const [k, v] of a.doors) {
      if (b.doors.get(k) !== v) {
        const [room, dir] = k.split(" ");
        exitsChanged.push({ room: room!, dir: dir! });
      }
    }
    const room = a.room === b.room;
    return {
      itemsGained: minus(a.items, b.items),
      itemsLost: minus(b.items, a.items),
      copperBefore: b.copper,
      copperAfter: a.copper,
      expGained: a.exp - b.exp,
      grantsSet: [...a.grants].filter(([id, v]) => b.grants.get(id) !== v).map(([id, value]) => ({ id, value })),
      grantsCleared: [...b.grants.keys()].filter((id) => !a.grants.has(id)),
      spellsLearned: minus(a.spells, b.spells),
      spellsLost: minus(b.spells, a.spells),
      roomBefore: b.room,
      roomAfter: a.room,
      roomItemsAdded: room ? minus(a.roomItems, b.roomItems) : [],
      roomItemsRemoved: room ? minus(b.roomItems, a.roomItems) : [],
      monstersAdded: room ? minus(a.monsters, b.monsters) : [],
      exitsChanged,
    };
  }

  private look(command: string): PreviewResult {
    this.frames.length = 0;
    this.sock.receive(JSON.stringify({ type: "command", text: command }));
    let prompted = this.frames.some(isPrompt);
    for (let i = 0; !prompted && i < MAX_TICKS; i++) {
      this.loop.step();
      prompted = this.frames.some(isPrompt);
    }
    return { ok: true, text: this.narrative() };
  }

  /** What the preview world holds (monsters anywhere, items on any floor or hidden, the viewer's items): a preview leaves it as it was. */
  census(): { monsters: number; floorItems: number; viewerItems: number } {
    const p = this.viewer;
    return {
      monsters: this.world.allMonsters().length,
      floorItems: this.world.allRooms().reduce((n, r) => n + (r.groundItems?.length ?? 0) + (r.hiddenItems?.length ?? 0), 0),
      viewerItems: [...p.inventory, ...keyRing(p)].filter(Boolean).length,
    };
  }

  close(): void {
    this.loop.stop();
    try { this.server.stop(); } catch { /* not listening */ }
    try { this.db.close(); } catch { /* ignore */ }
  }
}

const isPrompt = (f: string): boolean => f.includes('"type":"prompt"');

interface Snapshot {
  items: number[];
  copper: number;
  exp: number;
  grants: Map<number, number>;
  spells: number[];
  room: string;
  roomItems: number[];
  monsters: number[];
  doors: Map<string, string>;
}

const roomKeyOf = (c: { map: number; x: number }): string => `${c.map}/${c.x}`;

/** `a` without one copy of each entry of `b` (multiset difference). */
function minus(a: readonly number[], b: readonly number[]): number[] {
  const left = new Map<number, number>();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  return a.filter((x) => {
    const n = left.get(x) ?? 0;
    if (n === 0) return true;
    left.set(x, n - 1);
    return false;
  });
}
