import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import type { WorldState } from "../world/state.js";
import { genrnd, defaultRng, type Rng } from "./resolve.js";

// F-125 — `give_monsters_a_free_attack` (`_GIVE_MONSTERS_A_FREE_ATTACK`, runtime), called once
// from `move_user` on every move the room sees (not a quiet sneak), before the move commits. The caller
// (commands/move.ts) calls this the room the player is leaving:
//   - one genrdn(0,100) follow roll for the whole room, drawn first, before any test (monsters or not);
//   - the room's monster slots in order, while the mover's attacker count (+0x6DE, `idleAggroCount`) is below 1. A monster
//     is skipped when its follow chance (+0x108, the instance's `follow`) is below the roll;
//   - the evil alignments (1, 2, 5, 6), unless the monster is an Angel (montype 37), strike anyone they do not follow as a
//     friend (+0x1A = the mover and +0x114 set). A Lawful Evil (6) one spares a mover with 80 or more evil points;
//   - Good, Lawful Good, Neutral and every Angel strike only the mover they follow, and not as a friend;
//   - a striker bumps the counter and runs one `attack_monster_user` round (world.monsterAttack, the combat subsystem's own:
//     its energy, protected-room, downed-victim, fear, confusion and SMASH-down gates included). One striker at most.
// Returns true when the mover lost a life: the caller abandons the move (`goto finish`). A mover who is still alive but
// held or knocked down stays where he is (the caller's next test).
//
// History: until 2026-10-27 this was modelled from the decompile as "any swing cancels the move, SAMEAS pursuers only",
// which a live capture contradicted (fixtures/pursuit/f125-freeattack-cleanmove.json: a maxed-follow pursuer in melee, the
// mover left). The recovered source explains it: the pursuer's own round had already bumped +0x6DE that MEDIUM cycle,
// and only a death stops the move.

const ALIGN_GOOD = 0;
const ALIGN_NEUTRAL = 3;
const ALIGN_LAWFULGOOD = 4;
const ALIGN_LAWFULEVIL = 6;
const MTYPE_ANGEL = 37; // montype (+0x124): the engine's template `group`
const NROOMMONS = 15;

/** Which room-slot monster strikes the mover, if any (the walk of). */
export function freeAttackStriker(player: Player, world: WorldState, gameData: GameData, roll: number): MonsterInstance | null {
  const room = world.getRoom(player.room);
  if (!room) return null;
  for (let i = 0; i < NROOMMONS && (player.idleAggroCount ?? 0) < 1; i++) {
    const id = room.monsters[i];
    if (id === null || id === undefined) continue;
    const mon = world.getMonster(id);
    if (!mon || (mon.follow ?? 0) < roll) continue;
    const template = gameData.monsters.get(mon.templateId);
    const alignment = template?.alignment ?? 0;
    const following = mon.aggroTarget === player.id;
    const friendly = (mon.lostTargetCounter ?? 0) !== 0; // +0x114, the 'Friend' byte
    const good = alignment === ALIGN_LAWFULGOOD || alignment === ALIGN_GOOD || alignment === ALIGN_NEUTRAL || template?.group === MTYPE_ANGEL;
    if (!good) {
      if (alignment === ALIGN_LAWFULEVIL && player.evilPoints >= 80) continue;
      if (!following || !friendly) return mon;
    } else if (following && !friendly) {
      return mon;
    }
  }
  return null;
}

/**
 * The round deleted the mover's character (`check_kill_user` with no life left: `delete_player` + `clear_player`): the death pipeline took
 * him out of the world. The DLL's `plr` then points at a wiped record, so every field it reads after the round reads 0.
 */
export function moverDeleted(world: WorldState, player: Player): boolean {
  return world.getPlayer(player.id) === undefined;
}

/**
 * The free attack itself. True = the mover lost a life (the move is off). The test is the DLL's `plr->lives != lives` over the record
 * as the round left it: a deleted character reads 0, so a mover with 1 life dies "losing" it (1 != 0) but one with 0 lives does not
 * (0 == 0, the move goes on over the wiped tile: SYS-flee-free-attack/zero-lives-death, driven lethal-lives0 and free-attack-move.json).
 */
export function giveMonstersAFreeAttack(player: Player, world: WorldState, gameData: GameData, rng: Rng = defaultRng): boolean {
  const roll = genrnd(rng, 0, 100);
  const lives = player.lives;
  const striker = freeAttackStriker(player, world, gameData, roll);
  if (striker) {
    player.idleAggroCount = (player.idleAggroCount ?? 0) + 1;
    world.monsterAttack?.(striker, player);
  }
  return (moverDeleted(world, player) ? 0 : player.lives) !== lives;
}
