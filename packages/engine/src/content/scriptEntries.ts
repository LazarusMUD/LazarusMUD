/*
 * Where a text block starts running as a script (SYS-platform-beta/editor-quests S1): one list, read by the world check
 * (check.ts `script-not-run`) and the quest graph (questGraph.ts), so the two never disagree about what is an entry.
 * Node-side only in practice (it reads a built GameData), but it imports no node:* module.
 *
 * Each entry names the record and field it comes from and how the block runs:
 *   pattern  quests/script.ts performSpecialCommand: each line's text up to its first `:` is matched against the typed line
 *   whole    quests/script.ts performTextBlockAsSpecialCommand: every line runs, no pattern
 */
import { roomId } from "@lazarus/game-model";
import { topicBlockIds } from "../commands/npc.js";
import type { GameData } from "../types/templates.js";

export type ScriptRunMode = "pattern" | "whole" | "random";

export interface ScriptEntry {
  block: number;
  /** The record whose field starts it (content kind and id, as the store keys them). */
  kind: "rooms" | "monsters" | "items" | "spells";
  id: string;
  /** The field: `specialCommand`, `answer <n>` (a greeter's answer block's linkTo), `ability 155`, `ability 148`. */
  field: string;
  mode: ScriptRunMode;
  /** The check's wording ("room 1/5 command", "monster 3 answer 12", ...). */
  label: string;
}

/** Every script entry of the world, in record order. A block of 0 is none; a missing block is still listed (the caller decides). */
export function scriptEntries(gameData: GameData): ScriptEntry[] {
  const out: ScriptEntry[] = [];
  // rooms.specialCommand: quests/host.ts runRoomSpecialCommand (typed line, look, use, buy)
  for (const room of gameData.rooms.values()) {
    if (!room.specialCommand) continue;
    const id = roomId(room.coords.map, room.coords.x);
    out.push({ block: room.specialCommand, kind: "rooms", id, field: "specialCommand", mode: "pattern", label: `room ${id} command` });
  }
  // A greeter's answer block's linkTo runs whole as a script: commands/npc.ts askMonster -> runTextBlockScript
  for (const m of gameData.monsters.values()) {
    const key = m.greetTxt > 0 ? gameData.textBlocks.get(m.greetTxt) : undefined;
    if (!key) continue;
    for (const answer of new Set(topicBlockIds(key.text))) {
      const link = gameData.textBlocks.get(answer)?.linkTo ?? 0;
      if (link > 0) out.push({ block: link, kind: "monsters", id: String(m.id), field: `answer ${answer}`, mode: "whole", label: `monster ${m.id} answer ${answer}` });
    }
  }
  // Item ability 155: the death hook (world/playerDeath.ts deathScriptBlock -> runTextBlockScript)
  for (const it of gameData.items.values()) {
    for (const a of it.abilities) {
      if (a.id === 155 && a.value > 0) out.push({ block: a.value, kind: "items", id: String(it.id), field: "ability 155", mode: "whole", label: `item ${it.id} death hook` });
    }
  }
  // Spell ability 148: the cast runs the block (castNoTarget / castUserTarget / roomCast / monster casts); value 0 = a block
  // rolled from min..max (world/roomCast.ts roomCastPorted), so every block of the range is an entry.
  for (const sp of gameData.spells.values()) {
    for (const a of sp.abilities) {
      if (a.id !== 148) continue;
      const add = (block: number, label: string) => out.push({ block, kind: "spells", id: String(sp.id), field: "ability 148", mode: "whole", label });
      if (a.value) add(a.value, `spell ${sp.id}`);
      else for (let b = Math.min(sp.min, sp.max); b <= Math.max(sp.min, sp.max); b++) if (b > 0) add(b, `spell ${sp.id} (rolled)`);
    }
  }
  return out;
}
