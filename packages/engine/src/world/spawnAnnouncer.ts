import type { RoomCoords } from "../types/common.js";
import type { GameData } from "../types/templates.js";
import type { RespawnAnnouncer } from "./respawn.js";
import {
  substituteMessage,
  monsterSpawnArrivalGeneric,
  monsterSpawnArrivalMissingRecord,
  spawnMoveMsgDirectionWord,
} from "../data/messages.js";

/**
 * What a collected tail holds for F-262's bare tell (`GenerateOptions.bareTell`): the bare yellow and the prompt of an arrival whose message record has an empty
 * first line, in its place among the tail's lines. The host that prints the tail turns it into a prompt redraw for each reader (combat/combatEvents.ts);
 * it never reaches the wire as text. SYS-monster-spellcasting/summon-arrival-bare-colour.
 */
export const BARE_ARRIVAL_TELL = "\u0001bare-arrival";

/**
 * The spawn arrival line `_GENERATE_MONSTER` tells the room (F-124(c)): the monster's own move message with its
 * direction slot set to the source direction (the bare name, "nowhere" when none), else the DLL's generic spawn arrival (
 * directional / 29d nowhere). Shared by the live server (index.ts) and the `_CAST_USER_TARGET` summon (ability 12).
 *
 * F-262 (generate_monster): the line opens with `prf(CLRLINE YELLOW)` BEFORE the message record is looked at, and the
 * `_TELL_ROOM` (TELL_PROMPT) that follows always runs. A record whose first line is empty (message 66, ~330 shipped monsters) therefore tells
 * the room the bare yellow and the prompt, with no line end: `bareColour` carries that (the live server redraws each occupant's prompt; a
 * host with no use for it, like the lair-fill `collect` path, leaves it out and the prompt comes with the command's own output).
 */
/** Whether the spawn arrival is F-262's bare colour (a move message whose first line is empty): it prints no text to the room. */
export function spawnArrivalIsBare(gameData: GameData, monsterTemplate: { moveMsg?: number }): boolean {
  const id = monsterTemplate.moveMsg ?? 0;
  const msg = id > 0 ? gameData.messages.get(id) : undefined;
  return !!msg && !msg.line1;
}

export function createSpawnAnnouncer(
  gameData: GameData,
  sendToRoom: (coords: RoomCoords, text: string) => void,
  bareColour?: (coords: RoomCoords, sgr: string) => void,
): RespawnAnnouncer {
  return {
    announceSpawn(roomTemplate, monsterName, monsterTemplate, sourceDirection) {
      const moveMsgId = monsterTemplate.moveMsg ?? 0;
      const moveMsg = moveMsgId > 0 ? gameData.messages.get(moveMsgId) : undefined;
      if (moveMsg?.line1) {
        const dirWord = spawnMoveMsgDirectionWord(sourceDirection);
        // with a random-name list (+0x11a) the message gets (name, direction); without one
        // (direction, name) and the line is the plain yellow of the lead PRF. F-246: the engine always passed (name, direction).
        if ((monsterTemplate.descTxt ?? 0) === 0) {
          const text = substituteMessage(moveMsg.line1, [dirWord, monsterName], monsterTemplate.gender);
          sendToRoom(roomTemplate.coords, `\x1b[1;33m${text}\x1b[0m`);
          return;
        }
        // The DLL's name argument is `spr("%s%s", name, ANSI_GREEN)`: the lead stays yellow and the green comes in exactly where the
        // message's name placeholder ends, not where the name's text first appears (driven s216, SYS-spawn/strings: messages that spell the monster out
        // in their own words stay yellow throughout).
        const text = substituteMessage(moveMsg.line1, [`${monsterName}\x1b[0;32m`, dirWord], monsterTemplate.gender);
        sendToRoom(roomTemplate.coords, `\x1b[1;33m${text}\x1b[0m`);
      } else if (moveMsgId > 0 && moveMsg) {
        // the record exists but its first line is empty: the DLL still sends the buffered bare yellow + prompt (F-262)
        bareColour?.(roomTemplate.coords, "\x1b[1;33m");
      } else if (moveMsgId > 0) {
        // the record is missing: generate_monster's standard line (SYS-quests/spawn-missing-move-record)
        sendToRoom(roomTemplate.coords, monsterSpawnArrivalMissingRecord(monsterName, sourceDirection));
      } else {
        sendToRoom(roomTemplate.coords, monsterSpawnArrivalGeneric(monsterName, sourceDirection));
      }
    },
    tellRoom(coords, text) {
      sendToRoom(coords, text);
    },
  };
}
