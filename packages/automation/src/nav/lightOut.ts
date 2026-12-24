/**
 * SYS-platform-beta/runner-burnout-phantom-lamp: the line the game prints when a carried light burns out, and which lights print it,
 * so the client drops the light from its carried items at once instead of waiting for the next `i` listing (a stale torch made Travel
 * plan `light torch` + `search` again after it had gone out).
 *
 * What the game does (engine `world/playerTicks.ts`, medium_update_character, live s223): a lit light that
 * reaches 0 uses is removed from the pack unless its record says `retainAfterUses`, and the player is told one of two ways:
 * - the item has a destroy message (`destructMsg`): that message's line 1 with %s = the item's name, when line 1 is not empty
 *   (an empty line 1, as Eternal Fire's, prints nothing);
 * - else the standard line (role lightOutStandard: the item's name and the world's wording, after a clear-line code the stream strips).
 * Every line here comes from the world's own items and messages (BYO data), so a custom world's lights work the same; none is typed.
 * One line can belong to several lights (a shared destroy message: lantern, brass lamp, marsh light). Only the lit light burns, and a
 * player has one lit at a time (engine `commands/light.ts`:; the burn takes the item at
 * `activeLightSlot`, which only the path sets). So with several of a shared line's lights carried, `withoutBurntLight`
 * drops the one the stream last saw lit (`litLight`); with none seen (lit before this session) nothing changes and the next `i`
 * corrects it, as before (SYS-platform-beta/runner-shared-lamp-line).
 */
import { formatToRegExp, fromOriginals, roleLine } from "../model/originals.js";
import { normLine } from "./questLearn.js";

/** The fields of an `items.json` record this reads. */
export interface LightItemIn {
  name: string;
  type?: number;
  abilities?: readonly { id: number; value?: number }[];
  destructMsg?: number;
  retainAfterUses?: boolean;
}
/** The fields of a `messages.json` record this reads. */
export interface LightMessageIn {
  id: number;
  line1?: string;
}
/**
 * A burn-out line (normalised, `normLine`) -> the names of the lights that print it and leave the pack. The table is built where
 * the login set may not be (the nav-data worker), so the standard line (item name + the world's standard burn-out wording) is not
 * stored as text: its lights sit under `STANDARD_OUT`, and `outNames` fills the standard line from the login set when it reads.
 */
export type LightOuts = Record<string, string[]>;
/** The key of the lights whose burn-out is the standard line. */
export const STANDARD_OUT = "\0standard";

/** A light: item ability 54 with a positive value (what `light <item>` adds; engine `commands/light.ts`, `CatalogItem.light`). */
const ABL_LIGHT = 54;
const isLight = (i: LightItemIn): boolean => !!i.abilities?.some((a) => a.id === ABL_LIGHT && (a.value ?? 0) > 0);

/** The catalogue's lights, lower-case names (`CatalogItem.light`): what counts as a light carried (streamCore.ts `askPack`). */
export const lightNames = (items: readonly { name: string; light?: number }[]): Set<string> =>
  new Set(items.filter((i) => i.light).map((i) => i.name.toLowerCase()));

/** `%s` takes the item's name, as the engine's `substituteMessage` fills a one-argument message; other codes take nothing. */
function fill(template: string, name: string): string {
  let used = false;
  return template.replace(/%[sSdper]/g, (m) => {
    if ((m === "%s" || m === "%S") && !used) { used = true; return name; }
    return m === "%d" ? "0" : "";
  });
}

/** The burn-out table for a world's items and messages (built into nav.json, `nav/navData.ts`). */
export function buildLightOuts(items: readonly LightItemIn[], messages: readonly LightMessageIn[]): LightOuts {
  const msg = new Map(messages.map((m) => [m.id, m]));
  const out: LightOuts = {};
  for (const it of items) {
    if (!it.name || !isLight(it) || it.retainAfterUses) continue; // a retained light stays in the pack: nothing to drop
    let line: string;
    if (it.destructMsg) {
      const l1 = msg.get(it.destructMsg)?.line1 ?? "";
      if (!l1.trim()) continue; // silent: no line to hear (an absent record prints nothing too)
      line = normLine(fill(l1, it.name));
    } else {
      line = STANDARD_OUT;
    }
    if (!line) continue;
    const names = (out[line] ??= []);
    if (!names.includes(it.name)) names.push(it.name);
  }
  return out;
}

/** The player's own "you lit the <light>" line as the world words it (engine `commands/light.ts`), read from the login set. */
const litRe = fromOriginals((): RegExp | null => {
  const t = roleLine("litLight");
  return t === undefined ? null : new RegExp(`^${formatToRegExp(t).replace("(.*?)", "(.+)")}$`);
});
/** The standard burn-out line as a matcher with the light's name captured (world/playerTicks.ts), or null when the world sent none. */
const standardRe = fromOriginals((): RegExp | null => {
  const t = roleLine("lightOutStandard");
  return t === undefined ? null : new RegExp(`^${formatToRegExp(t).replace("(.*?)", "(.+)")}$`);
});

/** The text a lit line starts with (before its light's name), a cheap pre-check so a stream pays a regex only on a likely line; "" before the set. */
export const litLightLead = fromOriginals((): string => {
  const t = roleLine("litLight");
  return t === undefined ? "" : t.slice(0, Math.max(t.indexOf("%"), 0));
});

/** The light a line says the player just lit (engine `commands/light.ts`), else null. */
export function litLight(line: string): string | null {
  const m = litRe()?.exec(normLine(line));
  return m ? m[1]! : null;
}

/** The names of the lights `line` is the burn-out line of: the table's line, plus the standard line for a light listed as standard. */
function outNames(line: string, table: LightOuts): string[] | undefined {
  const l = normLine(line);
  const direct = table[l];
  const std = table[STANDARD_OUT];
  const m = std ? standardRe()?.exec(l) : null;
  const hit = m ? std!.filter((n) => n === m[1]) : [];
  if (!direct && !hit.length) return undefined;
  return [...new Set([...(direct ?? []), ...hit])];
}

/** Whether `line` is one of the table's burn-out lines (the lit light is out, whichever it was). */
export const isLightOut = (line: string, table: LightOuts): boolean => !!outNames(line, table);

interface Carried { name: string; quantity: number; slot?: string | null }

/**
 * The carried items after `line`, when it is a burn-out line: one of that light gone (a stack loses one). The light is the line's one
 * carried light, or, with several carried (a shared line), the one last seen lit (`lit`, from `litLight`). Null when the line is no
 * burn-out line, or none of its lights is carried, or several are and `lit` names none of them (which one went out is unknown).
 * An `i` read with a light lit lists it apart from its spares ("torch (Readied/33), 2 torch"): two entries of one name are one
 * light, and the readied entry is the one that burnt (SYS-platform-beta/light-burnout-readied-spares: neither was dropped, so
 * Restock At never came due).
 */
export function withoutBurntLight<T extends Carried>(line: string, inventory: readonly T[], table: LightOuts, lit?: string | null): T[] | null {
  const names = outNames(line, table);
  if (!names) return null;
  const lower = new Set(names.map((n) => n.toLowerCase()));
  let held = inventory.map((it, i) => [it, i] as const).filter(([it]) => lower.has(it.name.toLowerCase()));
  if (held.length > 1 && lit) held = held.filter(([it]) => it.name.toLowerCase() === lit.toLowerCase());
  if (new Set(held.map(([it]) => it.name.toLowerCase())).size > 1) return null;
  held = [held.find(([it]) => it.slot) ?? held[0]].filter((h) => h !== undefined);
  if (!held.length) return null;
  const [it, i] = held[0];
  const out = [...inventory];
  if (it.quantity > 1) out[i] = { ...it, quantity: it.quantity - 1 };
  else out.splice(i, 1);
  return out;
}
