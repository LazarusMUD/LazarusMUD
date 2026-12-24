/** The no-target cast's display: `PRF` over raw argument words and `_DISPLAY_SPELL_SUCCESS` for one target, an area and a monster. Moved whole from commands/castNoTarget.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Player } from "../../types/player.js";
import type { GameData, SpellTemplate } from "../../types/templates.js";
import { givenName } from "../../player/names.js";
import { dllLine } from "../../originals/text.js";
import { s16 } from "../../util/int16.js";
import type { CastHost, Told } from "./shared.js";
import { spellColour, roomColour, lead, DARK_CYAN } from "./shared.js";

/** One printf argument word: a far pointer's offset word carries its string (`w` undefined = an unknown offset). */
export interface Word {
  w?: number;
  s?: string;
}
export const ptr = (off: number | undefined, s: string): Word[] => [{ w: off, s }, { w: 0 }];
export const int = (n: number): Word[] => [{ w: s16(n) }];
/** Far-pointer offsets the `%d` of a mismatched line prints: a player's name (tile seg:0000 + 0x1e), the "" at
 * DS (`local_14`), `_GET_DAMAGE_DESCRIPTOR`'s buffer. The spell name's (spell+2) is unknown. */
const NAME_OFF = 0x1e;
const EMPTY_OFF = 0x13e;
const DESC_OFF = 0x12;

/** MBBSEmu `FormatPrintf` (HostProcess/ExportedModules/ExportedModuleBase.cs): the conversion characters it knows. Any other character after the `%` and its
 * flags / width / precision / length leaves the conversion UNKNOWN: it is dropped whole (the `%`, the modifiers and the character; no argument consumed). */
const PRF_SPECIFIERS = "cdsefgGEoxXuiPN%";

/**
 * `PRF` over the raw argument words: `%s` takes a far pointer (two words), `%d` one word as int16. A line whose `%s`
 * meets a word that is not a pointer's offset, or that runs past the arguments, prints stack garbage: null.
 *
 * The scan is the host formatter's (MBBSEmu FormatPrintf; driven: the `cast-display-odd` key, SYS-spells/prf-odd-conversions): `%%` is a
 * `%`, `% ` is a `%` before the space, and `%` + flags (`-+ #0`) + width (`0-9*`) + precision (`.0-9*`) + length (`l`) + a character that is
 * not a printf conversion (`%'` of necro drain / banish 1219 and 2767, `%S` of messages 674 and 2598, `%!` of 3262) is dropped with the
 * characters it consumed and takes NO argument, so the later `%s` / `%d` of the line read the arguments the dropped one would have.
 */
export function prf(template: string, words: Word[]): string | null {
  let i = 0;
  let bad = false;
  let out = "";
  for (let at = 0; at < template.length; at++) {
    const ch = template[at];
    if (ch !== "%" || at + 1 >= template.length) {
      out += ch;
      continue;
    }
    const next = template[at + 1];
    if (next === " ") {
      out += "%"; // "% " : the % alone; the space is the next character
      continue;
    }
    if (next === "%") {
      out += "%";
      at++;
      continue;
    }
    let j = at + 1;
    while (j < template.length && "-+ #0".includes(template[j])) j++;
    while (j < template.length && "1234567890*".includes(template[j])) j++;
    while (j < template.length && ".1234567890*".includes(template[j])) j++;
    while (j < template.length && template[j] === "l") j++;
    const k = template[j];
    if (k === undefined || !PRF_SPECIFIERS.includes(k)) {
      at = j; // dropped: `%`, the modifiers and the character (the loop's own ++ moves past it)
      continue;
    }
    if ((k !== "s" && k !== "d") || j !== at + 1) {
      out += template.slice(at, j + 1); // a conversion the port does not model, or a modified %s / %d: kept as written
      at = j;
      continue;
    }
    const a = words[i];
    if (k === "s") {
      i += 2;
      if (a?.s === undefined) bad = true;
      out += a?.s ?? "";
    } else {
      i += 1;
      if (a?.w === undefined) bad = true;
      out += String(a?.w ?? "");
    }
    at = j;
  }
  return bad ? null : out;
}

/** The six display lines' PRF arguments. `p` = the target name, or "" for target types 3/9-13 (`local_14`). */
interface DisplayArgs {
  line1: Word[];
  line2: Word[];
  line3: Word[];
  m120line1: Word[];
  m120line2: Word[];
  m120line3: Word[];
}

/**
 * `_DISPLAY_SPELL_SUCCESS`'s argument lists (capstone, Ghidra dropped them): msgStyle bit 0 set
 * line 1 (P, value), line 2 (value), line 3 (P, `_GET_DAMAGE_DESCRIPTOR(value)` = "%d" of it); clear = line 1
 * (spell, P, value), line 2 (caster, spell, value), line 3 (caster, spell, P, descriptor). Ability 120's lines: 1 (P),
 * 2 (caster), 3 (caster, P), in both styles. P is the caller's name pointer, or DS "" when the spell's
 * target type (+0xc8) is 3 or 9-13. Bits other than 0 (0x20, 0x72) are not read.
 */
function displayArgs(spell: SpellTemplate, caster: string, target: string, value: number): DisplayArgs {
  const blank = [3, 9, 10, 11, 12, 13].includes(spell.target);
  const P = blank ? ptr(EMPTY_OFF, "") : ptr(NAME_OFF, target);
  const C = ptr(NAME_OFF, caster);
  const S = ptr(undefined, spell.name);
  const V = int(value);
  const D = ptr(DESC_OFF, String(s16(value)));
  const odd = (spell.msgStyle & 1) !== 0;
  return {
    line1: odd ? [...P, ...V] : [...S, ...P, ...V],
    line2: odd ? V : [...C, ...S, ...V],
    line3: odd ? [...P, ...D] : [...C, ...S, ...P, ...D],
    m120line1: P,
    m120line2: C,
    m120line3: [...C, ...P],
  };
}

/** `prf` for a line the port has already vetted (`displayGarbage`). */
const line = (template: string, words: Word[]): string => prf(template, words) ?? "";

/**
 * A line the display would print for this spell reads stack garbage (a `%s` on the value or past the arguments).
 * `others` = the target block's line 2s are shown too (type 13 on another player). Such a spell stays unported
 * (SYS-quests/script-cast-dormant).
 */
export function displayGarbage(gd: GameData, spell: SpellTemplate, others: boolean): boolean {
  const m = gd.messages.get(spell.castMsgB);
  const id120 = spell.abilities.find((a) => a.id === 120)?.value ?? 0;
  const m120 = id120 ? gd.messages.get(id120) : undefined;
  const a = displayArgs(spell, "x", "x", 0);
  const checks: [string | undefined, Word[]][] = [
    [m?.line1, a.line1],
    [m?.line3, a.line3],
    [m120?.line1, a.m120line1],
    [m120?.line3, a.m120line3],
  ];
  if (others) checks.push([m?.line2, a.line2], [m120?.line2, a.m120line2]);
  return checks.some(([t, w]) => !!t && prf(t, w) === null);
}

/**
 * `_DISPLAY_SPELL_SUCCESS` when the spell's castMsgB is 0: its three default lines (DS:0x12c
 * 0x13f, 0x152), in the spell-type colour (`colour`, the RECEIVER's palette is the
 * caller's problem). The caster block and the room line are once per cast (`told`); a target other than the caster gets its
 * own block each call; on oneself the target block is the bare colour. Lines are returned in send order.
 */
/**
 * The castMsgB-0 display through a CastHost: `displayDefaultLines` routed like `displaySpellSuccess` / `displayArea` (the caster block
 * with the prompt, the target's block with its prompt - the bare colour on oneself - and the room line excluding both).
 * Driven: the `_CAST_USER_TARGET` keys (castMsgB 0 records) incl. the `_CAST_NO_TARGET` hand-off (cast-user-target-b2 regime 10).
 */
function defaultDisplay(h: CastHost, told: Told, spell: SpellTemplate, t: Player, casterName: string, targetBlock = true, targetNameOverride?: string): void {
  const same = t === h.player;
  const gd = h.gameData;
  const id115 = spell.abilities.find((a) => a.id === 115)?.value ?? 0;
  const id120 = spell.abilities.find((a) => a.id === 120)?.value ?? 0;
  const m120 = id120 ? gd.messages.get(id120) : undefined;
  // an area spell (targets 3 and 9-13) names no target: "You cast X on." (`areaspell`, display_spell_success; the built-in lines too; F-264)
  const targetName = [3, 9, 10, 11, 12, 13].includes(spell.target) ? "" : (targetNameOverride ?? givenName(t)); // +0x1e, the given name (F-136)
  // ability 120's opens each of the three built-in lines too (display_spell_success: `startmsg`): its line 1 (target), 2 (caster), 3 (caster, target)
  const a120 = displayArgs(spell, casterName, targetName, 0);
  const lines = displayDefaultLines({
    told,
    colour: spellColour(spell, h.player),
    spellName: spell.name,
    casterName,
    targetName,
    casterUsr: 0,
    targetUsr: same ? 0 : 1,
    line115: id115 ? gd.messages.get(id115)?.line3 || undefined : undefined,
    start1: m120?.line1 ? line(m120.line1, a120.m120line1) : undefined,
    start2: m120?.line2 ? line(m120.line2, a120.m120line2) : undefined,
    start3: m120?.line3 ? line(m120.line3, a120.m120line3) : undefined,
  });
  for (const l of lines) {
    if (l.to === "caster") {
      h.send(l.text);
      h.prompt();
    } else if (l.to === "target") {
      if (!targetBlock) continue; // the -1 target: no target block
      if (same) {
        if (l.text === spellColour(spell, h.player)) h.bareColour?.(l.text);
        else h.send(l.text);
      } else {
        h.sendTo?.(t, l.text.replace(spellColour(spell, h.player), spellColour(spell, t)));
        h.promptTo?.(t);
      }
    } else if (h.sendToRoomExcept && (!same || targetBlock)) h.sendToRoomExcept(roomColour(spell) + l.text, t);
    else h.sendToRoom(roomColour(spell) + l.text);
  }
}

export function displayDefaultLines(a: {
  told: { caster: boolean; room: boolean };
  colour: string;
  spellName: string;
  casterName: string;
  targetName: string;
  casterUsr: number;
  targetUsr: number;
  /** Ability 115's message line 3: appended to the TARGET's block (on oneself it replaces the bare colour). */
  line115?: string;
  /** Ability 120's lines, already formatted: each opens its block (caster, target, room) on a line of its own; the target's only when the target is another player. */
  start1?: string;
  start2?: string;
  start3?: string;
}): { to: "caster" | "target" | "room"; text: string; prompt: boolean }[] {
  const out: { to: "caster" | "target" | "room"; text: string; prompt: boolean }[] = [];
  const lead = (start: string | undefined) => (start ? start + "\r" : "");
  if (!a.told.caster) {
    a.told.caster = true;
    out.push({ to: "caster", text: `${a.colour}${lead(a.start1)}You cast ${a.spellName} on ${a.targetName}.`, prompt: true });
  }
  if (a.casterUsr !== a.targetUsr) {
    out.push({ to: "target", text: `${a.colour}${lead(a.start2)}${a.casterName} cast ${a.spellName} on you.${a.line115 ? "\r" + a.line115 : ""}`, prompt: true });
  } else if (a.line115) out.push({ to: "target", text: `${a.colour}${a.line115}`, prompt: false });
  else out.push({ to: "target", text: a.colour, prompt: false });
  if (!a.told.room) {
    a.told.room = true;
    out.push({ to: "room", text: `${lead(a.start3)}${a.casterName} cast ${a.spellName} on ${a.targetName}.`, prompt: false });
  }
  return out;
}

/**
 * `_DISPLAY_SPELL_SUCCESS(casterUsr, targetUsr, spell, caster, targetName, value)` for a cast on
 * oneself: `target` false = the `-1` target (no target block). Lines from castMsgB (`spell+0xe7`); ability 120's
 * message leads the caster/room lines, ability 115's line 3 is the target's line. The `%` arguments: `displayArgs`
 * (F-180; driven over every castPorted spell, SYS-quests/script-cast-display-styles).
 */
export function displaySpellSuccess(h: CastHost, told: Told, spell: SpellTemplate, target: boolean, value: number, targetName?: string): void {
  const gd = h.gameData;
  const m = gd.messages.get(spell.castMsgB);
  const name = h.playerName();
  // a castMsgB the message table lacks takes the built-in lines as 0 does (`display_spell_success`, : `descmsg != NULL`; F-264)
  if (!m) return defaultDisplay(h, told, spell, h.player, name, target, targetName);
  const msgOf = (ability: number) => {
    const id = spell.abilities.find((a) => a.id === ability)?.value ?? 0;
    return id ? gd.messages.get(id) : undefined;
  };
  const m115 = msgOf(115);
  const m120 = msgOf(120);
  const a = displayArgs(spell, name, targetName ?? name, value);
  if (!told.caster && m.line1) {
    told.caster = true;
    const first = m120?.line1 ? [line(m120.line1, a.m120line1)] : [];
    [...first, line(m.line1, a.line1)].forEach((l, k) => h.send(k === 0 ? spellColour(spell, h.player) + l : l));
    h.prompt();
  }
  // The target block on oneself: the colour, then ability 115's line 3 (no prompt: target == caster).
  if (target) {
    if (m115?.line3) h.send(spellColour(spell, h.player) + m115.line3);
    else h.bareColour?.(spellColour(spell, h.player));
  }
  if (!told.room && m.line3) {
    told.room = true;
    const mark = roomColour(spell);
    h.sendToRoom(mark + [...(m120?.line3 ? [line(m120.line3, a.m120line3)] : []), line(m.line3, a.line3)].join("\r\n")); // one room tell
  }
}

/**
 * `_DISPLAY_SPELL_SUCCESS(casterUsr, targetUsr, ...)` for an area target type (13): the target name is "" in the
 * caster's and the room's lines (`local_14`). The caster block once (told 8), the target block per call, the room
 * line once (told 9) excluding the caster and THIS call's target. Driven: bigheal-313-* / duergar-582-* (msgStyle
 * 0; the bit-0 arguments follow the decompile, no type-13 spell has it).
 */
export function displayArea(h: CastHost, told: Told, spell: SpellTemplate, t: Player, value: number): void {
  const gd = h.gameData;
  const m = gd.messages.get(spell.castMsgB);
  if (!m) return defaultDisplay(h, told, spell, t, h.playerName());
  const msgOf = (ability: number) => {
    const id = spell.abilities.find((a) => a.id === ability)?.value ?? 0;
    return id ? gd.messages.get(id) : undefined;
  };
  const m115 = msgOf(115);
  const m120 = msgOf(120);
  const name = h.playerName();
  const a = displayArgs(spell, name, givenName(t), value); // +0x1e, the given name (F-136)
  if (!told.caster && m.line1) {
    told.caster = true;
    const first = m120?.line1 ? [line(m120.line1, a.m120line1)] : [];
    [...first, line(m.line1, a.line1)].forEach((l, k) => h.send(k === 0 ? spellColour(spell, h.player) + l : l));
    h.prompt();
  }
  if (t === h.player) {
    if (m115?.line3) h.send(spellColour(spell, h.player) + m115.line3);
    else h.bareColour?.(spellColour(spell, h.player));
  } else {
    const lines = [
      m120?.line2 ? line(m120.line2, a.m120line2) : "",
      m.line2 ? line(m.line2, a.line2) : "",
      m115?.line3 ?? "",
    ].filter((l) => l);
    // v15-attack-cue: an attack spell (types 0-2, castUserTarget's offensive set) lands on another player: its first line is their attack line
    const attackCue = spell.spellType === 0 || spell.spellType === 1 || spell.spellType === 2;
    if (lines.length) lines.forEach((l, k) => (k === 0 ? h.sendTo?.(t, spellColour(spell, t) + l, attackCue) : h.sendTo?.(t, l)));
    else h.bareColour?.(spellColour(spell, t), t);
    h.promptTo?.(t);
  }
  if (!told.room && m.line3) {
    told.room = true;
    const room = (l: string) => (h.sendToRoomExcept ? h.sendToRoomExcept(l, t) : h.sendToRoom(l));
    const mark = roomColour(spell);
    room(mark + [...(m120?.line3 ? [line(m120.line3, a.m120line3)] : []), line(m.line3, a.line3)].join("\r\n")); // one room tell
  }
}

/**
 * `_DISPLAY_SPELL_SUCCESS(usrnum, -1, spell, caster, monster name, value)` for a cast at a monster (`_CAST_MONSTER_TARGET`)
 * the caster block (ability 120's line 1 first, `colour` on the first line, then the prompt) and the room line 3, each once per cast
 * (`told`); target usrnum -1 = no target block. castMsgB 0 = the default lines' caster and room halves. Lines in send order; the room
 * lines carry no colour (the listener's slot mark is the caller's, `roomColour`). Driven: the cast-monster-target key (decode Q5).
 */
export function displayMonsterTargetLines(
  gd: GameData,
  told: Told,
  spell: SpellTemplate,
  casterName: string,
  monsterName: string,
  value: number,
  colour: string,
): { to: "caster" | "room"; text: string; prompt: boolean }[] {
  const m = gd.messages.get(spell.castMsgB);
  if (!m) {
    // an area spell (targets 3 and 9-13) names no target, a monster's name included: "You cast X on ." (`areaspell`, display_spell_success; F-264 did the player lines in `defaultDisplay`, F-311 this one)
    const targetName = [3, 9, 10, 11, 12, 13].includes(spell.target) ? "" : monsterName;
    const lines = displayDefaultLines({ told, colour, spellName: spell.name, casterName, targetName, casterUsr: 0, targetUsr: -1 });
    return lines.filter((l): l is { to: "caster" | "room"; text: string; prompt: boolean } => l.to !== "target");
  }
  const id120 = spell.abilities.find((a) => a.id === 120)?.value ?? 0;
  const m120 = id120 ? gd.messages.get(id120) : undefined;
  const a = displayArgs(spell, casterName, monsterName, value);
  const out: { to: "caster" | "room"; text: string; prompt: boolean }[] = [];
  // one tell per block: ability 120's line rides in the same PRF as the spell's own (a second room tell would redraw the prompt)
  if (!told.caster && m.line1) {
    told.caster = true;
    const first = m120?.line1 ? [line(m120.line1, a.m120line1)] : [];
    out.push({ to: "caster", text: colour + [...first, line(m.line1, a.line1)].join("\r\n"), prompt: true });
  }
  if (!told.room && m.line3) {
    told.room = true;
    const first = m120?.line3 ? [line(m120.line3, a.m120line3)] : [];
    out.push({ to: "room", text: [...first, line(m.line3, a.line3)].join("\r\n"), prompt: false });
  }
  return out;
}

/** + the caster's prompt, unless the caster block has been shown (told 8). */
export function castFails(h: CastHost, told: Told, spell: SpellTemplate): void {
  if (told.caster) return;
  h.send(`${DARK_CYAN}${dllLine("1170:1aa", spell.name)}`);
  h.prompt();
}
