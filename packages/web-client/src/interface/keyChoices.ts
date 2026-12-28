import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { ACTIONS, ITEM_VERBS } from "@lazarus/automation/model/actions/catalog";
import { isCurrencyName as isCurrency } from "@lazarus/automation/model/currency";
import { COMMAND_MAX } from "../actions/layout.js";
import { packListing } from "../stream/packListing.js";
import { setList, setShown, SEQUENCE_MAX, SLOT_SCREENS, SLOT_SWITCHES, type Bars, type BarSlot } from "./bars.js";
import { autoLabel, relabel, SCREEN_NAMES, SWITCH_NAMES } from "./slotKinds.js";

/** SYS-platform-beta/v15-slot-editor-redesign: the key editor's pure parts (what the list offers, a pick, a typed line). */
export type Tab = "spells" | "items" | "actions" | "screens" | "travel" | "sets" | "line" | "sequence";
export const TAB_NAMES: Record<Tab, string> = {
  spells: "Spells", items: "Items", actions: "Actions", screens: "Screens", travel: "Travel", sets: "Bar Sets", line: "Typed Line", sequence: "Sequence",
};

/** One thing the list offers: what the key would be, and the words it is listed under. */
export interface KeyChoice { tab: Tab; id: string; title: string; sub: string; slot: BarSlot }

/** Everything the list offers this character now (only what the game told them: spells known, the last pack listing). */
export function keyChoices(state: Pick<GameState, "spells" | "pack" | "inventory" | "inventorySeen">, trips: readonly { trip: "destination" | "loop"; id: string; name: string }[], bars: Bars): KeyChoice[] {
  const out: KeyChoice[] = [];
  for (const s of state.spells ?? []) out.push({ tab: "spells", id: `spell:${s.short}`, title: s.short, sub: s.name, slot: { kind: "spell", label: s.short, spell: s.short } });
  const items = [...new Set(packListing(state).items.filter((i) => !isCurrency(i.name)).map((i) => i.name))];
  for (const item of items) out.push({ tab: "items", id: `item:${item}`, title: item, sub: "Use", slot: { kind: "item", label: "", verb: ITEM_VERBS[0].command, item } });
  for (const a of ACTIONS) out.push({ tab: "actions", id: `action:${a.id}`, title: a.label, sub: "Game action", slot: { kind: "action", label: "", action: a.id } });
  for (const k of SLOT_SWITCHES) out.push({ tab: "actions", id: `client:${k}`, title: SWITCH_NAMES[k], sub: "Client action", slot: { kind: "client", label: "", action: k } });
  for (const k of SLOT_SCREENS) out.push({ tab: "screens", id: `screen:${k}`, title: SCREEN_NAMES[k], sub: "Screen", slot: { kind: "screen", label: "", screen: k } });
  for (const t of trips) out.push({ tab: "travel", id: `travel:${t.trip}:${t.id}`, title: t.name, sub: t.trip === "loop" ? "Loop" : "Place", slot: { kind: "travel", label: "", trip: t.trip, id: t.id, name: t.name } });
  for (const x of setList(bars)) if (x.id !== setShown(bars)) out.push({ tab: "sets", id: `set:${x.id}`, title: x.name, sub: "Shows this Bar Set", slot: { kind: "set", label: "", set: x.id } });
  return out.map((c) => ({ ...c, slot: { ...c.slot, label: autoLabel(c.slot, setList(bars)) } }));
}

/** The list's matches for what the player typed: any tab, by its words. */
export function findChoices(all: readonly KeyChoice[], query: string): KeyChoice[] {
  const q = query.trim().toLowerCase();
  return q ? all.filter((c) => c.title.toLowerCase().includes(q) || c.sub.toLowerCase().includes(q)) : [];
}

/**
 * The key a new pick makes on a slot: the pick, filled in, keeping the label and icon the player set on the key before it.
 */
export function pickOnto(before: BarSlot | null, pick: BarSlot, sets: readonly { id: string; name: string }[] = []): BarSlot {
  const kept = { ...pick, ...(before?.labelSet ? { label: before.label, labelSet: true as const } : {}), ...(before?.icon && pick.kind !== "set" ? { icon: before.icon } : {}) };
  return relabel(kept as BarSlot, sets);
}

/** The slot a typed line or sequence makes, or null while it would send nothing. */
export function typedSlot(kind: "line" | "sequence", text: string): BarSlot | null {
  if (kind === "line") {
    const line = text.trim().slice(0, COMMAND_MAX);
    return line ? { label: line, line } : null;
  }
  const lines = text.split("\n").map((l) => l.trim().slice(0, COMMAND_MAX)).filter(Boolean);
  return lines.length > 0 && lines.length <= SEQUENCE_MAX ? { kind: "sequence", label: lines.join(" · "), lines } : null;
}

