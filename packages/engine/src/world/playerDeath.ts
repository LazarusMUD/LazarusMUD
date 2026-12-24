/**
 * Player death pipeline (P5.2) — extracted verbatim from `net/server.ts`.
 *
 * `performPlayerDeath` is the DLL `_CHECK_KILL_USER` / `_COMMIT_SUICIDE` pipeline:
 * drop currency + items to the room, clear spells/flags, decrement lives, and
 * either permadeath (delete + back to creation) or respawn (F-067). The server
 * keeps a thin `executePlayerDeath` wrapper that supplies `PlayerDeathDeps` from
 * its own fields, so every call site is unchanged; only the body moved here.
 * Behaviour is identical — `this.*` became `deps.*`. F-### citations are original.
 */
import { dismissUsersAngels } from "./dismissAngels.js";
import { clearedPlayer } from "../combat/clearedPlayer.js";
import { AttackType } from "../types/common.js";
import { ExitType } from "../types/templates.js";
import type { RoomCoords } from "../types/common.js";
import type { GameData, ItemTemplate } from "../types/templates.js";
import type { WorldState } from "./state.js";
import type { PlayerDatabase } from "../data/database.js";
import type { Session } from "../net/session.js";
import { calculateSecondaryStats } from "../player/stats.js";
import { dllInventoryRefs, dllInventorySlots, returnFromEquip } from "../commands/items.js";
import { terminatePlayerSpell } from "./timedEffects.js";
import { admitItem, releaseItem } from "./itemLimits.js";
import { dayOf, saveFinalDeath } from "./retainedExp.js";
import { clearSearchFlags } from "./hiddenSearch.js";
import { defaultClock, type Clock } from "../util/rng.js";
import { hasHiddenSlot, hasVisibleSlot } from "./groundSlots.js";
import { givenName } from "../player/names.js";
import { removeFromGang } from "./gangs.js";
import { clearDragSlotOnly } from "../player/dragState.js";
import { DEFAULT_DEATH_THRESHOLD } from "../types/common.js";
import type { Player } from "../types/player.js";
import { VANILLA_WORLD, worldAnchors, type WorldData } from "../data/worldData.js";
import { repairUseCounts } from "../player/useCountRepair.js";
import { addFloorItem, addHiddenItem } from "./roomContents.js";
import { disposeItemInRoom } from "./disposeItem.js";
import { isSafeColliseum } from "./colliseum.js";
import { canSee, getLightLevel } from "../commands/light.js";
import { cleanupAutocombatWhenUserLeaves } from "../combat/killCredit.js";
import { dllLine } from "../originals/text.js";
import { s16Biased } from "../util/int16.js";

// The anchors below are the vanilla world's; a world carries its own in `world.json` (data/worldData.ts, `worldAnchors(gd)`),
// and every production site reads them from there (SYS-platform-beta/editor-world-anchors-build). These stay for tests and tools.
// DLL default: = map 2, = room 140 (the southwest road)
export const START_ROOM: RoomCoords = VANILLA_WORLD.startRoom;

// DLL good/default death-recall room (0058) — where a non-evil death
// respawns when the death room carries NO per-room `deathRoom` override. Oracle-
// confirmed (F-067): a death in the Arena (room 203, no override) respawns at room
// 2189, the temple's hall of the dead; a death at the Newhaven entrance (room 2140,
// override 2190) respawns at the Healer.
export const DEFAULT_RESPAWN_ROOM_NUMBER = VANILLA_WORLD.recallRoom.x; // 2189

// DLL evil death-recall room (= 0x8e = 142) — where an EVIL death
// (player[0x53c] "evil points" > 0x27 = 39) respawns absent a per-room override.
// Oracle-confirmed (F-067, 2026-08-25): a fresh char armed EvilPoints=50 dying in
// room 1236 (Inn Room, deathRoom=0/no override) respawns at room 142/map 1
// an earthen tomb (room 1/142), distinct from the good/neutral default (2189).
export const EVIL_RESPAWN_ROOM_NUMBER = VANILLA_WORLD.evilRecallRoom.x; // 142

/**
 * Choose where a death respawns the player (F-067, oracle-confirmed).
 * Vanilla: the death room's per-room override (`deathRoom`, room[0x563/0x565]) if
 * set wins over EVERYTHING; else the global default keyed on alignment (evil →
 * room 142, good/neutral → room 2189). The old engine fell back to START_ROOM
 * (the entrance), which is wrong for any death room WITHOUT an override (Arena 203
 * → oracle respawns at 2189, not the entrance). Pure/testable.
 *
 * DLL-CONFIRMED CRITERIA (_CHECK_KILL_USER): respawn depends on EXACTLY
 * two things — the per-room override (room[0x563/0x565], highest priority) and
 * EVIL POINTS (player[0x53c] > 39 → evil recall /005c = room 142
 * else good recall /0058 = room 2189). There is NO level and NO class
 * criterion (a common misconception; the "low-level chars respawn elsewhere"
 * behaviour is really the per-room override — newbie-zone rooms point at the local
 * healer, e.g. Newhaven entrance 2140 → 2190). The global default is chosen FIRST
 * from alignment, then a per-room override (if any) replaces it — the capture
 * proved the override still wins even for an evil char (attempt 1: room 2140's
 * override 2190 won at EvilPoints=50). `evilPoints` is player.evilPoints
 * (player[0x53c]), NOT player.alignment (the 0–200 exit-restriction field).
 */
export function selectRespawnRoom(
  world: WorldState,
  deathRoomTemplate: { deathRoom?: number; coords?: { map: number } } | undefined,
  evilPoints: number,
  anchors: WorldData = VANILLA_WORLD,
): RoomCoords {
  let respawn: RoomCoords = { ...anchors.startRoom }; // ultimate safety net if the default is missing
  const defaultRoom = evilPoints > 39 ? anchors.evilRecallRoom : anchors.recallRoom;
  const def = world.getRoom(defaultRoom);
  if (def) respawn = def.coords;
  if (deathRoomTemplate?.deathRoom) {
    // `_CHECK_KILL_USER` takes the override's room number AND the dying room's own map
    // (local_16 = room word 1); only the global defaults are map 1. Every shipped type-5 room on maps 6/11/
    // 16/17 depends on it. Live 2026-10-17 (F-171): deaths in 16/2781 (deathRoom 542) respawned in 16/542.
    const override = world.findRoomByNumber(deathRoomTemplate.deathRoom, deathRoomTemplate.coords?.map ?? 1);
    if (override) respawn = override.coords;
  }
  return respawn;
}

// DLL: ability 0x64 (100) and 0x53 (83) protect items from being dropped on death.
// On last life (soul killer), protection is overridden — everything drops.

function hasDeathProtection(item: ItemTemplate): boolean {
  return item.abilities.some((a) => a.id === 100 || a.id === 83);
}

/** Server collaborators the death pipeline needs, supplied by `GameServer`. */
export interface PlayerDeathDeps {
  world: WorldState;
  gameData: GameData;
  playerDb: PlayerDatabase | null;
  playerSessions: Map<number, Session>;
  /**
   * The character is gone (a final death or a deleting suicide): `prf_menu` puts the channel back at the game's main menu
   * (check_kill_user, commit_suicide), which is the web picker (D-021, ADR-0024). The socket stays open for the round's
   * tail (`deletedCharacter`); the client returns to its picker when the player leaves the death sheet.
   */
  sendCharacterLost: (session: Session) => void;
  /** Run a text block whole as a script for this session's player (`quests/host.ts runTextBlockScript`). */
  runTextBlockScript?: (session: Session, blockId: number) => void;
  /** `_TELL_ROOM(player's room, ..., usr, -1, ...)`: a line to everyone in the player's room but the player. */
  tellRoom?: (player: Player, text: string) => void;
  /** The wall clock: `today()` for the final death's date, and the death history's time. */
  clock?: Clock;
  /**
   * What the terminal named as the killer (a monster or player name, as shown), or a plain cause when nothing killed him
   * (SYS-platform-beta/death-history). Absent = the history says "Unknown".
   */
  cause?: string;
}

/**
 * `_CHECK_KILL_USER` on a downed user who is not dead (HP below 1, above the death threshold): the slot +0x6e6 is set to
 * 0xffff and the 0x6e2 & 2 bit is left (driven: cast-user-target-b2, `castUserTarget.rig2.ts`). SYS-death-respawn/downed-follow-clear.
 */
export function clearDownedSlot(p: Player, threshold = DEFAULT_DEATH_THRESHOLD): void {
  if (p.hp < 1 && p.hp > threshold) clearDragSlotOnly(p);
}

/** Item ability 155: a text block run as a script after a death that leaves the player alive. */
const ABILITY_DEATH_SCRIPT = 155;

/**
 * The death hook block (`_CHECK_KILL_USER` / `_COMMIT_SUICIDE` 77059): the drop loop reads
 * `_GET_ITEM_ABILITY_VALUE(155)` into ONE local for every occupied carry slot, protected or not, so only the LAST
 * occupied slot's value survives the loop (0 when that item lacks 155). An unreadable item (`_INTERNAL_ERROR`)
 * leaves it unchanged. Shipped: the tournament badge (1097, block 1643).
 */
export function deathScriptBlock(slots: readonly ({ templateId: number } | null)[], gameData: GameData): number {
  let block = 0;
  for (const item of slots) {
    const t = item ? gameData.items.get(item.templateId) : undefined;
    if (t) block = t.abilities.find((a) => a.id === ABILITY_DEATH_SCRIPT)?.value ?? 0;
  }
  return block;
}

/** `cleanup_when_user_leaves` and the living-state resets of `check_kill_user` / `commit_suicide`. */
function clearLivingState(p: Player, deps: PlayerDeathDeps): void {
  cleanupAutocombatWhenUserLeaves(deps.world, p); // kill_autocombat_against(p) first
  dismissUsersAngels(deps.world, deps.gameData, p);
  p.combatTarget = null;
  p.attackType = AttackType.Normal;
  p.autocombatMonster = null;
  p.autocombatPlayer = null;
  p.resting = false;
  p.hidden = false;
  p.stunned = false;
  p.stunCounter = 0;
  p.aided = false;
  p.activeLightSlot = null;
  p.equippedLightValue = 0;
  p.actionDelay = 0;
  p.pendingMove = null; // _CHECK_KILL_USER resets 0x6e4
}

/**
 * `check_kill_user`'s safe-colliseum branch (F-170), after the killed lines, the cleanup, the spell
 * terminations and poison 0: HP = +0x6FE `arenahp` (colliseum.ts `snapshotArenaHp`), mana = max, the player is put straight into the
 * respawn room (the room's own death room on its map, else the evil / normal rebirth room; no history), the stats are
 * recomputed keeping that mana, then two lines (no prompt) to him and the appeared-on-the-floor line to the room he wakes in. No coins
 * items, keys, worn gear or lives are taken, and nothing is saved here.
 */
function colliseumSave(session: Session, p: Player, deathRoomTemplate: Parameters<typeof selectRespawnRoom>[1], deps: PlayerDeathDeps): void {
  clearLivingState(p, deps);
  p.hp = p.arenaHp ?? 0;
  p.sp = p.maxSp;
  deps.world.enterRoom(p, selectRespawnRoom(deps.world, deathRoomTemplate, p.evilPoints, worldAnchors(deps.gameData)));
  const race = deps.gameData.races.get(p.raceId);
  const cls = deps.gameData.classes.get(p.classId);
  if (race && cls) calculateSecondaryStats(p, race, cls, deps.gameData);
  p.dirty = true;
  session.sendText(`\x1b[0;37;40m${dllLine("1118:117c")}`);
  session.sendText(dllLine("1118:11b8", p.lives)); // no prompt: `tell_user`, then `echonu` (driven: cast-user-target-b2 arena rows)
  deps.tellRoom?.(p, `\r\n${dllLine("1118:11d1", givenName(p)).slice(1)}`);
}

export function performPlayerDeath(
  session: Session,
  mode: "combat" | "suicide",
  deps: PlayerDeathDeps,
): void {
  if (!session.player) return;
  const p = session.player;

  // DLL: _CHECK_KILL_USER / _COMMIT_SUICIDE — full death pipeline

  // 1. Drop currency to room (DLL: 5 types from player wallet to room ground)
  const deathRoom = deps.world.getRoom(p.room);
  // death-history: the room's name only when the terminal could show it (the room view prints no name to a blind player or in a
  // room too dark or too bright to see: look.ts, `_CAN_SEE`); read before anything is dropped (a carried light counts).
  const sawRoom = !!deathRoom && !p.blind && canSee(getLightLevel(p, deathRoom.template, deps.world, deps.gameData));
  // `clear_search_flags` in the room he dies in (`check_kill_user`, `commit_suicide`)
  clearSearchFlags(p, deathRoom);
  // A safe colliseum keeps everything: the branch below runs before the coins leave the purse.
  const arenaSave = mode === "combat" && isSafeColliseum(deps.world, deathRoom?.template);
  if (!arenaSave) {
    if (deathRoom) {
      deathRoom.groundCurrency.copper += p.copper;
      deathRoom.groundCurrency.silver += p.silver;
      deathRoom.groundCurrency.gold += p.gold;
      deathRoom.groundCurrency.platinum += p.platinum;
      deathRoom.groundCurrency.runic += p.runic;
    }
    p.copper = 0;
    p.silver = 0;
    p.gold = 0;
    p.platinum = 0;
    p.runic = 0;
  }

  // Read before anything drops (the DLL reads it inside the drop loop, over the carry slots only, not the key ring).
  const deathScript = deathScriptBlock(dllInventorySlots(p), deps.gameData);

  // 2. Drop inventory items to room
  // DLL: iterates 100 inventory slots, checks death protection (ability 0x64=100, 0x53=83)
  // On last life (soul killer): protection ignored, everything drops
  // `_COMMIT_SUICIDE` /77217: SUICIDE NOW's 0x6e2 & 1 takes the last-life branches with lives left
  const forced = mode === "suicide" && p.forcedPermadeath === true;
  const isLastLife = p.lives <= 1 || forced;
  // `_CHECK_KILL_USER` / `_COMMIT_SUICIDE` (77058-77175) take each dropped copy off the player
  // (`_REMOVE_LOGICAL_FROM_USER`). An item with +0x424 (destroyOnDeath) is gone with / 1238:0 (the item-returned line); any other (notDroppable is not read here) goes through `_DISPOSE_OF_ITEM_IN_ROOM`
  // (: the gated `_ADD_ITEM_TO_ROOM`, then each exit's room of a type other than 8/12, depth-first, at most
  // six deep), then `_DISPOSE_OF_ITEM_IN_TRAIL` (: the record's 20-room history, index 0 first, each room's
  // visible slots then its hidden ones), then for a death only room 1/164 the same way as the death room; when every
  // placement fails the same line prints. Both of `_DISPOSE_OF_ITEM_IN_ROOM`'s adds are visible (`hasVisibleSlot`, 17
  // slots with same-id stacking). Live (deathtext.json, 2026-10-17): a suicide in 1/1236 carrying [965 destroyOnDeath,
  // 1351 notDroppable, 90 club] prints the token's line, the rune and club drop; a suicide in 1/849 with its 17 visible
  // slots full puts [90, 1351, 70] in 1/847 (exit 0, through a locked door), none hidden, no line (`sysop status room`).
  // Live deathdrop.json (2026-10-18, 1/849 full with its exits armed off): a walk 1236 -> 849 and a suicide put the club
  // and stiletto in 849's HIDDEN slots (history index 0 is 849, the room walked into), not in 1236; a combat death of a
  // character that never moved (an all-zero history) put its club in 1/164.
  const rightful = (name: string) => session.sendText(dllLine("1118:1207", name));
  const tryRoom = (room: Parameters<typeof disposeItemInRoom>[2], item: { templateId: number; charges: number }): boolean =>
    disposeItemInRoom(deps.world, deps.gameData, room, item);
  const dispose = (room: NonNullable<typeof deathRoom>, item: { templateId: number; charges: number }, template: ItemTemplate): void => {
    releaseItem(deps.world, deps.gameData, item.templateId);
    if (!template.destroyOnDeath) {
      if (tryRoom(room, item)) return;
      for (const at of (p.roomHistory ?? []).slice(0, 20)) {
        const r = deps.world.getRoom(at);
        if (!r) continue;
        if (hasVisibleSlot(r, item) && admitItem(deps.world, deps.gameData, item.templateId)) {
          addFloorItem(r, { templateId: item.templateId, charges: item.charges });
          return;
        }
        if (hasHiddenSlot(r, item) && admitItem(deps.world, deps.gameData, item.templateId)) {
          addHiddenItem(r, { templateId: item.templateId, charges: item.charges });
          return;
        }
      }
      const dropRoom = worldAnchors(deps.gameData).deathDropRoom;
      if (mode === "combat" && dropRoom && tryRoom(deps.world.getRoom(dropRoom), item)) return;
    }
    rightful(template.name);
  };
  // The worn slots as the DLL's unequip loop sees them, read before anything drops: the 20 worn ids and the weapon.
  const worn = [p.weapon, ...p.equipment].flatMap((e) => (e ? [deps.gameData.items.get(e.templateId)] : [])).filter((t): t is ItemTemplate => !!t);

  // 4. End the active spells (`_COMMIT_SUICIDE` 77217-77230): each occupied slot is cleared, then
  // `_PERFORM_SPELL_TERMINATION_PLAYER(usrnum, player, spell, power, 0)`: the wear-off line + prompt and the
  // reversals, no recast (flag 0). Then poison (+0xbe) = 0. `_CHECK_KILL_USER` does this FIRST, before the currency and
  // the item loops (so a combat death's wear-off lines come ahead of the item-returned lines and the terminations'
  // recalculation still sees the gear worn); `_COMMIT_SUICIDE` does it AFTER the item loops and the worn-slot unequip.
  // Driven: commitSuicide.drivenTrace.test.ts (suicide) and deathWorn.drivenTrace.test.ts (both).
  const endSpells = (): void => {
    for (let i = 0; i < p.activeSpells.length; i++) {
      const s = p.activeSpells[i];
      p.activeSpells[i] = null;
      if (!s) continue;
      const t = terminatePlayerSpell(deps.gameData, p, s, { recast: false });
      if (t.wearOff) {
        session.sendText(t.wearOff);
        session.sendPrompt();
      }
    }
    p.poison = 0;
  };
  if (mode === "combat") endSpells();
  if (arenaSave) return colliseumSave(session, p, deathRoom?.template, deps);

  if (deathRoom) {
    // 2. + 3. The carry loop walks the 100 carry slots in slot order: a worn item is ALSO in its carry slot (the DLL's
    // worn arrays only name its id), so worn and carried items drop in one slot order, with one test: a death-protected
    // item (ability 100 / 83) stays in its slot unless it is the last life. A kept worn item is unequipped below.
    for (const ref of dllInventoryRefs(p)) {
      if (!ref) continue;
      const { item, kind, index } = ref;
      const template = deps.gameData.items.get(item.templateId);
      const clear = (): void => {
        if (kind === "inventory") p.inventory[index] = null;
        else if (kind === "equipment") p.equipment[index] = null;
        else p.weapon = null;
      };
      if (!template) { clear(); continue; }
      if (!isLastLife && hasDeathProtection(template)) continue;
      dispose(deathRoom, item, template);
      clear();
    }

    // The key ring after the carry slots (`_COMMIT_SUICIDE` 77117-77175): every key goes, with no
    // death-protection test; the same disposal (SYS-inventory/key-ring).
    const ring = p.keyRing ?? [];
    for (let k = 0; k < ring.length; k++) {
      const key = ring[k];
      if (!key) continue;
      const kt = deps.gameData.items.get(key.templateId);
      if (kt) dispose(deathRoom, key, kt);
      ring[k] = null;
    }
  }

  // The worn-slot loop (`_COMMIT_SUICIDE` 77178-77215): `_UNEQUIP_APPLY_ITEM_ABILITIES` for every worn id
  // (20 slots, then the weapon), kept or dropped alike, then the worn arrays are cleared. It undoes only two abilities,
  // 88 (max HP and HP each lose the value, 16-bit) and 160 (the spell leaves the spellbook); the rest of a worn item's
  // effect is computed from the worn slots, so clearing them is the undo. An item the carry loop kept (death-protected)
  // stays in its carry slot, no longer worn. Driven: deathWorn.drivenTrace.test.ts (SYS-death-respawn/death-unequip).
  for (const t of worn) {
    for (const a of t.abilities) {
      if (a.id === 88) {
        p.maxHp = s16Biased(p.maxHp - a.value);
        p.hp = s16Biased(p.hp - a.value);
      } else if (a.id === 160) {
        for (let k = 0; k < p.spellbook.length; k++) if (p.spellbook[k] === a.value) p.spellbook[k] = null;
      }
    }
  }
  for (const e of [p.weapon, ...p.equipment]) if (e) returnFromEquip(p, e);
  p.weapon = null;
  p.equipment = p.equipment.map(() => null);

  if (mode === "suicide") endSpells();
  // `_COMMIT_SUICIDE` prints its line after the loops: (bright red, a blank line), then
  // for the deleting branch (lives < 2 or +0x6e2 & 1: no period, capture 2026-05-13-23-42-22) or
  // (live deathtext.json / consumers.json). Live deathtext.json: the 1207 line comes first.
  if (mode === "suicide") session.sendText(`\x1b[1;31;40m\r\n${dllLine("1240:b0").slice(1)}${isLastLife ? "" : "."}`);

  // 5. Clear combat/state flags (DLL: _CLEANUP_WHEN_USER_LEAVES, commit_suicide)
  clearLivingState(p, deps);

  // 6. Decrement lives and check permadeath
  p.lives--;
  p.dirty = true;

  if (p.lives <= 0 || forced) {
    // Permadeath — character is permanently dead
    // DLL: _SAVE_EVIL_POINTS, _REMOVE_FROM_GANG, _REMOVE_USERS_BANKBOOKS,
    //       _DELETE_PLAYER, _CLEAR_PLAYER, return to menu
    if (mode === "combat") {
      // Capture: capture-2026-05-13-20-09-56 line 181
      // starts with a line break (`_CHECK_KILL_USER`: PRF 0x12b2 after the 1;31;40 colour), as the suicide line does; driven
      session.sendText(`\x1b[1;31;40m\r\n${dllLine("1118:12b2").slice(1)}`);
    }
    // Suicide permadeath: no extra message — capture-2026-05-13-23-42-22 line 157
    // then straight to menu

    // `_SAVE_EVIL_POINTS`, the death date, `_SAVE_PERMANENT_INFO` before `_DELETE_PLAYER`: what the
    // account's next character inherits (evil points, kept experience, settings)
    saveFinalDeath(deps.world.retainedExp, p, deps.gameData, dayOf((deps.clock ?? defaultClock).now()));
    // `remove_from_gang` after the permanent save, so the saved rank bits are the
    // living character's (SYS-gangs/delete-char-gang)
    if (p.gang) removeFromGang(deps.world.gangs, deps.world.gangInvites, p, p.gang, deps.world.allPlayers(), givenName);
    if (deps.playerDb) {
      // `remove_users_bankbooks` then `delete_player`: the books go with the character
      // (SYS-banking/permadeath-bankbooks; driven: second-kill-wiped.json's w-live rows, WCCBANKS 1 -> 0)
      deps.playerDb.deleteBankAccounts(p.id);
      deps.playerDb.deletePlayer(p.id);
      // Not vanilla bookkeeping (ADR-0031 d8, SYS-platform-beta/bots-accounts): a bot out of lives is retired for good and the
      // roster makes a new one in its slot. A no-op for a player's account; the death itself is unchanged.
      deps.playerDb.bots.retireBot(p.accountId);
    }
    deps.world.leaveRoom(p.id);
    deps.world.removePlayer(p.id);
    deps.playerSessions.delete(p.id);
    session.player = null;
    // the round goes on over the wiped slot and still tells this connection (SYS-monster-spellcasting/deleted-char-tail-text)
    session.deletedCharacter = clearedPlayer(p);

    // Back to the main menu, i.e. the picker (D-021): the slot keeps the record just saved (ADR-0024 §7), and Create character there
    // opens the wizard on it, as E at the vanilla menu starts a new character on the same user-id
    deps.sendCharacterLost(session);
    return;
  }

  // A surviving death or suicide recounts the load: `update_weight_carried` repairs the use counts
  // of what was kept (loyal / cursed items, keys)
  repairUseCounts(p, deps.gameData);

  // 7. Respawn — determine location (F-067, oracle-confirmed; see selectRespawnRoom)
  // Evil branch wired: evilPoints (player[0x53c]) > 39 recalls to room 142 (F-067,
  // oracle-confirmed 2026-08-25); per-room override still wins over both defaults.
  const respawnRoom = selectRespawnRoom(deps.world, deathRoom?.template, p.evilPoints, worldAnchors(deps.gameData));

  // Platform death history (SYS-platform-beta/death-history): a death that cost a life and left the character alive, the room
  // as it was named before the respawn moves him. A colliseum save and a deleting death record nothing (the rows go with the character).
  if (deps.playerDb && deathRoom) {
    deps.playerDb.recordDeath(p.id, {
      at: (deps.clock ?? defaultClock).now(), roomName: sawRoom ? deathRoom.template.name : null, cause: deps.cause ?? "Unknown", level: p.level,
    });
  }

  // 8. Restore HP and mana to max (DLL: player[0xb0]=player[0xae], player[0x5f7]=player[0x5f5])
  p.hp = p.maxHp;
  // `_COMMIT_SUICIDE` / `_CHECK_KILL_USER`: +0x5f7 (mana, `sp`) = +0x5f5 (`maxSp`), the maxima the
  // terminations above left (`ma` / `maxMa` are deprecated legacy fields). Driven: commitSuicide.drivenTrace.test.ts.
  p.sp = p.maxSp;

  // 9. Teleport to respawn and recalculate stats
  deps.world.enterRoom(p, respawnRoom, mode === "suicide", mode === "suicide"); // `_COMMIT_SUICIDE` tells the room nothing (below)
  const race = deps.gameData.races.get(p.raceId);
  const cls = deps.gameData.classes.get(p.classId);
  if (race && cls) {
    calculateSecondaryStats(p, race, cls, deps.gameData);
  }

  // 10. Save and notify
  if (deps.playerDb) {
    deps.playerDb.savePlayer(p);
  }

  if (mode === "combat") {
    // Capture: capture-2026-05-13-18-45-35 — miracle message + lives count
    session.sendText(`\x1b[0;37;40m${dllLine("1118:1285")}`);
    // Capture: capture-2026-05-13-23-42-22 line 122 — vanilla uses "lives" even for 1
    session.sendText(dllLine("1118:11b8", p.lives));
  } else {
    // Capture: capture-2026-05-13-19-56-42 — suicide uses different wording, no miracle message
    session.sendText(dllLine("1240:14a", p.lives));
  }
  // F-068: vanilla does NOT show a room look after respawn (oracle-confirmed for
  // both suicide and combat death — the death text is followed directly by the
  // prompt). The engine used to execLook here; removed to match.
  // The ability-155 hook runs last in both survivors' branches: `_CHECK_KILL_USER` after its prompt and save
  // `_COMMIT_SUICIDE` after the respawn with no prompt of its own (77262-77278). The suicide order
  // is live (consumers.json); the combat order is desk-read (SYS-quests/script-consumers-residuals).
  if (mode === "combat") {
    session.sendPrompt();
    // `_CHECK_KILL_USER` : after the player's prompt, DS (the appeared-on-the-floor line) to the respawn room, the player excluded (`_COMMIT_SUICIDE` has no such line). SYS-death-respawn/respawn-arrival-broadcast.
    deps.tellRoom?.(p, `\r\n${dllLine("1118:11d1", givenName(p)).slice(1)}`);
    if (deathScript) deps.runTextBlockScript?.(session, deathScript);
  } else {
    if (deathScript) deps.runTextBlockScript?.(session, deathScript);
    session.sendPrompt();
  }
}
