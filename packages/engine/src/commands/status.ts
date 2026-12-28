import { CastingType } from "../types/common.js";
import type { CommandHandler } from "./dispatch.js";
import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { armourRatingSums, userAbilityMap } from "../player/stats.js";
import { hasAbility } from "../player/abilities.js";
import { xpPair, xpPairText } from "../player/xpPair.js";
import { dllLine } from "../originals/text.js";
import type { StatSheetMessage, UpSpell } from "@lazarus/protocol/messages";
import { ABL_MANA } from "@lazarus/game-model";


const G = "\x1b[32m";
const BG = "\x1b[0;32m";
const C = "\x1b[36m";
const CY = "\x1b[0;36m";
const BR = "\x1b[1;31m";
const RST = "\x1b[0;37;40m";

/** Which magic line `st` prints, by the class's magery: none = Traps only; the four spellcasting kinds = Mana and Spellcasting; Kai. */
export type StatusMagic = "none" | "mana" | "kai";

/**
 * Every value `st` prints (`_SHOW_STATUS`), read off the player at display time, before any printing: the Pack's numbers compare two
 * of these. Stats are copied, so a view never moves with the player afterwards.
 */
export interface StatusView {
  name: string;
  race: string;
  cls: string;
  lives: number;
  cp: number;
  exp: string;
  level: number;
  hp: number;
  maxHp: number;
  ac: number;
  dr: number;
  magic: StatusMagic;
  hasMana: boolean;
  sp: number;
  maxSp: number;
  spellcasting: number;
  perception: number;
  stealth: number;
  thievery: number;
  traps: number;
  picklocks: number;
  tracking: number;
  martialArts: number;
  magicRes: number;
  stats: Player["stats"];
  naturalStats: Player["naturalStats"];
  poisoned: boolean;
  rank: "front" | "back" | null;
  spellLines: string[];
}

export function statusView(p: Player, gameData: GameData): StatusView {
  const race = gameData.races.get(p.raceId);
  const cls = gameData.classes.get(p.classId);
  // DLL _SHOW_STATUS prints `_GET_ARMOUR_RATING` as ac/10, dr/10 (C int division) —
  // AC clamped at 0, both sums held in tenths (player/stats.ts armourRatingSums).
  // Read at display time (-> get_user_ability_value): a held quest grant of 2 / 7 / 10 shows at once (SYS-rest-meditate/derived-refresh-window).
  const rating = race && cls ? armourRatingSums(p, userAbilityMap(p, race, cls, gameData), gameData) : { acSum: p.armorClass, dr: p.absorption };
  // The magic line by the class's magery. The marker before the pool is a red "*" then cyan, or a cyan blank: `user_has_ability(ABL_MANA = 69)`
  // on both the Mana and the Kai line (show_status), presence from any source (spell slot test included, F-266).
  const ct = cls?.castingType ?? 0;
  const magic: StatusMagic = ct === CastingType.Kai ? "kai" : ct >= CastingType.IntPrimary && ct <= CastingType.ChrPrimary ? "mana" : "none";
  return {
    name: p.name,
    race: race?.name ?? "Unknown",
    cls: cls?.name ?? "Unknown",
    lives: p.lives,
    cp: p.statPointsRemaining,
    exp: xpPairText(xpPair(p)),
    level: p.level,
    hp: p.hp,
    maxHp: p.maxHp,
    ac: Math.trunc(Math.max(0, rating.acSum) / 10),
    dr: Math.trunc(rating.dr / 10),
    magic,
    hasMana: race !== undefined && cls !== undefined && hasAbility(userAbilityMap(p, race, cls, gameData), ABL_MANA),
    sp: p.sp,
    maxSp: p.maxSp,
    // "Spellcasting" is the 0x5f9 stat (p.spellcasting), NOT MagicRes (F-010).
    spellcasting: p.spellcasting,
    perception: p.perception,
    stealth: p.stealth,
    thievery: p.thievery,
    traps: p.traps,
    picklocks: p.picklocks,
    tracking: p.tracking,
    martialArts: p.martialArts,
    magicRes: p.spellAccuracy,
    stats: { ...p.stats },
    naturalStats: { ...p.naturalStats },
    // `_SHOW_STATUS` after the stat block (driven: rank_status.json): poisoned while player +0xbe > 0; the party
    // rank line for rank 1 (front) / 2 (back) and nothing for the others (`+0x69e` is read nowhere else on this screen).
    poisoned: (p.poison ?? 0) > 0,
    rank: p.partyRank === 1 ? "front" : p.partyRank === 2 ? "back" : null,
    spellLines: statusSpellLines(p, gameData),
  };
}

/** The `st` sheet for a view, byte for byte as `_SHOW_STATUS` prints it. */
export function renderStatus(v: StatusView): string {
  // Vanilla: 57 chars wide. Labels = green, values = cyan. Buffed stats = bright red + *.
  // The right column is `%5d` in every row (DS, `_SHOW_STATUS`); live 2026-10-22 (hprstmp) confirmed the width.
  // Capture source: capture-2026-05-17-16-48-26 lines 1103-1111.
  //
  // Col layout (0-indexed):
  //   0-17:  left column (Name/Race/Class/Hits/Spell/Stats)
  //   18-38: middle column (Exp/Level/AC/regen/Stats)
  //   39-56: right column (Lives-CP/Perception/Stealth/Thievery/Traps/Picklocks/Tracking/etc)

  // Every line is one `prf` of `show_status`, its widths as printf gives them: `%-29.29s` cuts the
  // name, `%-5d` pads a CP / max HP / stat on the right, a stat's marker column is a blank or a red "*" (value != base),
  // and the "no magic" Traps line puts its 39 blanks ahead of the green. No leading blank line: the sheet starts with
  // ANSI_CLRLINE + ANSI_RESET (live s178 hwarorc: "st", then "Name: ..." with "5/100  "). Driven: downedTable.json D-st..D-status.
  const mark = (current: number, natural: number) => (current !== natural ? `${BR}*` : `${C} `);
  const lines: string[] = [];

  lines.push(dllLine("1160:6e3", G, C, v.name, G, C, v.lives, v.cp));
  lines.push(dllLine("1160:723", G, C, v.race, G, C, v.exp, G, C, v.perception));
  lines.push(dllLine("1160:75e", G, C, v.cls, G, C, v.level, G, C, v.stealth));
  lines.push(dllLine("1160:7a0", G, C, v.hp, v.maxHp, G, C, v.ac, v.dr, G, C, v.thievery));

  // F-025 the marker.
  const manaMark = v.hasMana ? `${BR}*${CY}` : `${C} `;
  if (v.magic === "kai") lines.push(dllLine("1160:89e", G, manaMark, v.sp, v.maxSp, G, C, v.traps));
  else if (v.magic === "mana") lines.push(dllLine("1160:821", G, manaMark, v.sp, v.maxSp, G, C, v.spellcasting, G, C, v.traps));
  else lines.push(dllLine("1160:7e4", G, C, v.traps));
  lines.push(dllLine("1160:8dc", G, C, v.picklocks));

  const st = v.stats;
  const nat = v.naturalStats;
  lines.push(dllLine("1160:919", G, mark(st.str, nat.str), st.str, BG, mark(st.agi, nat.agi), st.agi, BG, C, v.tracking));
  lines.push(dllLine("1160:985", G, mark(st.int, nat.int), st.int, BG, mark(st.hea, nat.hea), st.hea, BG, C, v.martialArts));
  lines.push(dllLine("1160:9c6", G, mark(st.wil, nat.wil), st.wil, BG, mark(st.chr, nat.chr), st.chr, BG, C, v.magicRes));

  // line (bold red), the colour reset, the rank line, then, slot by slot, each active spell's
  // (ability 115): the message's third line when it has one (show_status; driven: strings/status-spells.json).
  // The sysop-debug form (names with value and rounds) needs uflags.debug, set only by SYSOP DEBUG: admin output, closed
  // under ADR-0021 (SYS-status-displays/status-debug-spells, fidelity-scope-audit.md).
  const under = underSheet(v);
  if (under.poison) lines.push(under.poison);
  return lines.join("\n") + (under.after.length ? `\n${RST}${under.after.join("\n")}` : RST);
}

/** What `st` prints under the stat block: the poisoned line (before the colour reset), then the rank line and the spells' lines. */
function underSheet(v: StatusView): { poison: string | null; after: string[] } {
  const after: string[] = v.rank ? [dllLine(v.rank === "front" ? "1160:a4b" : "1160:a75")] : [];
  after.push(...v.spellLines);
  return { poison: v.poisoned ? dllLine("1160:a07", BR) : null, after };
}

const plain = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r/g, "");

/**
 * SYS-platform-beta/v15-statsheet-frame: the `statSheet` frame for a view: exactly what `renderStatus` prints, as data. A stat's
 * natural value never leaves: only the red "*" mark `st` shows. The magic figures only when the sheet has a magic line.
 */
export function statSheetOf(v: StatusView): Omit<StatSheetMessage, "type"> {
  const keys = ["str", "int", "wil", "agi", "hea", "chr"] as const;
  const marked = Object.fromEntries(keys.map((k) => [k, v.stats[k] !== v.naturalStats[k]])) as StatSheetMessage["marked"];
  const under = underSheet(v);
  const magic = v.magic !== "none";
  return {
    name: v.name, race: v.race, cls: v.cls, lives: v.lives, cp: v.cp, exp: v.exp, level: v.level,
    hp: v.hp, maxHp: v.maxHp, ac: v.ac, dr: v.dr,
    magic: v.magic, manaMarked: magic && v.hasMana,
    sp: magic ? v.sp : null, maxSp: magic ? v.maxSp : null, spellcasting: v.magic === "mana" ? v.spellcasting : null,
    perception: v.perception, stealth: v.stealth, thievery: v.thievery, traps: v.traps, picklocks: v.picklocks,
    tracking: v.tracking, martialArts: v.martialArts, magicRes: v.magicRes,
    stats: { str: v.stats.str, int: v.stats.int, wil: v.stats.wil, agi: v.stats.agi, hea: v.stats.hea, chr: v.stats.chr },
    marked,
    lines: [...(under.poison ? [under.poison] : []), ...under.after].map(plain).filter((l) => l.trim() !== ""),
  };
}

export const statusCommand: CommandHandler = {
  name: "status",
  priority: 10,
  execute(ctx) {
    // `_HANDLE_COMMANDS` case 0x11 (CMD_STATUS): `margc == 1` only; `status x` returns 0, so the line is spoken (driven: statline-args.json `stat full`).
    if (ctx.args.trim() !== "") return { fallthrough: true };
    const view = statusView(ctx.player, ctx.gameData);
    ctx.send(renderStatus(view));
    ctx.statusShown?.(view);
  },
};

/**
 * A spell's line under `st` while it is up: its (ability 115), the message's third line; "" = none
 * (show_status). Spells can share it (song of might and song of force, 8551).
 */
export function statusSpellLine(gameData: Pick<GameData, "spells" | "messages">, spellId: number): string {
  const msgId = gameData.spells.get(spellId)?.abilities.find((x) => x.id === 115)?.value ?? 0;
  return msgId ? gameData.messages.get(msgId)?.line3 ?? "" : "";
}

/**
 * The active spells `st` prints a line for, slot by slot (a shared line once per slot), each with its names: the `self` push's
 * `upSpells` (SYS-platform-beta/buff-strip-server-names, ADR-0021 amendment 2026-12-15). A spell with no line is left out.
 */
export function statusSpells(p: Pick<Player, "activeSpells">, gameData: Pick<GameData, "spells" | "messages">): UpSpell[] {
  const out: UpSpell[] = [];
  for (const a of p.activeSpells) {
    if (!a) continue;
    const line = statusSpellLine(gameData, a.spellId);
    if (!line) continue;
    const s = gameData.spells.get(a.spellId)!;
    out.push({ line, short: s.shortName || null, name: s.name });
  }
  return out;
}

/** The lines of `statusSpells`: what `st` prints after the stat block. Also the `self` push's `upLines`. */
export const statusSpellLines = (p: Pick<Player, "activeSpells">, gameData: Pick<GameData, "spells" | "messages">): string[] =>
  statusSpells(p, gameData).map((s) => s.line);
