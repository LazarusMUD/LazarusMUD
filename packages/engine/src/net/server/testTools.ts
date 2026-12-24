/**
 * SYS-platform-beta/console-test-tools: the `test-tools` admin verb over the running game. A character in the game changes in place
 * (saved at once); an offline one is loaded, changed and saved. The give, teach and set rules are in admin/testTools.ts.
 */
import { type PlayerDatabase, type PlayerRow, rowToPlayer } from "../../data/database.js";
import { decodeTestTool, giveItem, setValues, teachSpell, type TestToolAnswer, type TestToolSpec } from "../../admin/testTools.js";
import { findForTestTools, showForTestTools, type FoundThings, type ShownCharacter } from "../../admin/testToolReads.js";
import { isBeingAttacked } from "../../combat/beingAttacked.js";
import { displayRoom } from "../../commands/look.js";
import { stopFollowing } from "../../commands/party.js";
import { clearDragSlotOnly } from "../../player/dragState.js";
import { insideAutocombat } from "../../player/autocombat.js";
import { givenName } from "../../player/names.js";
import { calculateSecondaryStats } from "../../player/stats.js";
import { arrivalRoomCast } from "../../quests/host.js";
import { ARENA_ROOM_TYPE, type RoomCoords } from "../../types/common.js";
import type { Player } from "../../types/player.js";
import { gateCarriedDrops } from "../../world/itemLimits.js";
import { spawnMonster } from "../../world/spawn.js";
import type { Session } from "../session.js";
import { log } from "@lazarus/protocol/log";
import type { AdminHost } from "./admin.js";

type Found = PlayerRow | "ambiguous" | undefined;

/** Why this move is refused, or null. `GOTO`'s fight and PVP refusals hold online; the rooms' hold always. */
function moveRefusal(host: AdminHost, p: Player, dest: RoomCoords, online: boolean): string | null {
  const who = givenName(p);
  const to = host.world.getRoom(dest);
  if (!to) return `Map ${dest.map} has no room ${dest.x}.`;
  // main s854: refused until the arena rooms are captured (F-170)
  if (to.template.roomType === ARENA_ROOM_TYPE) return `${to.template.name} is an arena room. Nobody can be moved into an arena.`;
  if (host.world.getRoom(p.room)?.template.roomType === ARENA_ROOM_TYPE) return `${who} is in an arena room. Nobody can be moved out of an arena.`;
  if (!online) return null;
  if (insideAutocombat(p) || isBeingAttacked(p, host.world)) return `${who} is in a fight. Move ${who} when the fight is over.`;
  if (host.world.evilTimers.isInRetaliation(p.id)) return `${who} attacked another player, who may still strike back. Move ${who} when that time is over.`;
  return null;
}

/**
 * The move of a character in the game: the script teleport's steps (quests/host.ts `teleport`), and what no teleport does: out of its
 * leader's party, off whoever drags it, rest and hiding ended, queued steps dropped (they were typed for the old room). Silent in both
 * rooms, as `set_user_location`. The player is shown the new room, so the client's map and Travel know it.
 */
export function moveOnline(host: AdminHost, session: Session, p: Player, dest: RoomCoords): void {
  const io = host.partyIo();
  clearDragSlotOnly(p);
  for (const o of host.world.allPlayers()) if (o.dragging === p.id) clearDragSlotOnly(o);
  stopFollowing(io, p, null);
  const leader = p.leaderId !== null ? host.world.getPlayer(p.leaderId) : undefined;
  if (leader) stopFollowing(io, leader, p);
  p.resting = false;
  p.meditating = false;
  p.hidden = false;
  p.sneaking = false;
  p.pendingMove = null;
  session.commandQueue = [];
  session.send({ type: "moved" }); // before the new room: the client's run must be off when it sees it
  const ctx = host.commandContext(session, "");
  arrivalRoomCast(ctx, dest);
  host.world.enterRoom(p, dest, true, true);
  p.dirty = true;
  session.forgetRoom();
  displayRoom(ctx, p.room, undefined, false);
}

/** Run one `test-tools` row; `named` finds the saved character of a name. The result is JSON: a `TestToolAnswer`, or what a read found. */
export function runTestTool(host: AdminHost, db: PlayerDatabase, arg: string, named: (name: string) => Found): string {
  const spec = decodeTestTool(arg);
  return spec ? JSON.stringify(answer(host, db, spec, named)) : "bad arg";
}

function answer(host: AdminHost, db: PlayerDatabase, spec: TestToolSpec, named: (name: string) => Found): TestToolAnswer | ShownCharacter | FoundThings {
  const refused = (text: string): TestToolAnswer => ({ ok: false, text });
  const row = named(spec.character);
  if (row === "ambiguous") return refused(`More than one character is named ${spec.character}. Use the full name, first and last.`);
  if (!row) return refused(`There is no character named ${spec.character}.`);
  const session = [...host.sessions.values()].find((s) => s.player?.id === row.id);
  const inGame = host.world.getPlayer(row.id);
  const reads = spec.op === "show" || spec.op === "find";
  // In the world with no connection (a drop in a fight keeps the character there): its own save would undo an offline change.
  if (inGame && !session && !reads) return refused(`${givenName(inGame)} is still leaving the game. Try again in a minute.`);
  const player = session?.player ?? inGame ?? rowToPlayer(row);
  if (!session && !inGame) {
    // the maxima are not saved: the weight gate needs them (as adminSet)
    const race = host.gameData.races.get(player.raceId);
    const cls = host.gameData.classes.get(player.classId);
    if (race && cls) calculateSecondaryStats(player, race, cls, host.gameData);
  }
  if (spec.op === "show") return showForTestTools(player, !!session, host.world, host.gameData);
  if (spec.op === "find") return findForTestTools(player, spec.kind, spec.text, host.gameData);
  let text: string;
  if (spec.op === "move") {
    const dest = { map: spec.map, x: spec.room, y: 0, z: 0 };
    const refuse = moveRefusal(host, player, dest, !!session);
    if (refuse) return refused(refuse);
    if (session) moveOnline(host, session, player, dest);
    else player.room = dest;
    const at = host.world.getRoom(dest)!.template.name;
    text = session ? `${givenName(player)} is now in ${at}.` : `${givenName(player)} will be in ${at} at the next sign-in.`;
  } else {
    const r = spec.op === "give"
      ? giveItem(player, spec.item, spec.count, host.world, host.gameData)
      : spec.op === "teach" ? teachSpell(player, spec.spell, host.gameData)
      : setValues(player, spec.values, host.gameData);
    if (!r.ok) return r;
    text = r.text;
  }
  db.savePlayer(player);
  session?.sendPrompt();
  return { ok: true, text };
}

/**
 * `spawn <monster id> <map> <room>`: one monster into a room of the running world, for a test (the live party specs stage a kill with
 * it, SYS-platform-beta/party-live-stack-provisioning). A post-boot _GENERATE_MONSTER-style placement (follow 0, loot rolled as a
 * respawn's), with no population or room limit. Says nothing in the game. Null = malformed.
 */
export function spawnInRoom(host: AdminHost, arg: string): TestToolAnswer | null {
  const m = /^(\d+) (\d+) (\d+)$/.exec(arg);
  if (!m) return null;
  const template = host.gameData.monsters.get(Number(m[1]));
  if (!template) return { ok: false, text: `The game has no monster ${m[1]}.` };
  const at = { map: Number(m[2]), x: Number(m[3]), y: 0, z: 0 };
  const room = host.world.getRoom(at);
  if (!room) return { ok: false, text: `Map ${at.map} has no room ${at.x}.` };
  // as a move: refused until the arena rooms are captured (F-170)
  if (room.template.roomType === ARENA_ROOM_TYPE) return { ok: false, text: `${room.template.name} is an arena room. No monster can be put into an arena.` };
  const monster = spawnMonster(template, at, host.rng, host.world.hasTemplateBeenKilled(template.id), 0);
  gateCarriedDrops(host.world, host.gameData, monster); // as world/generate.ts: limited and missing items
  host.world.addMonster(monster);
  log("info", "admin_spawn", { monster: template.id, room: `${at.map}/${at.x}`, instance: monster.instanceId });
  return { ok: true, text: `${template.name} is now in ${room.template.name}.` };
}
