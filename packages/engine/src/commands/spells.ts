/**
 * F-097 caster milestone — the `spells` / `powers` known-list commands.
 *
 * A read-only display of the player's known spells (mainstream casters) or powers
 * (Kai). Verb-agnostic renderer; the two commands differ only in the tier gate and
 * the column header. All strings are oracle-sourced (BYO fixtures
 * `harness/fixtures/spells/f097-list-and-expiry.json`, char hmagegau/hcritmys/
 * hdckwar/hmagetwo vs MBBSEmu build #010225-183, 2026-09-17):
 *   - list header: line (spells / powers)
 *   - column head: line (the header)
 *   - row layout: `%3d %-4d %4.4s %-30.30s` (PRF; F-205 replaced a `%3d %3d%8s %s` reading)
 *                   rows sorted by required level ascending (kai list, 9 rows); colours and bytes: F-205.
 *   - empty: line (a non-caster typing `spells` shows this)
 *                   the empty-KAI line is the same PRF with the other
 *                   word (`display_spell_list`, : `line `)
 *                   so it is Confirmed in source though no kai on the roster has an empty book.
 *   - tier gate:    `spells` refused for KAI, `powers` refused for every non-KAI
 *                   (including non-casters) — both captured verbatim below.
 *
 * Surface enumeration (FAITHFULNESS §3.6): (1) TABLE — every known spell rendered,
 * not one row; the multi-row layout + level-sort is oracle-diffed against the 9-row
 * kai list. (2) VERBS — `spells` + `powers`. (3) success (populated) + empty +
 * tier-refusal all covered. (4) regime = read-only display, any caster class. (5)
 * producer = the spellbook (learned by TRAIN / scrolls: SYS-spells/spellbook-producers); consumer = this display only.
 * Same-level tie order is the spellbook's stored order (no capture forces otherwise).
 */
import type { CommandHandler, CommandContext } from "./dispatch.js";
import type { SpellTemplate } from "../types/templates.js";
import type { SpellBookRow } from "@lazarus/protocol/messages";
import { CastingType } from "../types/common.js";
import { dllLine } from "../originals/text.js";

/** Known spells resolved from the spellbook, sorted by required level ascending. */
function knownSpells(ctx: CommandContext): SpellTemplate[] {
  const out: SpellTemplate[] = [];
  for (const id of ctx.player.spellbook) {
    if (id == null) continue;
    const t = ctx.gameData.spells.get(id);
    if (t) out.push(t);
  }
  // Stable sort by level (ties keep spellbook order).
  return out.sort((a, b) => a.level - b.level);
}

/** `_DISPLAY_USERS_SPELLS` row, PRF `%3d %-4d %4.4s %-30.30s` (F-205). */
export function spellRow(spell: SpellTemplate): string {
  const lvl = String(spell.level).padStart(3);
  const cost = String(spell.manaCost).padEnd(4);
  const short = spell.shortName.slice(0, 4).padStart(4);
  return `${lvl}   ${cost} ${short}  ${spell.name.slice(0, 30).padEnd(30)}`;
}

/** One frame row: the fields `spellRow` prints, cut as it cuts them (short at 4, name at 30). */
export function spellBookRow(spell: SpellTemplate): SpellBookRow {
  return { level: spell.level, cost: spell.manaCost, short: spell.shortName.slice(0, 4), name: spell.name.slice(0, 30) };
}

function renderList(ctx: CommandContext, kind: "spells" | "powers"): void {
  const spells = knownSpells(ctx);
  // The Lazarus Spell Book's frame: the printed rows as data (SYS-platform-beta/v15-spellbook-screen).
  ctx.spellsShown?.({ type: "spellBook", kind, rows: spells.map(spellBookRow) });
  if (spells.length === 0) {
    ctx.send(dllLine("1160:23c6", kind));
    return;
  }
  // bright white, 235b; 2385 with its magenta prefix; 0712 cyan for the rows; 0281 the closing blank line
  // (bytes: live raw, session-hclrtmp-2026-10-22T15-32-03-471Z; F-205).
  const header1 = `\x1b[1;37m${dllLine("1160:235b", kind)}`;
  const header2 = dllLine("1160:2385", "\x1b[0;35m", kind === "powers" ? "Kai " : "Mana");
  ctx.send([header1, header2, `\x1b[36m${spellRow(spells[0]!)}`, ...spells.slice(1).map(spellRow)].join("\n"));
  ctx.send("");
}

export const spellsCommand: CommandHandler = {
  name: "spells",
  priority: 10,
  execute(ctx) {
    const cls = ctx.gameData.classes.get(ctx.player.classId);
    const isKai = (cls?.castingType ?? CastingType.NonCaster) === CastingType.Kai;
    if (isKai) {
      // Captured verbatim (hcritmys `spells`).
      ctx.send(dllLine("1160:229f"));
      return;
    }
    renderList(ctx, "spells");
  },
};

export const powersCommand: CommandHandler = {
  name: "powers",
  priority: 10,
  execute(ctx) {
    const cls = ctx.gameData.classes.get(ctx.player.classId);
    const isKai = (cls?.castingType ?? CastingType.NonCaster) === CastingType.Kai;
    if (!isKai) {
      // Captured verbatim (hmagegau/hdckwar `powers`): refused for EVERY non-KAI.
      ctx.send(dllLine("1160:22e6"));
      return;
    }
    renderList(ctx, "powers");
  },
};
