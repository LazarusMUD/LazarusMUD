/** The lines a monster's spell cast shows: `_MONSTER_DISPLAY_SPELL_SUCCESS`'s block, the single-target and area formats and the knock-down line. Moved whole from combat/monsterHitSpell.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Player } from "../../types/player.js";
import type { GameData, SpellTemplate } from "../../types/templates.js";
import { givenName } from "../../player/names.js";
import { dll, dllf, dllLine } from "../../originals/text.js";
import type { MonsterHitSpellOutcome } from "./types.js";
const ABILITY_CAST_MESSAGE = 115; // 0x73 — msg id: line1 wear-off, line3 victim success text
const ABILITY_EXTRA_MESSAGE = 120; // 0x78 — msg id: line2 victim / line3 room, printed first

/** 's line: the whole room, the fallen player included (3rd person), white on red with a bell. */
export function knockDownLine(p: Pick<Player, "name">): string {
  return `\x1b[0;37m\x1b[41m${dllf("1160:2c7b", givenName(p))}\x07\x1b[40m`;
}

const RED = "\x1b[1;31m"; // — success text
const CYAN = "\x1b[0;36m"; // — resisted text
const RESET = "\x1b[0m";

/** The DLL's sprintf for message-table text: `%s` / `%d` consume the next argument, `%%` is a percent. */
function sprintf(fmt: string, args: (string | number)[]): string {
  let i = 0;
  return fmt.replace(/%([sd%])/g, (_m, c: string) => (c === "%" ? "%" : String(args[i++] ?? "")));
}
const upper = (s: string): string => (s.length > 0 ? s[0].toUpperCase() + s.slice(1) : s);

/** One `_MONSTER_DISPLAY_SPELL_SUCCESS` call's text; see `formatMonsterHitSpell`. */
function successBlock(
  gameData: GameData,
  spell: SpellTemplate,
  power: number,
  monsterName: string,
  name: string,
): { toUser: string[]; toRoom: string[] } {
  const msgOf = (abilityId: number) => {
    const id = spell.abilities.find((a) => a.id === abilityId)?.value ?? 0;
    return id !== 0 ? gameData.messages.get(id) : undefined;
  };
  const cast = spell.castMsgB !== 0 ? gameData.messages.get(spell.castMsgB) : undefined;
  const line2 = cast ? cast.line2 : dll("1140:493"); // the DLL's default line (no CR: this sprintf, not formatC)
  const line3 = cast ? cast.line3 : dll("1140:4a6");
  const extra = msgOf(ABILITY_EXTRA_MESSAGE);
  const wear = msgOf(ABILITY_CAST_MESSAGE);
  const odd = (spell.msgStyle & 1) !== 0;
  const toUser: string[] = [];
  const toRoom: string[] = [];
  const push = (dst: string[], l: string | undefined): void => {
    if (l) dst.push(`${RED}${l}${RESET}`);
  };
  push(toUser, extra && sprintf(extra.line2, [monsterName]));
  push(toUser, upper(sprintf(line2, odd ? [power] : [monsterName, spell.name, power])));
  push(toUser, wear?.line3);
  push(toRoom, extra && sprintf(extra.line3, [monsterName, name]));
  push(toRoom, upper(sprintf(line3, odd ? [name, String(power)] : [monsterName, spell.name, name, String(power)])));
  return { toUser, toRoom };
}

/**
 * An area cast's text: one `_MONSTER_DISPLAY_SPELL_SUCCESS` per landed target, in order — `toUser` goes to that
 * target, `toRoom` to everyone else in the room (the DLL's `_TELL_USER` / `_TELL_ROOM` pair per call).
 */
export function formatMonsterAreaHitSpell(
  gameData: GameData,
  outcome: MonsterHitSpellOutcome,
  monsterName: string,
): { recipient: Player | null; toUser: string[]; toRoom: string[]; knockDown?: boolean }[] {
  const spell = gameData.spells.get(outcome.spellId);
  if (!spell || !outcome.area) return [];
  return outcome.area.displays.map((d) => {
    const player = d.player;
    if (d.roomName !== undefined || d.silent || !player) {
      // `monster_display_spell_success(-1, ...)`: the room line alone, told to everyone (no exception), then what it made
      const lines = [...(d.silent ? [] : successBlock(gameData, spell, d.power, monsterName, d.roomName ?? "").toRoom), ...(d.tail ?? [])];
      return { recipient: null, toUser: lines, toRoom: lines };
    }
    return {
      recipient: player,
      ...(d.wearOff
        ? { toUser: [d.wearOff], toRoom: [] }
        : d.knockDown // the whole room, that player included
          ? { toUser: [knockDownLine(player)], toRoom: [knockDownLine(player)], knockDown: true }
          : successBlock(gameData, spell, d.power, monsterName, givenName(player))),
    };
  });
}

export interface MonsterHitSpellText {
  /** Lines for the victim, in print order. */
  toUser: string[];
  /** Lines for the rest of the room. */
  toRoom: string[];
  /** The same text per display call: the DLL tells the victim, then the room, for each one. */
  /** `script`: an ability-148 text block's lines (told to the victim's own room); the rest tell the caster's room. */
  /** `roomTell`: a Summon Creature's "everyone" display and its arrival text, ONE `_TELL_ROOM` to the caster's room with no exception (no
   *  `tell_user`): the victim reads it only standing there, so a deleted character's wiped slot (room 0) never does (driven:
   *  attack-cast.json m215-energy1500-lives{0,1}-summon-*, SYS-monster-ai/deleted-victim-summon-display). */
  blocks: { toUser: string[]; toRoom: string[]; script?: boolean; roomTell?: boolean }[];
}

/**
 * `_MONSTER_DISPLAY_SPELL_SUCCESS` per display call, or the `_MONSTER_CAST` 0x517/0x536 resisted
 * text. Victim: [msg120.line2(monster)], upper(castMsg.line2), [msg115.line3]; room: [msg120.line3(monster,
 * victim)], upper(castMsg.line3). The main lines' arguments depend on msgStyle bit 0 — odd: victim (power),
 * room (victim, power); even: victim (monster, spell, power), room (monster, spell, victim, power). An empty
 * line prints nothing. Every block sits behind the red prefix.
 */
export function formatMonsterHitSpell(
  gameData: GameData,
  outcome: MonsterHitSpellOutcome,
  monsterName: string,
  player: Pick<Player, "name">,
): MonsterHitSpellText {
  const spell = gameData.spells.get(outcome.spellId);
  const name = givenName(player);
  if (!spell) return { toUser: [], toRoom: [], blocks: [] };
  if (outcome.self) {
    // `monster_display_spell_success(-1,...)`: no player is the target, so the room line is the whole
    // text and `tell_room` has no exception: the fighter reads it as everyone else does.
    // then the text of what the cast made (the summons' arrival lines and their own creation casts), in order
    const lines = [...successBlock(gameData, spell, outcome.self.value, monsterName, "itself").toRoom, ...outcome.self.after];
    const block = { toUser: lines, toRoom: lines };
    return { ...block, blocks: [block] };
  }
  if (outcome.kind === "resisted") {
    const block = {
      toUser: [`${CYAN}${dllLine("1140:517", monsterName, spell.name)}${RESET}`],
      toRoom: [`${CYAN}${name} resisted ${monsterName}'s cast of ${spell.name}.${RESET}`],
    };
    return { ...block, blocks: [block] };
  }
  if (outcome.kind === "missed") {
    // behind the cyan prefix (`_MONSTER_CAST` 24123-24131).
    const block = {
      toUser: [`${CYAN}${dllLine("1140:554", monsterName, spell.name)}${RESET}`],
      toRoom: [`${CYAN}${dllLine("1140:585", monsterName, spell.name, name)}${RESET}`],
    };
    return { ...block, blocks: [block] };
  }
  const blocks: MonsterHitSpellText["blocks"] = outcome.displays.map((power) => successBlock(gameData, spell, power, monsterName, name));
  // Ability 148's script lines print where the walk was (before the display at `at`).
  for (const r of [...(outcome.scripts ?? [])].reverse()) blocks.splice(r.at, 0, { toUser: r.toUser, toRoom: r.toRoom, script: true });
  // A single-target Summon Creature's no-player display (target "everyone"), told to everyone, then what it made
  for (const r of [...(outcome.roomDisplays ?? [])].reverse()) {
    const lines = [...(r.silent ? [] : successBlock(gameData, spell, r.power, monsterName, r.name).toRoom), ...r.tail];
    blocks.splice(r.at, 0, { toUser: lines, toRoom: lines, roomTell: true });
  }
  // Ability 73's terminations print after the display that preceded them (victim only, yellow).
  for (const t of [...(outcome.terminations ?? [])].reverse()) {
    if (t.wearOff) blocks.splice(t.afterDisplays, 0, { toUser: [t.wearOff], toRoom: [] });
  }
  return { toUser: blocks.flatMap((b) => b.toUser), toRoom: blocks.flatMap((b) => b.toRoom), blocks };
}
