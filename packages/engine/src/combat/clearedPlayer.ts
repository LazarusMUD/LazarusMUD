import type { Player } from "../types/player.js";

/**
 * A wiped player record, the state `check_kill_user` leaves behind for a character it deleted (: no lives left
 * `delete_player` + `clear_player`, = `setmem(plr, sizeof(struct player), 0)`).
 *
 * `monster_cast` and `attack_monster_user` keep their `plr` pointer through a text block's inline death (F-290,
 * SYS-monster-spellcasting/script-kill-continues), so a cast or a swing later in the same round reads this slot: no race, no class, level 0, HP 0, every stat and
 * word 0, nothing worn, no spells, an empty name. Only `id` (the engine's key, never a DLL word) is kept. Used by the combat
 * subsystem after a permadeath and by the driven gate (combat/monsterCast.drivenTrace.test.ts), whose 0-lives tile is exactly this.
 */
export function clearedPlayer(p: Player): Player {
  const zero = (v: unknown): unknown => {
    if (typeof v === "number") return 0;
    if (typeof v === "string") return "";
    if (typeof v === "boolean") return false;
    if (Array.isArray(v)) return v.map(() => null);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, zero(x)]));
    return v;
  };
  const out = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, zero(v)])) as unknown as Player;
  out.id = p.id;
  out.room = { map: 0, x: 0, y: 0, z: 0 };
  out.activeSpells = p.activeSpells.map(() => null);
  out.partyMembers = [];
  delete out.roomHistory;
  delete out.forgetList;
  out.chatRules = p.chatRules; // the account's, not the character's
  delete out.abilityGrants;
  delete out.dynamicSources;
  delete out.combatRecord;
  delete out.visited; // platform state (visited-rooms-tracking): the deleted character's rooms go with it
  out.combatTarget = null;
  out.autocombatMonster = null;
  out.autocombatPlayer = null;
  out.leaderId = null;
  out.gang = "";
  delete out.gangLieutenant;
  delete out.gangPromoted;
  delete out.gangDemoted;
  return out;
}
