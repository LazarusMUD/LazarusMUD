import type { RoomReadMessage } from "@lazarus/protocol/messages";
import { monsterHasAbility } from "../combat/fighter.js";
import { dll, dllLine } from "../originals/text.js";
import { confusionActive } from "../player/confusion.js";
import type { CommandContext } from "./dispatch.js";
import { canSee, getLightLevel } from "./light.js";
import { cannotSeeLine, formatGroundLine, getMonsterHealthText, resolveLookTarget } from "./look.js";

/**
 * SYS-platform-beta/automation-look-silent (owner 2026-12-23): what a `look` would show, as data, for automation's own looks. The same
 * gates and printers as `lookCommand`, read only: nothing printed, nobody told, no RNG, no residue dropped. Who is here is not in it: the
 * session sends that as its `occupants` frame. Hidden items stay in `room.hiddenItems`, which neither a look nor this reads.
 * A downed character's look runs (`downed_commands`), so only confusion refuses one.
 */
const plain = (l: string) => l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();

/** `shown`: the terminal has shown the room the character stands in (never tell a silent teleport). */
export function roomRead(ctx: CommandContext, shown: boolean): Omit<RoomReadMessage, "type"> {
  if (confusionActive(ctx.player, ctx.gameData)) return { state: "refused", floor: null };
  const room = ctx.world.getRoom(ctx.player.room);
  if (!shown || !room) return { state: "elsewhere", floor: null };
  if (ctx.player.blind) return { state: "blind", floor: null };
  const light = getLightLevel(ctx.player, room.template, ctx.world, ctx.gameData);
  if (!canSee(light)) return { state: light < 0 ? "dark" : "bright", floor: null };
  const ground = formatGroundLine(room.groundCurrency, room.groundItems, ctx.gameData);
  return { state: "seen", floor: ground ? plain(`${dll("1160:11d9")}${ground}${dllLine("1160:11e9")}`) : null };
}

/** The health line `look <name>` would print for a monster here; null when it would print none (`displayMonsterDesc`: ability 9). */
export function woundRead(ctx: CommandContext, shown: boolean, name: string): string | null {
  if (!shown || confusionActive(ctx.player, ctx.gameData) || cannotSeeLine(ctx) !== null) return null;
  const found = resolveLookTarget(ctx, name.trim());
  const m = "target" in found ? found.target.monster : undefined;
  if (!m) return null;
  const t = ctx.gameData.monsters.get(m.templateId);
  if (t && monsterHasAbility(9, m, { ...t, abilities: t.abilities ?? [] }, { spells: ctx.gameData.spells, items: ctx.gameData.items })) return null;
  return plain(getMonsterHealthText(m.hp, t?.maxHp ?? m.maxHp, t?.gender ?? 0));
}
