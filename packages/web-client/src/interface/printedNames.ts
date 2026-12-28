import { bareName, hereList } from "@lazarus/automation/model/occupants";
import { coinEntry } from "@lazarus/automation/model/currency";
import { groundEntry } from "@lazarus/automation/nav/loot";
import type { RingTarget } from "./ringVerbs.js";

/**
 * SYS-platform-beta/v15-clickable-names: which printed words in the terminal are names the verb ring opens on. The names come
 * only from who is here now (the engine's occupants frame, as the Here panel shows them), never from a list of game names: a
 * name printed by someone who has left is plain text again, and nothing marks a name the room frame did not send.
 * SYS-platform-beta/mudplay-name-verbs-ring: items on the ground likewise, only from the room's last "You notice" line (never
 * coins: their verbs are Pick Up All's); a stack's "N name" gives the bare name.
 */

/** The ring targets for who is here: players by their bare name (no evil star), monsters by their whole name, then ground items. */
export function hereTargets(state: Parameters<typeof hereList>[0] & { itemsOnGround?: readonly string[] }): RingTarget[] {
  const here = hereList(state);
  const out: RingTarget[] = [];
  const seen = new Set<string>();
  const add = (t: RingTarget) => {
    const key = `${t.kind}:${t.name}`;
    if (t.name && !seen.has(key)) { seen.add(key); out.push(t); }
  };
  for (const p of here.players) add({ kind: "player", name: bareName(p) });
  for (const m of here.monsters) add({ kind: "monster", name: m });
  for (const entry of state.itemsOnGround ?? []) if (!coinEntry(entry)) add({ kind: "item", name: groundEntry(entry).name });
  return out;
}

export interface PrintedName {
  /** 0-based column of the first letter, and one past the last. */
  start: number;
  end: number;
  target: RingTarget;
}

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9'_-]/.test(c);

/** The name as printed: exactly, or with its first letter capitalised at the start of a sentence ("Giant rat attacks!"). */
function spellings(name: string): string[] {
  const up = name.charAt(0).toUpperCase() + name.slice(1);
  return up === name ? [name] : [name, up];
}

/**
 * Every whole-word match of a target's name in one printed line, left to right, never overlapping; a longer name wins over a
 * shorter one at the same place ("old grey wolf" over "grey wolf"). A player's name matches before a monster's, a monster's before an item's, of the same spelling.
 */
export function findPrintedNames(text: string, targets: readonly RingTarget[]): PrintedName[] {
  if (!text || targets.length === 0) return [];
  const forms: { form: string; target: RingTarget }[] = [];
  for (const t of targets) for (const form of spellings(t.name)) forms.push({ form, target: t });
  // Longest first; a player before a monster before an item of equal length (the stable sort keeps hereTargets' players-first order).
  forms.sort((a, b) => b.form.length - a.form.length);
  const taken: PrintedName[] = [];
  for (const { form, target } of forms) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(form, from);
      if (at < 0) break;
      const end = at + form.length;
      from = at + 1;
      if (isWordChar(text[at - 1]) || isWordChar(text[end])) continue;
      if (taken.some((t) => at < t.end && end > t.start)) continue;
      taken.push({ start: at, end, target });
    }
  }
  return taken.sort((a, b) => a.start - b.start);
}
