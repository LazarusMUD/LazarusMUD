import { ACTIONS, CLIENT_ACTIONS, type Capability } from "@lazarus/automation/model/actions/catalog";
import type { KnownSpell } from "@lazarus/automation/model/stream/game-state";
import { cleanLine, COMMAND_MAX, isActionHidden, LABEL_MAX, orderedIds, type ActionLayout } from "../actions/layout.js";
import { DEFAULT_BINDINGS, type Binding } from "../keybinds/bindings.js";
import { cloneBars, DEFAULT_BARS, MAX_SLOTS, SLOT_SWITCHES, type BarSlot, type Bars, type SlotScreen, type SlotSwitch } from "./bars.js";

/**
 * SYS-platform-beta/v15-bars-move-over (owner s699: "first bars built from each player's existing Actions + keybinds, keys
 * kept"; plan `mmud/docs/ideas/ui-v15-talk.md`), narrowed by SYS-platform-beta/v15-bars-move-over-own-only (owner s729: only
 * what the player set up; the bars are never filled from the default catalog). A character's first bars, made once, the first
 * time the Lazarus bars show for it with nothing saved yet. Nothing is taken away: the Actions panel (Original) and the key
 * bindings stay as they were, and every bound key still sends its line from its own key (keys kept); the bars only gain slots.
 *
 * What moves over, left to right, Bar 1 (the digit keys) then Bar 2: the Actions panel's buttons in the player's order, but a
 * catalog button only when the player arranged the panel (its buttons in an order of their own); a custom button the player
 * made and a client switch the player turned on always (they are the player's own); hidden ones out (a game button as a Game
 * Action slot, Inventory and Stats as the screens the Lazarus panel opens, a custom button as its typed line). Then each key
 * binding the player added or changed (not the numpad moves the client ships) as a typed line, unless the same line is already
 * on a slot. Never the spell list. A game button the character can't use (the engine's capabilities) is left out. A player who
 * set nothing up starts with empty bars (ActionBars.tsx: the empty-state line points at Edit Bars). What doesn't fit in the two
 * bars stays where it is (the panel, the bindings).
 */

export interface MoveOverFrom {
  layout: ActionLayout;
  bindings: readonly Binding[];
  /** The engine's capabilities for this character. */
  caps: readonly Capability[];
  /** The `self` push's spells (in: the move-over waits for them, so it runs once per character; never copied, owner s729). */
  spells: readonly KnownSpell[];
}

/** The Actions buttons a Lazarus bar key answers with a screen (v15-actions-open-screens). */
export const SCREEN_OF: Readonly<Record<string, SlotScreen>> = { inventory: "pack", stats: "stats" };

const isDefaultBinding = (b: Binding) => DEFAULT_BINDINGS.some((d) => d.key === b.key && d.command === b.command);

const CATALOG_IDS = new Set(ACTIONS.map((a) => a.id));

/** Whether the player put the panel's catalog buttons in an order of their own (not the catalog's, whatever the saved list says). */
export function arrangedActions(layout: ActionLayout): boolean {
  const theirs = orderedIds(layout).filter((id) => CATALOG_IDS.has(id));
  return theirs.some((id, i) => id !== ACTIONS[i]?.id);
}

/** The slots, in order, before they are cut to the bars. */
export function moveOverSlots({ layout, bindings, caps }: MoveOverFrom): BarSlot[] {
  const out: BarSlot[] = [];
  const custom = new Map(layout.custom.map((c) => [c.id, c]));
  const arranged = arrangedActions(layout);
  for (const id of orderedIds(layout)) {
    if (isActionHidden(layout, id)) continue;
    const def = ACTIONS.find((a) => a.id === id);
    if (def) {
      if (!arranged) continue;
      if (def.requires && !caps.includes(def.requires)) continue;
      const screen = SCREEN_OF[id];
      out.push(screen ? { kind: "screen", label: def.label, screen } : { kind: "action", label: def.label, action: id });
      continue;
    }
    const client = CLIENT_ACTIONS.find((a) => a.id === id);
    if (client) {
      if ((SLOT_SWITCHES as readonly string[]).includes(id)) out.push({ kind: "client", label: client.label, action: id as SlotSwitch });
      continue;
    }
    const c = custom.get(id);
    if (c) out.push({ label: c.label, line: c.command });
  }
  const lines = new Set(out.flatMap((s) => (s.kind === undefined || s.kind === "line" ? [s.line.toLowerCase()] : [])));
  for (const b of bindings) {
    const line = cleanLine(b.command, COMMAND_MAX);
    if (!b.key || !line || isDefaultBinding(b) || lines.has(line.toLowerCase())) continue;
    lines.add(line.toLowerCase());
    out.push({ label: cleanLine(line, LABEL_MAX), line });
  }
  return out;
}

/** The first bars: the default two bars of twelve, locked, filled from the start with `moveOverSlots`. */
export function moveOverBars(from: MoveOverFrom): Bars {
  const bars = cloneBars(DEFAULT_BARS);
  const slots = moveOverSlots(from);
  bars.bars.forEach((bar, i) => {
    bar.slots = bar.slots.map((_, j) => slots[i * MAX_SLOTS + j] ?? null);
  });
  return bars;
}

/**
 * The bars to save now, or null: only with the Lazarus bars on, the settings synced from the server (`on`), a named
 * character with no bars saved, and the engine's capabilities and spells in. Once saved, `layout.bars` is set and this is
 * null for good: the move-over runs once, and never over bars the player has.
 */
export function firstBars({ on, account, characterName, layout, caps, spells, bindings }: {
  on: boolean;
  account: string | null;
  characterName: string;
  layout: ActionLayout;
  caps: readonly Capability[] | null;
  spells: readonly KnownSpell[] | null;
  bindings(): readonly Binding[];
}): Bars | null {
  if (!on || !account || !characterName.trim() || layout.bars !== undefined || caps === null || spells === null) return null;
  return moveOverBars({ layout, bindings: bindings(), caps, spells });
}
