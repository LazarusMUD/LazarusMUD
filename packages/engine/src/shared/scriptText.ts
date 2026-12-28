/**
 * The quest script language's pure text helpers, split out of quests/script.ts so that the browser client can read room and
 * quest scripts without bundling engine game code (SYS-platform-beta/automation-engine-deep-imports). This module imports
 * nothing; quests/script.ts re-exports it, and its citations stay with each function.
 */

/**
 * C `atol`, the host's MAJORBBS ordinal 77 export the DLL imports (`SYS-platform-beta/atol-int32-wrap-drift`): C-locale white
 * space, one `+` or `-`, then every digit into a 32-bit long with no overflow test, so it wraps mod 2^32 (the Borland C 4.5 RTL
 * module atol.cas in the build kit's CL.LIB: `mul cx` / `adc dx,cx` keep DX:AX only, no digit limit). The engine's one copy:
 * the commands' 16-bit reads take its low word. MBBSEmu's ATOL returns 0 past int32 and reads at most 11 digits (an oracle
 * gap, `SYS-platform-beta/mbbsemu-atol-wrap`).
 */
export function atol(s: string): number {
  const m = /^[ \t\n\r\f\v]*([+-]?)(\d+)/.exec(s);
  if (!m) return 0;
  let v = 0;
  for (const ch of m[2]) v = (Math.imul(v, 10) + (ch.charCodeAt(0) - 48)) | 0;
  return m[1] === "-" ? -v | 0 : v;
}

/** MBBS SAMETO(prefix, s): `s` starts with `prefix`, case-insensitive. */
export function sameto(prefix: string, s: string): boolean {
  return s.length >= prefix.length && s.slice(0, prefix.length).toLowerCase() === prefix;
}

/** The record texts of a block in part order (`_GET_TEXT_BLOCK(id, part)`, parts 0..49). */
export function blockParts(block: { text: string; partTexts?: string[] } | undefined): string[] {
  if (!block) return [];
  return (block.partTexts ?? [block.text]).slice(0, 50);
}

// ------------------------------------------------------------------------------------- _WILDCARD_MATCH

/** `(alternative, input)`, transcribed: `*` then a blank in the input skips a pattern word. */
function matchAlternative(pat: string, p: number, input: string): boolean {
  let s = 0;
  let star = false;
  const at = (i: number) => (i < pat.length ? pat[i] : "\0");
  const inp = (i: number) => (i < input.length ? input[i] : "\0");
  while (at(p) !== "\0" && at(p) !== "|" && inp(s) !== "\0") {
    if (at(p) === "*") {
      star = true;
      p++;
    } else if (!star || inp(s) !== " ") {
      if (at(p).toUpperCase() !== inp(s).toUpperCase()) return false;
      s++;
      p++;
    } else {
      while (at(p) !== "\0" && at(p) !== "|" && at(p) !== " ") p++;
      if (at(p) === " ") p++;
      s++;
    }
  }
  return inp(s) === "\0" && (star || at(p) === "\0" || at(p) === "|" || at(p) === "*");
}

/** `_WILDCARD_MATCH(pattern, input)`: any of up to 20 `|` alternatives. */
export function wildcardMatch(pattern: string, input: string): boolean {
  const starts = [0];
  for (let i = 0; i < pattern.length && starts.length < 20; i++) if (pattern[i] === "|") starts.push(i + 1);
  return starts.some((p) => matchAlternative(pattern, p, input));
}

/** The dispatch chain, in `SAMETO` order (DLL strings..0x362; `monsters` =). */
const OPS = [
  "price", "cast", "giveability", "addability", "teleport", "removeability", "nomonsters", "monsters",
  "needmonster", "summon", "message", "takeitem", "addexp", "giveitem", "hideitem", "checkability", "class",
  "race", "goodaligned", "evilaligned", "minlevel", "maxlevel", "checkitem", "failitem", "text", "roomtext",
  "roomitem", "failroomitem", "clearitem", "addevil", "testability", "failability", "remoteaction", "random",
  "adddelay", "testskill", "checkskill", "givecoins", "test_tournament", "checkspell", "flag", "learnspell",
] as const;
export type ScriptOp = (typeof OPS)[number];

/** The content kinds a script argument can name (each a game-model ContentKind; this module imports nothing). */
export type ScriptRefKind = "messages" | "spells" | "monsters" | "items" | "classes" | "races" | "textblocks" | "rooms";

/**
 * One id argument of an op: the `pos`-th ATOL read after the op word (after the skill word too, with `afterSkillWord`).
 * 0 or less is "none". `narrow` "i16": the interpreter reads it through int16 first, then tests > 0; "u16": it tests the
 * raw value > 0, then masks to 16 bits. `when`: only when argument `when[0]` reads `when[1]`. `mapPos`: a room id whose map
 * is that argument (either 0 = none). `playerMap`: a room NUMBER on the player's current map (not a fixed id: a target).
 */
export interface ScriptArg {
  pos: number;
  kind: ScriptRefKind;
  narrow?: "i16" | "u16";
  afterSkillWord?: boolean;
  when?: readonly [pos: number, value: number];
  mapPos?: number;
  playerMap?: boolean;
}

/**
 * The id arguments of every op, in one place (SYS-platform-beta/script-op-single-declaration; the citations per op are in
 * content/scriptRefs.ts's table, which reads this). Every op is listed: [] = no id argument (addexp, addevil, adddelay,
 * givecoins, test_tournament, flag, and the ability ops' arg 0, an ability id: an enum, not an indexed record).
 * `teleport_<area>` (a draw from fixed ranges, script.ts TELEPORT_AREAS) is a token form, not an argument.
 */
export const OP_ARGS: Readonly<Record<ScriptOp, readonly ScriptArg[]>> = {
  price: [{ pos: 1, kind: "messages" }],
  cast: [{ pos: 0, kind: "spells" }],
  giveability: [{ pos: 1, kind: "spells", narrow: "u16", when: [0, 0xa0] }], // ability 160 teaches its value as a spell
  addability: [],
  teleport: [{ pos: 0, kind: "rooms", mapPos: 1 }],
  removeability: [],
  nomonsters: [{ pos: 0, kind: "messages" }],
  monsters: [{ pos: 0, kind: "messages" }],
  needmonster: [{ pos: 0, kind: "monsters" }, { pos: 1, kind: "messages" }],
  summon: [{ pos: 0, kind: "monsters" }],
  message: [{ pos: 0, kind: "messages" }],
  takeitem: [{ pos: 0, kind: "items" }, { pos: 1, kind: "messages" }],
  addexp: [],
  giveitem: [{ pos: 0, kind: "items" }],
  hideitem: [{ pos: 0, kind: "items" }],
  checkability: [],
  class: [{ pos: 0, kind: "classes", narrow: "i16" }],
  race: [{ pos: 0, kind: "races", narrow: "i16" }],
  goodaligned: [{ pos: 1, kind: "messages" }],
  evilaligned: [{ pos: 1, kind: "messages" }],
  minlevel: [{ pos: 1, kind: "messages" }],
  maxlevel: [{ pos: 1, kind: "messages" }],
  checkitem: [{ pos: 0, kind: "items" }, { pos: 1, kind: "messages" }],
  failitem: [{ pos: 0, kind: "items" }, { pos: 1, kind: "messages" }],
  text: [{ pos: 0, kind: "textblocks" }],
  roomtext: [{ pos: 0, kind: "textblocks" }],
  roomitem: [{ pos: 0, kind: "items" }, { pos: 1, kind: "messages" }],
  failroomitem: [{ pos: 0, kind: "items" }, { pos: 1, kind: "messages" }],
  clearitem: [{ pos: 0, kind: "items" }, { pos: 1, kind: "messages" }],
  addevil: [],
  testability: [],
  failability: [{ pos: 1, kind: "messages" }],
  remoteaction: [{ pos: 0, kind: "rooms", playerMap: true }, { pos: 1, kind: "messages" }],
  random: [{ pos: 0, kind: "textblocks" }],
  adddelay: [],
  testskill: [{ pos: 1, kind: "textblocks", afterSkillWord: true }],
  checkskill: [{ pos: 1, kind: "messages", afterSkillWord: true, narrow: "i16" }],
  givecoins: [],
  test_tournament: [],
  checkspell: [{ pos: 0, kind: "spells" }, { pos: 1, kind: "textblocks" }],
  flag: [],
  learnspell: [{ pos: 0, kind: "spells", narrow: "i16" }],
};

/** The token's op, or null for an unknown token (silently skipped). */
export function opOf(token: string): ScriptOp | null {
  for (const op of OPS) if (sameto(op, token)) return op;
  return null;
}
