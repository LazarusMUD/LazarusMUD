import { bareName, hereList } from "@lazarus/automation/model/occupants";
import { coinEntry } from "@lazarus/automation/model/currency";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { groundEntry } from "@lazarus/automation/nav/loot";

/**
 * SYS-platform-beta/mudplay-tab-complete-names (owner s772 pick 1, adopt): Tab in the command line finishes a name the game has
 * shown this character: what it carries and wears (its last `i`, the key ring, the Pack's frame), what lies on the floor (the
 * room's last "You notice" line, never coins) and who is here (players by first name, monsters by whole name). Nothing comes from a
 * list of game names, so Tab never reveals a name the game didn't print. The line is sent as typed: the game decides what it means.
 */
export type CompletionState = Pick<GameState, "inventory" | "keys" | "pack" | "itemsOnGround"> & Parameters<typeof hereList>[0];

/** The names Tab can finish, once each (case-blind), in the order: carried and worn, on the floor, who is here. */
export function completionNames(state: CompletionState): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (name: string | undefined) => {
    const n = name?.trim();
    if (!n || seen.has(n.toLowerCase())) return;
    seen.add(n.toLowerCase());
    out.push(n);
  };
  for (const i of state.inventory) add(i.name);
  for (const k of state.keys) add(k.name);
  for (const i of state.pack?.items ?? []) add(i.name);
  for (const e of state.itemsOnGround) if (!coinEntry(e)) add(groundEntry(e).name);
  const here = hereList(state);
  for (const p of here.players) add(bareName(p));
  for (const m of here.monsters) add(m);
  return out;
}

/** One Tab's result: the new line, where the caret goes, and (for the next Tab) the span it filled and the names it cycles. */
export interface Completion {
  value: string;
  caret: number;
  /** The line's text before the filled name, and the names this fragment matched (Tab again moves to the next). */
  head: string;
  tail: string;
  options: string[];
  index: number;
}

/**
 * Tab at `caret` in `line`: the longest run of whole words just before the caret (never the first word, the command) that starts
 * one or more names, case-blind, is replaced by the first such name ("give brass l" fills "brass lantern", not a name starting
 * "l"). Null when the line has no second word, ends in a space, or no name starts with what is typed.
 */
export function complete(line: string, caret: number, names: readonly string[]): Completion | null {
  const before = line.slice(0, caret);
  const tail = line.slice(caret);
  const first = before.match(/^\s*\S+\s+/);
  if (!first || names.length === 0) return null;
  const args = before.slice(first[0].length);
  if (!args || /\s$/.test(args)) return null;
  // Word starts within the arguments, leftmost first: the longest fragment is tried first.
  const starts: number[] = [];
  for (let i = 0; i < args.length; i++) if (i === 0 || (/\s/.test(args[i - 1]!) && !/\s/.test(args[i]!))) starts.push(i);
  for (const s of starts) {
    const frag = args.slice(s).toLowerCase();
    const options = names.filter((n) => n.toLowerCase().startsWith(frag) && n.length > frag.length);
    if (options.length === 0) continue;
    const head = first[0] + args.slice(0, s);
    return fill(head, tail, options, 0);
  }
  return null;
}

/** The next (or, with `back`, the previous) name for the same fragment, after a Tab that completed. */
export function cycle(c: Completion, back = false): Completion {
  const n = c.options.length;
  return fill(c.head, c.tail, c.options, (c.index + (back ? n - 1 : 1)) % n);
}

function fill(head: string, tail: string, options: string[], index: number): Completion {
  const name = options[index]!;
  return { value: head + name + tail, caret: head.length + name.length, head, tail, options, index };
}
