import { type CommandWords, HANDLER_CODES } from "../shared/commandTable.js";
import { XP_MODIFIER_STEPS, type FactTables } from "./factTables.js";

/**
 * The example world's own game-fact tables (O75; main's answer Q1): same shapes as a vanilla world's, original values for
 * its classes (worlds/example/classes.json: 1 Delver, 2 Lampwright, 3 Warden) and its short level span. Not the original game's
 * numbers: factTables.test.ts proves no table here is byte-equal to the DLL's data.
 */
export function exampleWorldTables(): FactTables {
  return {
    // A smooth curve: each level costs 1.50x the last at level 3, easing by 0.02 a level to 1.04x at level 26.
    xp_modifiers: Array.from({ length: XP_MODIFIER_STEPS }, (_, i) => [150 - 2 * i, 100] as const),
    level_gated_abilities: [
      { abilityId: 32, floors: [{ classId: 1, minLevel: 12 }, { classId: 3, minLevel: 14 }] }, // smash: Delver, Warden
      { abilityId: 186, floors: [{ classId: 3, minLevel: 15 }] }, // perfect stealth: Warden
      { abilityId: 187, floors: [{ classId: 2, minLevel: 10 }, { classId: 3, minLevel: 13 }] }, // meditate: Lampwright, Warden
    ],
    // A downed character may still look around, check itself and its pack, see who is on, ask for help, whisper and save.
    downed_commands: [0x0c, 0x0d, 0x0e, 0x11, 0x12, 0x13, 0x29, 0x3a, 0x6a].map((code) => ({ code, runs: true })),
    command_words: exampleCommandWords(),
    // The example world's own words for magic and armour kinds wait on the owner's pick (SYS-platform-beta/example-world-first-hour-words).
    names: {},
  };
}

/** The usual one- and two-letter compass abbreviations, by movement code (0 north .. 9 down). */
const COMPASS_SHORT = ["N", "S", "E", "W", "NE", "NW", "SE", "SW", "U", "D"];

/**
 * Short forms the generic rule leaves ambiguous that the example world gives a winner (its words are our own content;
 * row SYS-platform-beta/example-world-short-commands lists them): `i` inventory, `l` look, `a` attack, `st` status.
 */
const NAMED_WINNERS: Readonly<Record<string, string>> = { I: "INVENTORY", L: "LOOK", A: "ATTACK", ST: "STATUS" };

/**
 * The example world's command words (owner s795, main s795b rule (b)): each command by its plain name, every leading part
 * of a name that names exactly one command (`exp` is EXPERIENCE; `st` names STATUS, STATLINE, STOCK and STASH, so it is
 * not one), the usual compass abbreviations, and the named winners above. No parser quirks: those are a vanilla world's,
 * which takes its whole table from its own DLL.
 */
export function exampleCommandWords(): CommandWords[] {
  const byCode = new Map<number, Set<string>>();
  const add = (code: number, w: string): void => {
    if (!byCode.has(code)) byCode.set(code, new Set());
    byCode.get(code)!.add(w);
  };
  const names = Object.entries(HANDLER_CODES);
  for (const [name, code] of names) add(code, name);
  const taken = new Set(names.map(([n]) => n));
  COMPASS_SHORT.forEach((w, code) => { add(code, w); taken.add(w); });
  for (const [w, name] of Object.entries(NAMED_WINNERS)) { add(HANDLER_CODES[name]!, w); taken.add(w); }
  const codesOf = new Map<string, Set<number>>();
  for (const [name, code] of names) {
    for (let n = 1; n < name.length; n++) {
      const p = name.slice(0, n);
      if (!codesOf.has(p)) codesOf.set(p, new Set());
      codesOf.get(p)!.add(code);
    }
  }
  for (const [p, codes] of codesOf) if (codes.size === 1 && !taken.has(p)) add([...codes][0]!, p);
  return [...byCode].sort((a, b) => a[0] - b[0]).map(([code, words]) => ({
    code,
    spellings: [...words].sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)),
  }));
}
