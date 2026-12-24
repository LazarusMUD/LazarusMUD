import type { CommandHandler } from "./dispatch.js";
import { CastingType } from "../types/common.js";
import { C } from "./colors.js";
import { dllLine } from "../originals/text.js";
import { s16, u16 } from "../util/int16.js";

// Oracle-verified forms (captureAll / explore, 2026-06-13; whitespace COLLAPSED in those goldens - the real padding is healthLine below):
//   Warrior (NonCaster):  "Health: 30/30 [100%]"
//   Mage    (IntPrimary): "Health: 26/26 [100%]  Mana: 12/12 [100%]"
// HP is always shown; classes with a spell pool (maxSp > 0) append a second
// segment. The spell label mirrors `status` (Kai for Kai-casters, else Mana) —
// the Mana form is oracle-confirmed; the Kai-in-health label is inferred from
// status's verified mapping and should be confirmed with a Mystic capture.
/**
 * `show_health` (DLL `_SHOW_HEALTH`): `(int)(cur*100L/max)`, a C long division (truncates toward zero) cast to a 16-bit int, so a
 * negative pool reads a negative percent and a huge ratio wraps. Driven: strings_health.json (SYS-status-displays/hp-edge-values).
 */
function pct(cur: number, max: number, maxUnsigned = false): number {
  if (maxUnsigned) max &= 0xffff; // struct player `unsigned maxmana` (+0x5F5): a negative engine value reads as its 16-bit pattern
  if (max === 0) return 0;
  return s16(Math.trunc((cur * 100) / max));
}

/**
 * `_SHOW_HEALTH` column layout, SYS-status-displays/column-layout. The formats are fixed-width
 *   HP only (maxSp == 0, field_5f5): DS (widths 5 / -5)
 *   with a pool: DS (the same, then the pool: %s label, widths 3 / -3)
 * where %s is "Kai" (class casting type 5, DS) or "Mana". Live capture-23 line 1080 reads
 * `Health:    41/41    [100%]  Kai:   1/1   [100%]` - the same columns (the goldens collapse the runs of spaces).
 */
export function healthLine(hp: number, maxHp: number, pool?: { label: "Kai" | "Mana"; cur: number; max: number }): string {
  if (!pool) return dllLine("1160:b59", hp, maxHp, pct(hp, maxHp));
  return dllLine("1160:b22", hp, maxHp, pct(hp, maxHp), pool.label, pool.cur, pool.max, pct(pool.cur, pool.max, true));
}

export const healthCommand: CommandHandler = {
  name: "health",
  priority: 1,
  execute(ctx) {
    // `_HANDLE_COMMANDS` case 0x12 (CMD_HEALTH): `margc == 1` only; `health x` returns 0, so the line is spoken.
    if (ctx.args.trim() !== "") return { fallthrough: true };
    const p = ctx.player;
    // show_health shows nothing for a character with no maximum hit points yet, or an unknown class (return 1: handled).
    if (p.maxHp === 0 || !ctx.gameData.classes.get(p.classId)) return;
    let pool: { label: "Kai" | "Mana"; cur: number; max: number } | undefined;
    if (u16(p.maxSp) !== 0) { // `plr->maxmana > 0` on an unsigned field
      const cls = ctx.gameData.classes.get(p.classId);
      const label = (cls?.castingType ?? CastingType.NonCaster) === CastingType.Kai ? "Kai" : "Mana";
      pool = { label, cur: p.sp, max: p.maxSp };
    }

    // White-on-black base (oracle: `37;40`). A Mana/Kai segment inherits the
    // state until a mage/mystic capture confirms its own color.
    ctx.send(C.white + healthLine(p.hp, p.maxHp, pool));
  },
};
