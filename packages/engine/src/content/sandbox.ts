import { PlayerDatabase } from "../data/database.js";
import { WorldState } from "../world/state.js";
import { restoreWorldFromStore } from "../world/bootRestore.js";
import { createItemCountsSubsystem, admitItem, releaseItem } from "../world/itemLimits.js";
import { putBackRoomPlaced, restoreRoomHiddenFixtures } from "../world/roomState.js";
import { VANILLA_OPERATOR_OPTIONS } from "../world/operatorOptions.js";
import { createDefaultDispatcher } from "../commands/index.js";
import { placeItem } from "../commands/items.js";
import { cleanupCurrency } from "../commands/currency.js";
import { recalcStats } from "../commands/equip.js";
import { updateEncumbrance } from "../player/encumbrance.js";
import { GameServer } from "../net/server.js";
import { GameLoop } from "../loop.js";
import { registerGameSubsystems, setUpGameWorld, type GameStackDeps } from "../gameStack.js";
import { deathHpInForce, sysopOptions } from "../data/sysopOptions.js";
import { scryptHasher } from "../platform/passwords.js";
import { PRIVACY_NOTICE_VERSION } from "../platform/privacy.js";
import { LoopbackSocket } from "../offline/loopbackSocket.js";
import { defaultClock, mulberry32, type Clock, type Rng } from "../util/rng.js";
import { mapKey, type LivePatch } from "./livePatch.js";
import { applyLivePatch, type LiveApplyHost } from "./liveApply.js";
import { holdersOfUnreplacedDeletes } from "./livePublish.js";
import { applyCharacterSetup, type CharacterSetup } from "./preview.js";
import type { GameData } from "../types/templates.js";
import type { Session } from "../net/session.js";
import type { RoomCoords } from "../types/common.js";

/*
 * The editor's sandbox engine (editor-experience.md §17; row editor-sandbox-play S1): one world (base + a draft) run by the real
 * engine with real ticks, monsters and rules, for builders to play. It is the live boot's game stack (gameStack.ts), on a
 * player database held in memory and never saved, with a seeded game RNG.
 *
 * What it registers (threat T5, §17.4): the game's own subsystems (`registerGameSubsystems`), then of the server's own only
 * saving and the limited-item counts (both write to the in-memory database) and the room occupants pass (the client's
 * "who is here" list, after the tick settles, as live). Nothing else: no admin queue, account erasure, bot roster, timed or
 * daily restart, offline play, live events, time zone or nightly cleanup, so nothing reaches mail, Discord, telemetry or the
 * live world. Tools are calls on this class, never game commands (T7: the dispatcher is the game's own, unchanged).
 *
 * Runs in a sandbox worker (sandboxWorker.ts), one per sandbox, never on the tick thread; module state (sysop options, game
 * text) is the worker's own. In tests it runs in-thread.
 */

/** A character in a sandbox: its set-up (Try It's fields) plus the room to start in (`map/room`; unset = the world's start). */
export interface SandboxCharacterSetup extends CharacterSetup {
  room?: string;
}

/** A sandbox tool (§17.1 item 4). `character` = the sandbox's own character number (`addCharacter`'s). */
export type SandboxToolAsk =
  | { tool: "goto"; character: number; room: string }
  | { tool: "level"; character: number; level: number }
  | { tool: "give"; character: number; item: number }
  | { tool: "coins"; character: number; copper: number }
  | { tool: "pause" }
  | { tool: "resume" }
  | { tool: "step"; ticks?: number }
  | { tool: "reseed"; seed: number }
  | { tool: "resetRooms"; rooms: string[] };

export type SandboxToolResult = { ok: true } | { ok: false; message: string };

/** What a live apply laid over the sandbox (SYS-platform-beta/editor-sandbox-live-apply): records by kind, and the changes only a Restart builds in. */
export interface SandboxApplied {
  applied: Record<string, number>;
  restart: { kind: string; id: string }[];
}

export interface SandboxEngineOptions {
  /** The game RNG's seed. */
  seed: number;
  /** The game's wall clock (default: the host's). */
  clock?: Clock;
  /** The tick loop's own monotonic clock (tests drive `step()` instead). */
  loopNow?: () => number;
  /** Every frame the engine sends a character: (character number, frame JSON). */
  onFrame?: (character: number, frame: string) => void;
}

// cap: internal  a sandbox character's account lives in an in-memory DB that is never saved: a fast hash is enough
const SANDBOX_SCRYPT = { N: 16, r: 1, p: 1, keyLen: 16 };
// cap: engineering  `step` with more ticks than this is refused: one message cannot hold the worker for minutes
export const SANDBOX_STEP_MAX = 600;
// cap: input  room names in one reset ask
export const SANDBOX_RESET_ROOMS_MAX = 2000;

interface Held {
  session: Session;
  sock: LoopbackSocket;
  /** The account name it signed in with, and the game's latest session token for it (from its last `session` frame). */
  name: string;
  token: string | null;
}

/** One running sandbox world. */
export class SandboxEngine {
  readonly world = new WorldState();
  /** In memory, never written to a file (threat T4). */
  readonly db = new PlayerDatabase(":memory:");
  readonly server: GameServer;
  readonly loop: GameLoop;
  private readonly characters = new Map<number, Held>();
  /** Each character's latest game session token (single use: every resume hands out the next). */
  private readonly tokens = new Map<number, string>();
  private nextCharacter = 1;
  private inner: Rng;
  private readonly rng: Rng;
  private paused = true;
  private closed = false;
  private readonly live: LiveApplyHost;
  /** Called after every tick (the bot playtest's room log, content/sandboxBots.ts). */
  private readonly stepHooks = new Set<() => void>();
  /** Characters the runner plays (`handOver`): no play page or `input` reaches them. */
  private readonly runnerHeld = new Set<number>();

  constructor(private readonly gameData: GameData, private readonly o: SandboxEngineOptions) {
    this.inner = mulberry32(o.seed);
    // reseedable without rebuilding: every subsystem holds this wrapper (the `reseed` tool swaps what it draws from)
    this.rng = { roll: (min, max) => this.inner.roll(min, max) };
    const clock = o.clock ?? defaultClock;
    this.world.operatorOptions = { ...VANILLA_OPERATOR_OPTIONS };
    this.world.attachMonsterStateStore(this.db);
    const { restockQueue } = restoreWorldFromStore(this.world, gameData, this.db, () => {}, this.rng);
    this.server = new GameServer(0, this.world, gameData, createDefaultDispatcher(), this.db, {
      listen: false,
      rng: this.rng,
      clock,
      passwords: scryptHasher(SANDBOX_SCRYPT, { async: false }),
      passwordMin: 1,
      inviteGate: false,
      // the game's own message limits stay on (T9); sign-in limits off: every character signs in from the same loopback
      rateLimits: { maxAuthFailures: Infinity, maxAccountFailures: Infinity, maxCreatesPerIp: Infinity, maxBugReports: Infinity },
      blankLastNameAllowed: true,
    });
    this.loop = new GameLoop(1000, o.loopNow);
    const stack: GameStackDeps = {
      world: this.world, gameData, server: this.server, rng: this.rng, clock,
      deathThreshold: deathHpInForce(), inactiveSeconds: sysopOptions.INACTIVE as number, restockQueue,
    };
    registerGameSubsystems(this.loop, stack, setUpGameWorld(stack));
    this.live = {
      world: this.world, gameData, rng: this.rng, clock, restockQueue, playerDb: this.db,
      movePlayer: (p, to) => this.server.moveForContentChange(p, to),
    };
    this.loop.register(this.server.createSaveSubsystem());
    this.loop.register(createItemCountsSubsystem(this.world, gameData, this.db));
    this.loop.register(this.server.createOccupantsSubsystem()); // last, as in index.ts
    this.loop.afterStep = () => {
      this.db.commitSaves();
      for (const f of this.stepHooks) f();
    };
  }

  /** The world this sandbox plays (base + draft, as built). */
  gameDataOf(): GameData {
    return this.gameData;
  }

  /** Real 1 s ticks (the worker); tests call `step` instead. */
  start(): void {
    if (this.closed) return;
    this.paused = false;
    this.loop.start();
  }

  get isPaused(): boolean {
    return this.paused;
  }

  tick(): number {
    return this.loop.currentTick();
  }

  characterCount(): number {
    return this.characters.size;
  }

  /** Where each character stands (`map/room`), by character number (for a restart). */
  rooms(): Map<number, string> {
    const out = new Map<number, string>();
    for (const [n, h] of this.characters) if (h.session.player) out.set(n, roomKey(h.session.player.room));
    return out;
  }

  /**
   * Signs a new character in over a loopback socket, creates it (the first race and class the world lets it take, then
   * `setup`), and stands it in its room. `name`: its first name (letters). Returns its number, or why it could not.
   */
  addCharacter(name: string, setup: SandboxCharacterSetup, number?: number): { ok: true; character: number } | { ok: false; message: string } {
    if (this.closed) return { ok: false, message: "The sandbox has stopped." };
    if ([...this.characters.values()].some((h) => h.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, message: `A character named ${name} is already playing in this sandbox.` };
    }
    this.forget(name); // one that left by itself (quit, a link that ended) still has the name
    const n = number ?? this.nextCharacter;
    this.nextCharacter = Math.max(this.nextCharacter, n + 1);
    const sock = new LoopbackSocket(this.sinkFor(n));
    const session = this.server.connectLocal(sock);
    this.tokens.delete(n);
    sock.receive(JSON.stringify({ type: "auth", name, password: "x7-sandbox-only", mode: "create", privacyVersion: PRIVACY_NOTICE_VERSION }));
    const gd = this.gameData;
    const races = setup.raceId !== undefined ? [setup.raceId] : [...gd.races.keys()];
    const classes = setup.classId !== undefined ? [setup.classId] : [...gd.classes.keys()];
    outer: for (const r of races) {
      const race = gd.races.get(r);
      if (!race) break;
      for (const c of classes) {
        sock.receive(JSON.stringify({
          type: "creationSubmit", raceId: r, classId: c, lawful: false, givenName: name, familyName: "",
          gender: 0, stats: race.baseStats, hairLength: "none", hairColor: "black", eyeColor: "black",
        }));
        if (session.player) break outer;
      }
    }
    const p = session.player;
    if (!p) {
      sock.close();
      this.forget(name);
      return { ok: false, message: "The world has no race and class this character can take." };
    }
    const bad = applyCharacterSetup(p, gd, setup, this.rng);
    const at = setup.room === undefined ? null : this.roomAt(setup.room);
    if (bad || (setup.room !== undefined && !at)) {
      sock.close();
      this.forget(name);
      return { ok: false, message: bad ?? `There is no rooms record ${setup.room}.` };
    }
    if (at) this.world.enterRoom(p, at, true, true);
    this.characters.set(n, { session, sock, name, token: null });
    sock.onClose(() => {
      if (this.characters.get(n)?.sock === sock) this.characters.delete(n);
    });
    return { ok: true, character: n };
  }

  /** Game frames for character `n` go out, and its `session` frames' tokens are kept for `attach`. */
  private sinkFor(n: number): (frame: string) => void {
    return (f) => {
      if (f.startsWith('{"type":"session"')) {
        const t = (JSON.parse(f) as { token?: unknown }).token;
        if (typeof t === "string") this.tokens.set(n, t);
      }
      this.o.onFrame?.(n, f);
    };
  }

  /**
   * A play page takes character `n` (S2, editor-experience.md §17.3): the game's own reconnect, unchanged. The character's
   * link drops (the game holds it, as for a reloaded page) and a fresh link resumes on the game's session token, so the page
   * gets exactly what a resumed client gets (the session, the room, the prompt). Frames keep going to `onFrame` for `n`.
   */
  attach(n: number): { ok: true } | { ok: false; message: string } {
    if (this.runnerHeld.has(n)) return { ok: false, message: `Character ${n} is a playtest bot.` };
    return this.resumeOn(n, new LoopbackSocket(this.sinkFor(n)));
  }

  /**
   * The bot playtest's hand-over (SYS-platform-beta/editor-bot-playtest): character `n` resumes on `sock`, the sandbox's own
   * offline runner's link (T5: never the live server's), exactly as `attach` resumes a play page; its frames then go to the
   * runner, not `onFrame`. After it the character cannot be attached by token (the runner's link takes the game's next token).
   */
  handOver(n: number, sock: LoopbackSocket): { ok: true } | { ok: false; message: string } {
    const r = this.resumeOn(n, sock);
    if (r.ok) {
      this.tokens.delete(n);
      this.runnerHeld.add(n);
    }
    return r;
  }

  /** Every tick, after the game's own work (the loop's `afterStep`); returns its removal. */
  onStep(f: () => void): () => void {
    this.stepHooks.add(f);
    return () => this.stepHooks.delete(f);
  }

  /** Where character `n` stands (`map/room`), or null when it is not in the world. */
  roomOf(n: number): string | null {
    const p = this.characters.get(n)?.session.player;
    return p ? roomKey(p.room) : null;
  }

  private resumeOn(n: number, sock: LoopbackSocket): { ok: true } | { ok: false; message: string } {
    const h = this.characters.get(n);
    const token = this.tokens.get(n);
    if (this.closed || !h?.session.player || !token) return { ok: false, message: `There is no character ${n} in this sandbox.` };
    const session = this.server.connectLocal(sock);
    this.characters.set(n, { ...h, session, sock, token: null });
    h.sock.close();
    sock.onClose(() => {
      if (this.characters.get(n)?.sock === sock) this.characters.delete(n);
    });
    sock.receive(JSON.stringify({ type: "resume", name: h.name, token }));
    if (session.player) return { ok: true };
    sock.close();
    return { ok: false, message: `Character ${n} could not be resumed.` };
  }

  /** A frame the character's client sent (the game protocol, unchanged). */
  input(character: number, frame: string): boolean {
    const h = this.characters.get(character);
    if (!h || !h.sock.isOpen || this.runnerHeld.has(character)) return false;
    h.sock.receive(frame);
    return true;
  }

  /** A sandbox tool (never a game command, T7). */
  tool(ask: SandboxToolAsk): SandboxToolResult {
    if (this.closed) return { ok: false, message: "The sandbox has stopped." };
    switch (ask.tool) {
      case "pause":
        this.paused = true;
        this.loop.stop();
        return { ok: true };
      case "resume":
        this.start();
        return { ok: true };
      case "step": {
        const n = ask.ticks ?? 1;
        if (!Number.isInteger(n) || n < 1 || n > SANDBOX_STEP_MAX) return { ok: false, message: `Step takes 1 to ${SANDBOX_STEP_MAX} ticks.` };
        for (let i = 0; i < n; i++) this.loop.step();
        return { ok: true };
      }
      case "reseed":
        if (!Number.isInteger(ask.seed)) return { ok: false, message: "A seed is a whole number." };
        this.inner = mulberry32(ask.seed);
        return { ok: true };
      case "resetRooms":
        return this.resetRooms(ask.rooms);
      default:
        return this.characterTool(ask);
    }
  }

  private characterTool(ask: Extract<SandboxToolAsk, { character: number }>): SandboxToolResult {
    const p = this.characters.get(ask.character)?.session.player;
    if (!p) return { ok: false, message: `There is no character ${ask.character} in this sandbox.` };
    const gd = this.gameData;
    if (ask.tool === "goto") {
      const at = this.roomAt(ask.room);
      if (!at) return { ok: false, message: `There is no rooms record ${ask.room}.` };
      this.world.enterRoom(p, at, true, true);
      return { ok: true };
    }
    if (ask.tool === "level") {
      if (!Number.isInteger(ask.level) || ask.level < 1) return { ok: false, message: "A level is a whole number from 1." };
      p.level = ask.level;
    } else if (ask.tool === "give") {
      const it = gd.items.get(ask.item);
      if (!it) return { ok: false, message: `There is no items record ${ask.item}.` };
      if (!placeItem(p, { templateId: it.id, charges: it.uses }, it)) return { ok: false, message: `The character cannot carry item ${ask.item} as well.` };
    } else {
      if (!Number.isInteger(ask.copper) || ask.copper < 0) return { ok: false, message: "Coins are a whole number of copper from 0." };
      p.runic = p.platinum = p.gold = p.silver = 0;
      p.copper = ask.copper;
      cleanupCurrency(p);
    }
    recalcStats(p, gd);
    updateEncumbrance(p, gd);
    return { ok: true };
  }

  /** Each room as at boot: its monsters and floor items gone, its placed items and hidden fixtures put back. */
  private resetRooms(keys: string[]): SandboxToolResult {
    if (keys.length > SANDBOX_RESET_ROOMS_MAX) return { ok: false, message: `Reset takes at most ${SANDBOX_RESET_ROOMS_MAX} rooms at once.` };
    const rooms = [];
    for (const k of keys) {
      const at = this.roomAt(k);
      const room = at && this.world.getRoom(at);
      if (!room) return { ok: false, message: `There is no rooms record ${k}.` };
      rooms.push(room);
    }
    const gd = this.gameData;
    for (const room of rooms) {
      for (const m of this.world.monstersInRoom(room.coords)) this.world.removeMonster(m.instanceId, true);
      for (const it of room.groundItems) releaseItem(this.world, gd, it.templateId);
      room.groundItems.length = 0;
      putBackRoomPlaced(room, gd, (id) => admitItem(this.world, gd, id), (id) => releaseItem(this.world, gd, id));
      restoreRoomHiddenFixtures(room, gd);
    }
    return { ok: true };
  }

  private roomAt(key: string): RoomCoords | null {
    const t = this.gameData.rooms.get(mapKey("rooms", key) as string);
    return t ? t.coords : null;
  }

  /**
   * Lays a draft edit over the running world through core's live apply (ADR-0034; SYS-platform-beta/editor-sandbox-live-apply),
   * as a publish reaches the live world: characters keep their place, items and state. Runs between two steps (the worker's
   * message handler, or a paused loop). A delete with no replacement that something here still holds is refused, as the live
   * publish refuses it (rule 4), and nothing changes.
   */
  applyLive(patch: LivePatch): ({ ok: true } & SandboxApplied) | { ok: false; message: string } {
    if (this.closed) return { ok: false, message: "The sandbox has stopped." };
    const held = holdersOfUnreplacedDeletes(this.live, patch);
    if (held.length) {
      const names = held.map((h) => `${h.kind} ${h.id}`).join(", ");
      return { ok: false, message: `This sandbox still uses ${names}, which the draft deletes with no replacement. Give the delete a replacement, or use Restart.` };
    }
    const report = applyLivePatch(this.live, patch);
    return { ok: true, applied: report.applied, restart: report.restart };
  }

  /** Signs a character out at once (no quit delay: nothing is saved anywhere that lasts). */
  dropCharacter(character: number): void {
    const h = this.characters.get(character);
    h?.sock.close();
    this.characters.delete(character);
    this.runnerHeld.delete(character);
    if (h) this.forget(h.name);
  }

  /**
   * Takes a character that has left out of the world and its name off the sandbox's books, by the game's own account delete, so
   * the same name can be made again (a test character edited, corrected, or played after another one).
   */
  private forget(name: string): void {
    if (!this.db.findAccount(name)) return;
    void this.server.admin.runAdminRow(this.db, { id: 0, verb: "delete-account", arg: name, created_at: "" });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.loop.stop();
    this.stepHooks.clear();
    for (const [, h] of this.characters) h.sock.close();
    this.characters.clear();
    this.db.close();
  }
}

function roomKey(c: RoomCoords): string {
  return `${c.map}/${c.x}`;
}
