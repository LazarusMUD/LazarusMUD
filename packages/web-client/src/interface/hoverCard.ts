import type { GameState, KnownSpell } from "@lazarus/automation/model/stream/game-state";
import { attackTarget, type ActionRoomState } from "../actions/filter.js";
import type { BarSlot } from "./bars.js";
import { onWords, type KeyOn } from "./keyStates.js";
import { castsOnChoices, slotTitle, type SlotFacts, type SlotPress } from "./slotKinds.js";

/**
 * SYS-platform-beta/v15-bar-hover-card (owner pick A, s758): the card above a key on hover, focus or a phone's hold. Rows in
 * order: the full name (title), Cost, Target, Sends (or what the key does), the key that fires it, then the live state, or the
 * game's refusal / the dim reason in the warning colour. Everything shown is already on the key or in the game's own data; the
 * card only lays it out (it reveals nothing the game didn't say).
 */
export interface HoverRow { k: string | null; v: string; code?: boolean; warn?: boolean }
export interface HoverCard { title: string; rows: HoverRow[] }

export interface HoverFacts {
  state: Pick<GameState, "spells" | "poolLabel"> & ActionRoomState;
  help?: SlotFacts["help"];
  /** Bar sets, for a Bar Set key's words. */
  sets?: readonly { id: string; name: string }[];
}

const findSpell = (spells: readonly KnownSpell[] | null | undefined, short: string): KnownSpell | undefined =>
  spells?.find((s) => s.short.toLowerCase() === short.toLowerCase());

/**
 * A Spell key's Target (owner s758, "Target everywhere"): who it goes on, by name where the client knows one ("You", "Brannoc",
 * the monster's name as Here lists it); else the choice's own words. Null = the spell isn't known yet.
 */
export function targetWords(slot: Extract<BarSlot, { kind: "spell" }>, f: HoverFacts): string | null {
  const known = findSpell(f.state.spells, slot.spell);
  if (!known) return null;
  const c = castsOnChoices(known);
  if ("fixed" in c) return c.fixed;
  const pick = slot.on && c.choices.includes(slot.on) ? slot.on : c.filled;
  const selfCast = known.selfCast ?? known.attack !== "monster";
  switch (pick) {
    case "target": return attackTarget(f.state) ?? "The monster you're attacking";
    case "you": return "You";
    case "ask": return "Ask each time";
    case "name": return slot.who || "A player you name";
    case "help": return f.help?.name && f.help.where !== "none" ? f.help.name : selfCast ? "You" : "Help Target";
  }
}

/** The card for a filled key on a locked bar. `full`: the spell's full name when the key shows its short one. */
export function hoverCard(slot: BarSlot, press: SlotPress, f: HoverFacts, live: { on: KeyOn | null; refused: string | null; shortcut?: string | null; full?: string | null }): HoverCard {
  const rows: HoverRow[] = [];
  let title = live.full || slot.label;
  if (slot.kind === "spell") {
    const known = findSpell(f.state.spells, slot.spell);
    if (known && !live.full) title = known.name;
    if (known) rows.push({ k: "Cost", v: `${known.mana} ${f.state.poolLabel === "KAI" ? "Kai" : "Mana"}` });
    const t = targetWords(slot, f);
    if (t) rows.push({ k: "Target", v: t });
  }
  if (press.dim === null) {
    const d = press.does;
    if ("send" in d) rows.push({ k: "Sends", v: d.send, code: true });
    else if ("lines" in d) rows.push({ k: "Sends", v: d.lines.join(" · "), code: true });
    else if (!("ask" in d)) rows.push({ k: null, v: slotTitle(slot, press, f.sets) });
  }
  if (live.shortcut) rows.push({ k: "Key", v: live.shortcut });
  if (live.refused) rows.push({ k: null, v: live.refused, warn: true });
  else if (press.dim !== null) rows.push({ k: null, v: press.dim, warn: true });
  else if (live.on) rows.push({ k: null, v: onWords(live.on) });
  return { title, rows };
}

/**
 * SYS-platform-beta/vellum-key-reason-cut: the small card that stands over a key the game just refused, with the game's whole
 * line (the one line under a key has room for a word or two). Only the key's name and that line; the full card is a hover,
 * focus, hold or a tap on a dimmed key away.
 */
export const whyCard = (title: string, line: string): HoverCard => ({ title, rows: [{ k: null, v: line, warn: true }] });

/** The card's words in one line: the key's accessible description (screen readers keep what the native title said). */
export const cardText = (c: HoverCard): string =>
  [c.title, ...c.rows.map((r) => (r.k ? `${r.k}: ${r.v}` : r.v))].join(". ");
