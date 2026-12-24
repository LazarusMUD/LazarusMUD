/**
 * SYS-platform-beta/automation-item-use-learned-items (P27d; owner picks s688: rule L-A, look "Mixed In"; design
 * `mmud/docs/ideas/automation-item-use.md` "Learned items"). The Heal Items and Cure Items Add lists hold back weapons and armour
 * (`weaponArmourNames`) until the character has used one: any `use <item>` the game didn't refuse is learned, and that item is
 * offered from then on. The client claims nothing about what the item does (ADR-0021); the player saw it and chooses.
 *
 * A use is the player's own or the runner's (`streamCore.sendCommand`). Its reply ends with the prompt (`GameState.prompts`); a
 * refusal in it is one of the counters `ItemUser` already reads (engine commands/consume.ts `cmdUse`, cmd_use): the may-not-use line, the must-wear and must-ready lines /, the needs-a-target line (a blasting item with no target, castNoTarget.ts's target gate), the don't-have line, the no-uses-left line. A round's prompt that was
 * already on its way when the use went can end the wait before the reply: the item is then learned though refused, which only
 * offers it (the player still picks, and the runner drops a refused item for the run).
 */
import { sameItem } from "./weapons.js";

/** The reply counters a use is measured against (GameState fields). */
export interface UseReplyCounts {
  prompts: number;
  useRefused?: number;
  itemMissing?: Readonly<Record<string, number>>;
  itemEmpty?: Readonly<Record<string, number>>;
}

/** What the learner reads of the game: the counters and the last `i` listing. */
export interface UseLearnView extends UseReplyCounts {
  inventory?: readonly { name: string }[];
  inventorySeen?: number;
}

/** A use sent, with the reply counters when it went (`GameState.useSent`). */
export interface UseSent {
  /** The words after the verb, as typed: the item, then any target. */
  typed: string;
  prompts: number;
  refused: number;
  missing: number;
  empty: number;
}

/** The most learned names a character keeps (the oldest go first). */
// cap: storage 100 learned names per character, oldest dropped
export const LEARNED_CAP = 100;

const USE_RE = /^(?:use|us)\s+(\S.*)$/i;
const total = (r: Readonly<Record<string, number>> | undefined) => Object.values(r ?? {}).reduce((n, x) => n + x, 0);

/** `command` as a use (the engine's `use` and its alias `us`), with the counters now; null for any other command. */
export function useSentOf(command: string, v: UseReplyCounts): UseSent | null {
  const m = USE_RE.exec(command.trim());
  if (!m) return null;
  return { typed: m[1]!.trim().replace(/\s+/g, " "), prompts: v.prompts, refused: v.useRefused ?? 0, missing: total(v.itemMissing), empty: total(v.itemEmpty) };
}

/**
 * The carried item `typed` names, as the game finds it (engine commands/items.ts `findItemInInventory`, DLL
 * `_FIND_ITEM_IN_INVENTORY`): the words the name or one of its words starts with; an exact name wins; two different items is
 * the game's "which one" question (null); none drops the last word (a target) and tries again.
 */
export function resolveUseItem(typed: string, inventory: readonly { name: string }[]): string | null {
  let text = typed.trim().replace(/\s+/g, " ");
  while (text) {
    const hits = new Map<string, string>();
    for (const it of inventory) if (sameItem(text, it.name)) hits.set(it.name.toLowerCase(), it.name);
    const exact = hits.get(text.toLowerCase());
    if (exact) return exact;
    if (hits.size === 1) return [...hits.values()][0]!;
    if (hits.size > 1) return null;
    const cut = text.lastIndexOf(" ");
    if (cut <= 0) return null;
    text = text.slice(0, cut);
  }
  return null;
}

/** The item a use taught, once its reply ended with nothing refused; null while it hasn't, or when it was refused. */
export function learnedUse(sent: UseSent | null | undefined, v: UseLearnView): string | null {
  if (!sent || v.prompts <= sent.prompts) return null;
  if ((v.useRefused ?? 0) > sent.refused || total(v.itemMissing) > sent.missing || total(v.itemEmpty) > sent.empty) return null;
  if (!(v.inventorySeen ?? 0) || !v.inventory) return null;
  return resolveUseItem(sent.typed, v.inventory);
}

/** `learned` with `name` (once, any case), the newest `LEARNED_CAP` kept. */
export function withLearned(learned: readonly string[], name: string): string[] {
  const key = name.toLowerCase();
  if (learned.some((n) => n.toLowerCase() === key)) return [...learned];
  return [...learned, name].slice(-LEARNED_CAP);
}

/** Whether the Add list offers a name: not a weapon or armour, or one the character has used (look "Mixed In": no mark). */
export function offerable(gear: ReadonlySet<string>, learned: readonly string[]): (name: string) => boolean {
  const used = new Set(learned.map((n) => n.toLowerCase()));
  return (name) => {
    const k = name.toLowerCase();
    return !gear.has(k) || used.has(k);
  };
}
