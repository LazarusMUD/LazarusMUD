import type { GameData } from "../types/templates.js";
import type { RoomCoords } from "../types/common.js";
import type { WorldState } from "./state.js";
import { type Rng, genrnd } from "../combat/resolve.js";
import { LINE_CLEAR } from "../commands/colors.js";
import { atol } from "../shared/scriptText.js";
import { s16 } from "../util/int16.js";

/** a roll of NOEVENT (95) or more shows nothing. */
const NOEVENT = 95;
/** At most 30 lines of a block are read. */
const MAX_LINES = 30;

/**
 * `perform_random_event(roll)`, the end of every slow cycle: with `roll < 95` the online players are
 * visited in the shuffled mapping order and, for each, every non-empty monster slot of their room. A monster whose template names
 * a random-text block (`randtext`, the engine's `talkTxt`) draws genrdn(0,100), and the block's first line whose leading number
 * beats it is told to that room (everyone in it, TRN_ALWAYS / TRB_ALL, prompt, no colour), which ends the call. After each visited
 * slot `cnt++ > 20` ends it (22 monsters); a room with two players is visited twice. Driven: world/randomEvent.drivenTrace.test.ts.
 */
export function performRandomEvent(
  world: WorldState,
  gameData: GameData,
  roll: number,
  rng: Rng,
  tellRoom: (coords: RoomCoords, text: string) => void,
): void {
  if (roll >= NOEVENT) return;
  let cnt = 0;
  for (const player of world.playersInOnlineOrder()) {
    const room = world.getRoom(player.room);
    if (!room) continue;
    for (let i = 0; i < room.monsters.length; i++) {
      const id = room.monsters[i];
      if (id === null) continue;
      const monster = world.getMonster(id);
      if (monster) {
        const blockId = gameData.monsters.get(monster.templateId)?.talkTxt ?? 0;
        const block = blockId !== 0 ? gameData.textBlocks.get(blockId) : undefined;
        if (block) {
          const line = randomEventLine(block.partTexts?.[0] ?? block.text, genrnd(rng, 0, 100));
          if (line !== null) {
            tellRoom(player.room, `${LINE_CLEAR}${line}`);
            return;
          }
        }
      } else {
        // a stale room entry: internal_error and the slot is cleared
        room.monsters[i] = null;
        room.monsterCount--;
      }
      if (cnt++ > 20) return;
    }
  }
}

/**
 * The line `perform_random_event` shows for draw `rnd` (part 0 of the block only, `get_text_block(id, 0)`): lines are the
 * `strtok(text, "\r\n")` tokens (empty lines skipped), at most 30; the first whose `atol` value (low 16 bits, signed) is greater
 * than `rnd` gives the text after its first space. A winning line with no space ends the search with nothing shown.
 */
export function randomEventLine(text: string, rnd: number): string | null {
  const lines = text.split(/[\r\n]+/).filter((l) => l !== "");
  for (let k = 0; k < lines.length && k < MAX_LINES; k++) {
    const line = lines[k];
    if (atolInt(line) > rnd) {
      const sp = line.indexOf(" ");
      return sp < 0 ? null : line.slice(sp + 1);
    }
  }
  return null;
}

/** C `atol` (leading white space, a sign, digits; anything else = 0) cut to a 16-bit int, as `(int)atol(cp)`. */
function atolInt(s: string): number {
  return s16(atol(s));
}
