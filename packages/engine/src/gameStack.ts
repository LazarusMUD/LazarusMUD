import type { GameLoop, Subsystem } from "./loop.js";
import type { GameServer } from "./net/server.js";
import type { WorldState } from "./world/state.js";
import type { GameData } from "./types/templates.js";
import type { Player } from "./types/player.js";
import type { RestockEntry } from "./world/shopRestock.js";
import { playableRng, type Clock, type Rng } from "./util/rng.js";
import { createSlowCycleLettersSubsystem } from "./world/slowCycleLetters.js";
import { createCombatSubsystem } from "./combat/autocombat.js";
import { createShuffleMappingsSubsystem, shuffleMappings } from "./combat/onlineOrder.js";
import { armExitRelock } from "./world/exitRelock.js";
import { createRespawnSubsystem, type RespawnAnnouncer } from "./world/respawn.js";
import { MonsterGenerator } from "./world/generate.js";
import { bootFillRooms } from "./world/bootFill.js";
import { createSpawnAnnouncer } from "./world/spawnAnnouncer.js";
import { createPursuitSubsystem } from "./world/pursuit.js";
import { createWanderSubsystem } from "./world/wander.js";
import { reapShareHook } from "./combat/killCredit.js";
import { createMonsterSlowUpdateSubsystem } from "./world/monsterSlowUpdate.js";
import { createShopRestockSubsystem } from "./world/shopRestock.js";
import { runPlayerSpellRounds } from "./world/timedEffects.js";

/*
 * The game stack (editor-experience.md §17.2; row editor-sandbox-play S1): what the game itself does each tick, shared by the
 * live boot (index.ts) and the editor's sandbox (content/sandbox.ts), so the two never drift. Taken out of index.ts unchanged:
 * the same calls in the same order (pinned by gameStack.test.ts). The server's own subsystems (saves, the admin queue, the
 * nightly restart ...) stay with whoever boots: index.ts registers them around `registerGameSubsystems`.
 *
 * `rng` / `clock`: the live boot passes `defaultRng` / `defaultClock` (what each call used before as its default); the sandbox
 * passes its own seeded RNG and clock.
 */

export interface GameStackDeps {
  world: WorldState;
  gameData: GameData;
  server: GameServer;
  rng: Rng;
  clock: Clock;
  /** DEATHHP in force at boot (`deathHpInForce()` live). */
  deathThreshold: number;
  /** INACTIVE (seconds) in force at boot. */
  inactiveSeconds: number;
  /** The shop restock queue `restoreWorldFromStore` returned. */
  restockQueue: RestockEntry[];
}

/** What `setUpGameWorld` made that the subsystems need. */
export interface GameWorldParts {
  respawn: Subsystem & { cadence: number };
}

/**
 * The world's monster side at boot: the spawn announcer, the shared `_GENERATE_MONSTER` (F-172), the online order shuffle and
 * the boot fill (INIT_ROOMS's monster half). Call after the rooms and saved state are restored, before `registerGameSubsystems`.
 */
export function setUpGameWorld(d: GameStackDeps): GameWorldParts {
  const { world, gameData, server, rng, clock } = d;
  const spawnAnnouncer: RespawnAnnouncer = createSpawnAnnouncer(
    gameData,
    (coords, text) => {
      server.sendToRoom(coords, text);
    },
    (coords) => server.promptRoom(coords), // F-262: the bare yellow of an empty arrival line is invisible; its prompt is not
  );
  // F-172: one `_GENERATE_MONSTER` shared by background regen, the lair fill on entry and kills.
  world.generator = new MonsterGenerator(world, gameData, spawnAnnouncer, clock);
  world.generator.areaCastSink = (cast) => server.cmds.deliverLifecycleCast(cast); // a creation / death spell's area cast: text, knock-downs, deaths
  const respawn = createRespawnSubsystem(world, gameData, spawnAnnouncer, rng, clock, world.generator);

  // F-070: idle aggro is the ENERGY-tick monster pass inside the combat subsystem (has no other
  // caller), which also re-selects targets among the players present; it scans in the shuffled online order.
  shuffleMappings(world, rng);
  // INIT_ROOMS's monster half (permNpcs, Lair and Shop fills), after shuffle_mappings; driven end state
  // in world/bootFill.drivenTrace.test.ts.
  bootFillRooms(world, world.generator, rng);
  return { respawn };
}

/** The game's timed cycles and passes, in the live boot's order (SYS-spells/medium-same-second-order). */
export function registerGameSubsystems(loop: GameLoop, d: GameStackDeps, parts: GameWorldParts): void {
  const { world, gameData, server, rng, clock, deathThreshold } = d;
  const respawnSub = parts.respawn;
  // SYS-spells/medium-same-second-order: the DLL's background cycles run off its module timer queue (loop.ts KickQueue), armed at
  // boot in this order. Of the cycles due in one second the most recently armed runs first: medium, then
  // create / energy (alternating), then slow; the fast pass (`background_fast`: characters, then monsters) follows the kicks.
  // `background_other` is not armed: no engine subsystem is part of it (no-finding: its saves are the engine's own save subsystem).
  loop.registerCycle("create", respawnSub.cadence);
  loop.registerCycle("slow", 30);
  loop.registerCycle("medium", 3);
  loop.registerCycle("energy", 5);
  loop.registerCycle("inactivity", d.inactiveSeconds);
  // SYS-action-delay/kick-order-residuals: the exit relock (`_BACKGROUND_UPDATE_EXITS`) is a kick on the same queue, one node per
  // `_ADD_EXIT_TO_LIST`, armed after the cycles (the boot pass's timed exits are newer nodes than the boot cycles).
  armExitRelock(loop, world, (coords, text) => { server.sendToRoom(coords, text); }, gameData.messages);
  const inCycle = <T extends Subsystem>(cycle: string, sub: T): T => Object.assign(sub, { cycle });
  // _BACKGROUND_SLOW: shuffle_mappings, slow characters, slow monsters, the restock count, the letters + event roll
  loop.register(inCycle("slow", createShuffleMappingsSubsystem(world, rng)));
  loop.register(inCycle("slow", server.createRegenSubsystem(deathThreshold))); // SLOW 30s: bleed/aid ladder OR HP regen, then SP regen
  loop.register(inCycle("slow", createMonsterSlowUpdateSubsystem(world))); // SLOW 30s: monster HP regen + poison (#2/#7)
  loop.register(inCycle("slow", createShopRestockSubsystem(gameData.shops, d.restockQueue, world.shopStock, rng, clock))); // #8: every 21st slow cycle (F-086: persisted)
  // background_slow tail: 30 direction-letter draws, then perform_random_event (SYS-monster-ai/random-event-text)
  loop.register(inCycle("slow", createSlowCycleLettersSubsystem(rng, {
    world, gameData, tellRoom: (coords, text) => server.sendToRoom(coords, text),
  })));
  // _BACKGROUND_MEDIUM: medium_update_characters, then medium_update_monsters.
  // F-097 + SYS-spells/medium-pass-player-interleave: the spell rounds (durations, per-round effects, wear-off lines) close each
  // player's MEDIUM pass, one player's whole `medium_update_character` before the next.
  const spellDeps = {
    world, gameData, getSession: (id: number) => server.getSession(id), recast: (p: Player, id: number) => server.cmds.recastOnPlayer(p.id, id),
    routineHost: (p: Player) => server.cmds.routineSpellHost(p),
  };
  loop.register(inCycle("medium", server.createMediumTickSubsystem((p) => runPlayerSpellRounds(spellDeps, p))));
  loop.register(
    inCycle("medium", createWanderSubsystem(
      world, gameData,
      (coords, text) => { server.sendToRoom(coords, text); }, rng, clock, () => server.cmds.clearPrf(),
      // the reap shares the monster's experience with every player fighting it (killer -1), then ends their fights
      reapShareHook(world, gameData, (event) => server.handleCombatEvent(event)),
    )),
  );
  // _BACKGROUND_ENERGY: the energy of players and monsters, then the round.
  loop.register(inCycle("energy", server.createEnergyRegenSubsystem()));
  loop.register(
    // F-088: the respawn cooldown no longer needs a death callback — the kill stamp the
    // combat subsystem writes to the template (`markTemplateKilled`) IS the timer's input,
    // exactly as `DateKilled` is in the DLL.
    // P5.1: the live server runs combat on a PLAYABLE rng — the inert alignment
    // draws (descriptor/morale/phantom) are dropped here; only the byte-exact
    // replay suite (via the harness) keeps them. Behaviour-neutral: those draws
    // have no observable effect.
    // Cadence 1 inside the energy cycle: an engage's off-cadence first round runs after the kicks (SYS-melee-combat/round-cadence).
    inCycle("energy", createCombatSubsystem(world, gameData, (event) => {
      server.handleCombatEvent(event);
    }, playableRng(rng), deathThreshold, clock, (p, id) => server.cmds.recastOnPlayer(p.id, id),
      (p, m, s) => server.cmds.castMonsterAutocombat(p.id, m, s), (p, s) => server.cmds.castNoTargetAutocombat(p.id, s),
      (p, t, s) => server.cmds.castUserTargetAutocombat(p.id, t, s), (p, b, t) => server.cmds.runMonsterTextBlock(p.id, b, t), (b) => server.cmds.monsterTextBlockLive(b),
        () => server.cmds.clearPrf(), (p, m, sp) => server.cmds.autoUseCastAtMonster(p.id, m, sp), (p, t) => server.cmds.meleeUserTargetAutocombat(p.id, t))),
  );
  loop.register(inCycle("create", respawnSub)); // _BACKGROUND_MONSTER_CREATE
  loop.register(inCycle("inactivity", server.createInactivitySubsystem(d.inactiveSeconds))); // _BACKGROUND_INACTIVITY, INACTIVE (default 900 s)
  // `background_fast` after `perform_kicks`: fast_update_characters (each player's follower poll, rest regen
  // meditation, delay / move / typed-ahead in channel order), then fast_update_monsters (pursuit)
  loop.register(server.createActionDelaySubsystem());
  loop.register(
    createPursuitSubsystem(
      world, gameData,
      (coords, text) => { server.sendToRoom(coords, text); }, rng,
    ),
  );
}
