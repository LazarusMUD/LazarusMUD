import type { GameData } from "../types/templates.js";
import type { ClassId, Gender } from "../types/common.js";
import type { Player } from "../types/player.js";

/**
 * `get_class_title` (DLL; SYS-status-displays/title-table): the class record's title text block
 * (WCCCLASS titles, 3001-3015 shipped) holds one line per level, "male|female" (the female part optional). The lines come
 * from `strtok(text, "\r\n")`, so blank lines are not counted; line n is level n. The male form is `strtok(line, "|")`
 * copied from the line's start, so a line that begins with "|" yields itself whole ("|Lady"); a female takes the part after
 * the first "|" run when it is non-empty. Trailing blanks are trimmed (`depad`; "Venerator " -> "Venerator"). No class,
 * no block, or no line for the level (level 0 and below included) falls back to the built-ins: Apprentice (1),
 * Adventurer (below 8), Lord / Lady (8-11), Master (12 and up). An unknown class is always "Apprentice".
 */
export function getClassTitle(gameData: GameData, classId: ClassId, level: number, gender: Gender): string {
  const cls = gameData.classes.get(classId);
  if (!cls) return "Apprentice";
  const female = gender === 1;
  const text = cls.titleTextBlock ? gameData.textBlocks.get(cls.titleTextBlock)?.text : undefined;
  if (text) {
    const lines = titleLines(text);
    const line = level >= 1 ? lines[level - 1] : undefined;
    if (line !== undefined) {
      // strtok(cp, "|") skips leading bars and ends its token at the next bar; cp itself still starts the line.
      const lead = /^\|*/.exec(line)![0].length;
      const bar = line.indexOf("|", lead);
      const firstEnd = bar < 0 ? line.length : bar;
      if (female) {
        const fcp = line.slice(firstEnd).replace(/^\|+/, "").split("|")[0]; // strtok(NULL, "|")
        if (fcp) return depad(fcp);
      }
      return depad(line.slice(0, firstEnd));
    }
  }
  if (level === 1) return "Apprentice";
  if (level < 8) return "Adventurer";
  if (level < 12) return female ? "Lady" : "Lord";
  return "Master";
}

/** The block's non-blank lines, split once per distinct text (the WHO panel asks for every player on every settle; PERF-1). */
const linesByText = new Map<string, string[]>();
function titleLines(text: string): string[] {
  let lines = linesByText.get(text);
  if (!lines) {
    lines = text.split(/[\r\n]+/).filter((l) => l.length > 0);
    if (linesByText.size > 256) linesByText.clear();
    linesByText.set(text, lines);
  }
  return lines;
}

/** `depad`: trailing blanks off. */
function depad(s: string): string {
  return s.replace(/ +$/, "");
}

/**
 * The title WHO prints is the stored `plr->title`, written only by `load_player`, a new character
 * ("Apprentice", :1492) and `train_level` (:8344, :8391). A gender change or any other level change keeps the old title
 * until the next train or login. `refreshTitle` is that write; a player never written (harness) reads it live.
 */
export function refreshTitle(p: Player, gameData: GameData): void {
  p.title = getClassTitle(gameData, p.classId, p.level, p.gender);
}

export function storedTitle(p: Player, gameData: GameData): string {
  return p.title ?? getClassTitle(gameData, p.classId, p.level, p.gender);
}
