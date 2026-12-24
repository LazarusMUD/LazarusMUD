/**
 * The command surface: which typed word is which command (O75 G3b).
 *
 * The words are game content, so they are not in this code. A vanilla world's come from its own WCCMMUD.DLL: every
 * spelling `_PARSE_COMMAND` accepts, walked from the parser's code (originals/commandTrie.ts, proven equal to the
 * 97,908-word driven sweep), installed as the `command_words` fact table (originals/factTables.ts); the example world
 * has its own (originals/exampleTables.ts). The browser client gets the running world's words in the login set.
 *
 * What lives here is wiring: the command code each engine handler answers (`HANDLER_CODES`, the codes being
 * `_HANDLE_COMMANDS`' indices), the codes the engine runs nothing for (`UNBUILT_COMMAND_CODES`), and the parse itself
 * (`buildCommandParser`), which reads a world's words the way the trie does. This module imports nothing from the engine,
 * so the browser client can use it (SYS-platform-beta/automation-engine-deep-imports).
 */

/** One command code and every word the parser takes for it (a world's `command_words` table row). */
export interface CommandWords {
  code: number;
  /** Whole-word spellings, uppercase, shortest first, then alphabetical. */
  spellings: string[];
  /** Leading characters that commit to the code with the rest of the token attached (no end-of-word test). */
  prefixForms?: string[];
  /**
   * A stem the parser accepts only with exactly `count` more characters, whatever they are: a leaf that tests the word's
   * end past the characters it compared (1.11p: `BORROW` + 2, its leaf tests [8]). With fewer, the test reads past the
   * terminator, into the rest of the typed line (`buildCommandParser`).
   */
  anyAfter?: { stem: string; count: number }[];
}

/**
 * The command code each engine handler answers, by the name it registers under (CommandDispatcher.register). Several
 * names share a code where the engine registers one handler twice (BUY/ORDER 0x25, WHO/SCAN 0x3a). A world's words reach
 * a handler only through its code.
 */
export const HANDLER_CODES: Readonly<Record<string, number>> = {
  NORTH: 0x00, SOUTH: 0x01, EAST: 0x02, WEST: 0x03, NORTHEAST: 0x04, NORTHWEST: 0x05, SOUTHEAST: 0x06, SOUTHWEST: 0x07,
  UP: 0x08, DOWN: 0x09, ATTACK: 0x0b, HELP: 0x0c, SAVE: 0x0d, LOOK: 0x0e, MAP: 0x10, STATUS: 0x11, HEALTH: 0x12,
  INVENTORY: 0x13, SPELLS: 0x14, LIGHT: 0x15, USE: 0x16, KEYS: 0x17, EAT: 0x18, DRINK: 0x19, GET: 0x1a, DROP: 0x1b,
  TRACK: 0x1c, CAST: 0x1f, GIVE: 0x20, ROB: 0x23, LIST: 0x24, BUY: 0x25, ORDER: 0x25, SELL: 0x26, WHISPER: 0x29,
  JOIN: 0x2a, BROADCAST: 0x2b, SUICIDE: 0x2c, READY: 0x2d, WEAR: 0x2e, UNREADY: 0x2f, FOLLOW: 0x30, REROLL: 0x31,
  TOPTEN: 0x33, QUIET: 0x34, VERBOSE: 0x35, LEAVE: 0x38, TALK: 0x39, SCAN: 0x3a, WHO: 0x3a, STOCK: 0x3b, SMASH: 0x3c,
  BACKSTAB: 0x3e, SNEAK: 0x40, HIDE: 0x41, PICKLOCK: 0x42, SEARCH: 0x43, DISARM: 0x44, REMOVE: 0x45, REST: 0x46,
  BRIEF: 0x47, EXITS: 0x49, STATLINE: 0x4a, PROFILE: 0x4b, DEPOSIT: 0x4c, WITHDRAW: 0x4d, BANKBOOK: 0x50, OPEN: 0x51,
  CLOSE: 0x52, BREAK: 0x53, AID: 0x54, DRAG: 0x55, BASH: 0x58, KICK: 0x5a, EQUIP: 0x5b, INVITE: 0x5c, UNINVITE: 0x5d,
  BACKRANK: 0x5e, FRONTRANK: 0x5f, STASH: 0x60, PUNCH: 0x61, ARM: 0x62, WIELD: 0x63, TRAIN: 0x64, PARTY: 0x65,
  PAGE: 0x66, LOCK: 0x67, SET: 0x68, JUMPKICK: 0x69, EXPERIENCE: 0x6a, POWERS: 0x6b, INVOKE: 0x6c, READ: 0x6e,
  CREATE: 0x70, FEEDBACK: 0x71, BROADGANG: 0x72, ASK: 0x73, GREET: 0x74, DISBAND: 0x75, FORGIVE: 0x77, MIDRANK: 0x78,
  QUIT: 0x79, SHARE: 0x7a, WEALTH: 0x7b, ACTION: 0x7c, DIRECT: 0x7d, GOSSIP: 0x7e, APPRAISE: 0x7f, AUCTION: 0x80,
  PURGE: 0x81, GLOBAL: 0x82, FORGET: 0x83, PROMOTE: 0x84, DEMOTE: 0x85, UNSTOCK: 0x86, MARKUP: 0x87, MEDITATE: 0x88,
  VERSION: 0x89,
};

/**
 * Codes `_PARSE_COMMAND` yields that no engine handler answers (F-107). An absence from `HANDLER_CODES` is ambiguous
 * (wrong wiring, or not built); this list says which. Nothing here changes behaviour: a typed word with no handler falls to
 * speech, which is what vanilla does for the inert ones, and `_HANDLE_COMMANDS`' per-index gates (the mortally-wounded
 * filter, downedGate.ts) still apply by code. Deleting a row is how a command is claimed.
 */
export const UNBUILT_COMMAND_CODES: ReadonlyArray<{ code: number; name: string; why: string }> = [
  // Inert in vanilla: the parser yields the index, `_HANDLE_COMMANDS` has no case for it, so the line falls to the unknown
  // path. Building one would make the engine do something the real game does not.
  { code: 0x21, name: "THROW", why: "inert: no case in _HANDLE_COMMANDS" },
  { code: 0x22, name: "FIRE", why: "inert: no case in _HANDLE_COMMANDS" },
  { code: 0x27, name: "DONATE", why: "inert: no case in _HANDLE_COMMANDS" },
  { code: 0x28, name: "PLAY", why: "inert: no case in _HANDLE_COMMANDS" },
  { code: 0x37, name: "TAKE", why: "inert: no case in _HANDLE_COMMANDS (not a synonym of GET)" },
  { code: 0x48, name: "TEXT", why: "inert: no case in _HANDLE_COMMANDS" },
  { code: 0x59, name: "DEFEND", why: "inert: no case in _HANDLE_COMMANDS" },
  { code: 0x6f, name: "DISMISS", why: "inert: no case in _HANDLE_COMMANDS" },
  { code: 0x76, name: "RESEARCH", why: "inert: no case in _HANDLE_COMMANDS" },
  // Dispatched in vanilla, not built here.
  { code: 0x1d, name: "TAME", why: "_CMD_TAME is a stub in vanilla (bugs-and-exploits.md): do not build" },
  { code: 0x32, name: "IDENTITY", why: "dispatches, but the oracle shows every spelling falls to speech in this module" },
  { code: 0x3d, name: "KILLBLOW", why: "_CMD_KILLBLOW is a stub returning 0: the oracle answers `You say \"kill\"`. Do not build" },
  { code: 0x4e, name: "BORROW", why: "bank loans: adjacent shop/bank system deferred (F-104)" },
  { code: 0x4f, name: "REPAY", why: "bank loans: adjacent shop/bank system deferred (F-104)" },
  // Built in vanilla, no engine handler yet: each is a command in the manifest's command coverage (harness/manifest/commands.ts).
  { code: 0x0f, name: "SOUND", why: "manifest command coverage" },
  { code: 0x1e, name: "MESMERIZE", why: "manifest command coverage" },
  { code: 0x36, name: "SHOOT", why: "manifest command coverage" },
  { code: 0x3f, name: "GUARD", why: "manifest command coverage" },
  { code: 0x56, name: "AUTOCOMBAT", why: "manifest command coverage" },
  { code: 0x57, name: "SYSOP", why: "manifest command coverage" },
  { code: 0x6d, name: "HUNT", why: "manifest command coverage" },
];

/** What a typed line's first word parses to. `prefix` is set when a prefix form matched: the rest of the token stays attached. */
export interface ParsedCommand {
  code: number;
  prefix?: string;
}

export type CommandParser = (word: string, rest?: string) => ParsedCommand | undefined;

/**
 * The parse of a world's command words, as the trie reads a word (case-insensitive): a whole spelling, else a prefix form
 * (the word starts with it; the longest wins), else a stem + exactly `count` characters. A stem with fewer extra
 * characters (but at least one) makes the leaf's end test read past the word's terminator, into the host's INPUT: it is
 * zeroed per line and parsin turns spaces into NULs, so the byte there is the typed line's (`rest` is the line after the
 * word, starting at the separator). The word is accepted when that byte is a NUL: the line ends, or a space is there
 * (1.11p: `borrowx` and `borrowx  zzz` are BORROW, `borrowx zzz` is no command; driven, SYS-command-parsing/borrow-one-char).
 */
export function buildCommandParser(words: readonly CommandWords[]): CommandParser {
  const exact = new Map<string, number>();
  const prefixes: [string, number][] = [];
  const stems: { stem: string; count: number; code: number }[] = [];
  for (const e of words) {
    for (const s of e.spellings) exact.set(s, e.code);
    for (const p of e.prefixForms ?? []) prefixes.push([p, e.code]);
    for (const a of e.anyAfter ?? []) stems.push({ ...a, code: e.code });
  }
  prefixes.sort((a, b) => b[0].length - a[0].length);
  return (word, rest = "") => {
    const w = word.toUpperCase();
    const hit = exact.get(w);
    if (hit !== undefined) return { code: hit };
    for (const [p, code] of prefixes) if (w.startsWith(p)) return { code, prefix: p };
    for (const s of stems) {
      if (!w.startsWith(s.stem) || w.length <= s.stem.length || w.length > s.stem.length + s.count) continue;
      if (w.length === s.stem.length + s.count) return { code: s.code };
      const past = rest[s.stem.length + s.count - w.length];
      if (past === undefined || /\s/.test(past)) return { code: s.code };
    }
    return undefined;
  };
}

/** Every whole spelling of a world's words (lowercase) -> its code. */
export function spellingCodes(words: readonly CommandWords[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of words) for (const s of e.spellings) m.set(s.toLowerCase(), e.code);
  return m;
}

/** The command name of every code the engine knows: its handler's (`HANDLER_NAME_OF_CODE`) or its unbuilt row's. */
export const COMMAND_NAME_OF_CODE: ReadonlyMap<number, string> = (() => {
  const m = new Map<number, string>();
  for (const [name, code] of Object.entries(HANDLER_CODES)) if (!m.has(code)) m.set(code, name);
  for (const r of UNBUILT_COMMAND_CODES) m.set(r.code, r.name);
  return m;
})();

/** The handler name each code runs, from `HANDLER_CODES` (the first name listed for a shared code). */
export const HANDLER_NAME_OF_CODE: ReadonlyMap<number, string> = (() => {
  const m = new Map<number, string>();
  for (const [name, code] of Object.entries(HANDLER_CODES)) if (!m.has(code)) m.set(code, name);
  return m;
})();
