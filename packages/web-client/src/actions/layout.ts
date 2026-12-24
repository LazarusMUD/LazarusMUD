import { ACTIONS, CLIENT_ACTIONS } from "@lazarus/automation/model/actions/catalog";
import { attackTarget, type ActionRoomState, type ResolvedAction } from "./filter.js";
import { resolveCommand } from "../keybinds/bindings.js";
import { readBars, type Bars } from "../interface/bars.js";
import { bareName } from "@lazarus/automation/model/occupants";
import { castVerb } from "@lazarus/automation/automation/combat";
import type { KnownSpell } from "@lazarus/automation/model/stream/game-state";

/**
 * The player's arrangement of the Actions panel (`SYS-platform-beta/client-actions-editor`, owner question #7 in
 * `mmud/docs/ideas/owner-questions-2026-11-05.md`): button order, hidden built-ins, custom command buttons and a Spells
 * group. Client only (ADR-0021): every button sends a line the player could type, nothing the game didn't say is shown.
 * Saved per character inside the account's store, like the travel profiles (`nav/travelStore.ts` `profiles`).
 */

export interface CustomAction {
  /** Stable id, "custom:<n>". */
  id: string;
  label: string;
  /** One command line; `{target}` becomes the attack target (`keybinds/bindings.ts` resolveCommand). */
  command: string;
}

export interface ActionLayout {
  /** Built-in ids and custom ids in the player's order; empty = the catalog's order. */
  order: string[];
  /** Built-in or custom ids not shown. */
  hidden: string[];
  custom: CustomAction[];
  /** Show the Spells group. */
  spells: boolean;
  /** Spell short names left out of the Spells group. */
  hiddenSpells: string[];
  /** Client buttons (`CLIENT_ACTIONS`) the player turned on: they start off, so existing players aren't handed a new button. */
  shown: string[];
  /** The Lazarus interface's action bars (`interface/bars.ts`, v15-bars-core); absent = the default bars. Kept here so they sync with the layout. */
  bars?: Bars;
}

export const DEFAULT_ACTION_LAYOUT: ActionLayout = { order: [], hidden: [], custom: [], spells: true, hiddenSpells: [], shown: [] };

const CLIENT_IDS = new Set(CLIENT_ACTIONS.map((a) => a.id));

/** Whether the button is switched off: a client button until turned on, anything else once hidden. */
export function isActionHidden(layout: ActionLayout, id: string): boolean {
  return CLIENT_IDS.has(id) ? !layout.shown.includes(id) : layout.hidden.includes(id);
}

/** The switch: turns the button on or off in the layout. */
export function setActionShown(layout: ActionLayout, id: string, on: boolean): ActionLayout {
  const without = (l: string[]) => l.filter((x) => x !== id);
  if (CLIENT_IDS.has(id)) return { ...layout, shown: on ? [...without(layout.shown), id] : without(layout.shown) };
  return { ...layout, hidden: on ? without(layout.hidden) : [...without(layout.hidden), id] };
}

// cap: budget button label of 24 characters is what fits one action button at the narrowest layout; a taste limit, not a game one
export const LABEL_MAX = 24;
// cap: budget a button's command of 120 characters, under the game's queued command line of 255 bytes (pendcmd text[255]); owner may raise to 255
export const COMMAND_MAX = 120;

/** One line, no control characters, capped: what a custom button may hold. */
export function cleanLine(s: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\r\n\t]+/g, " ").replace(/[\x00-\x1f\x7f]/g, "").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** A stored layout read defensively: anything malformed falls back to the default for that field. */
export function readLayout(raw: unknown): ActionLayout {
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_ACTION_LAYOUT };
  const r = raw as Record<string, unknown>;
  const custom: CustomAction[] = [];
  const seen = new Set<string>();
  for (const c of Array.isArray(r.custom) ? r.custom : []) {
    if (typeof c !== "object" || c === null) continue;
    const { id, label, command } = c as Record<string, unknown>;
    if (typeof id !== "string" || !id.startsWith("custom:") || seen.has(id)) continue;
    if (typeof label !== "string" || typeof command !== "string") continue;
    const l = cleanLine(label, LABEL_MAX);
    const cmd = cleanLine(command, COMMAND_MAX);
    if (!l || !cmd) continue;
    seen.add(id);
    custom.push({ id, label: l, command: cmd });
  }
  return {
    order: [...new Set(strings(r.order))],
    hidden: [...new Set(strings(r.hidden))],
    custom,
    spells: r.spells !== false,
    hiddenSpells: [...new Set(strings(r.hiddenSpells))],
    shown: [...new Set(strings(r.shown))].filter((id) => CLIENT_IDS.has(id)),
    ...(r.bars !== undefined ? { bars: readBars(r.bars) } : {}),
  };
}

/** The next free custom id. */
export function nextCustomId(layout: ActionLayout): string {
  let n = 1;
  const taken = new Set(layout.custom.map((c) => c.id));
  while (taken.has(`custom:${n}`)) n++;
  return `custom:${n}`;
}

/** Every button id the editor lists, in display order: the saved order first, then anything new in catalog order. */
export function orderedIds(layout: ActionLayout, lead: readonly string[] = []): string[] {
  const all = [...ACTIONS.map((a) => a.id), ...CLIENT_ACTIONS.map((a) => a.id), ...layout.custom.map((c) => c.id)];
  const known = new Set(all);
  const saved = layout.order.filter((id) => known.has(id));
  // The phone's lead (Sneak, Hide first) applies only while the player hasn't ordered the buttons.
  const head = saved.length > 0 ? saved : lead.filter((id) => known.has(id));
  return [...head, ...all.filter((id) => !head.includes(id))];
}

/** Moves `id` one place up (-1) or down (+1) in the full order. */
export function moveId(layout: ActionLayout, id: string, by: -1 | 1): ActionLayout {
  const order = orderedIds(layout);
  const i = order.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return layout;
  [order[i], order[j]] = [order[j], order[i]];
  return { ...layout, order };
}

/** Puts `id` at position `index` of the full order (a drop): the others keep their order and close up around it. */
export function moveTo(layout: ActionLayout, id: string, index: number): ActionLayout {
  const order = orderedIds(layout);
  const i = order.indexOf(id);
  if (i < 0) return layout;
  const j = Math.max(0, Math.min(order.length - 1, index));
  if (i === j) return layout;
  order.splice(i, 1);
  order.splice(j, 0, id);
  return { ...layout, order };
}

/** One button on the panel. */
export interface PanelButton {
  id: string;
  label: string;
  /** Skin icon id; custom buttons have none. */
  icon?: string;
  /** Separator logic: a change of group draws one. */
  group: string;
  /** The lines a press sends; empty = shown dimmed (a custom `{target}` with nobody here). */
  commands: string[];
  hot?: boolean;
  /** The label where the bar is narrow (the phone row). */
  short?: string;
  /** The tooltip while `commands` is empty, when the button says why. */
  idle?: string;
  /** Answered by the client, not sent to the game (`CLIENT_ACTIONS`); `commands` is empty. */
  client?: boolean;
}

/**
 * The panel's buttons: the room-filtered catalog (`visibleActions`) and the custom buttons, in the player's order, hidden
 * ones out. A custom button that needs `{target}` with nothing here stays, dimmed, so the panel doesn't jump.
 */
export function arrangeButtons(visible: readonly ResolvedAction[], layout: ActionLayout, state: ActionRoomState & { inCombat?: boolean },
  lead: readonly string[] = [], clientAvailable: ReadonlySet<string> = new Set()): PanelButton[] {
  const byId = new Map(visible.map((v) => [v.def.id, v]));
  const custom = new Map(layout.custom.map((c) => [c.id, c]));
  const target = attackTarget(state);
  const out: PanelButton[] = [];
  for (const id of orderedIds(layout, lead)) {
    if (isActionHidden(layout, id)) continue;
    const client = CLIENT_ACTIONS.find((a) => a.id === id);
    if (client) {
      // Offered only where the client has something to do (Next character: two or more characters in the window).
      if (clientAvailable.has(id)) out.push({ id, label: client.label, icon: client.icon, group: "client", commands: [], client: true });
      continue;
    }
    const v = byId.get(id);
    if (v) {
      out.push({ id, label: v.def.label, icon: v.def.icon, group: v.def.group, commands: v.commands, short: v.def.short, idle: v.def.idle, hot: id === "attack" && !!state.inCombat });
      continue;
    }
    const c = custom.get(id);
    if (!c) continue;
    const needs = c.command.includes("{target}");
    out.push({ id, label: c.label, group: "custom", commands: needs && !target ? [] : [resolveCommand(c.command, target)] });
  }
  return out;
}

/** A Spells-group button. `pick` = the press asks who to cast it on (a user-reach spell with other players here). */
export interface SpellButton {
  short: string;
  label: string;
  /** The line a press sends; null = nothing to cast it on (an attack spell with no monster here). */
  command: string | null;
  /** Players here the spell can go on, besides the caster; empty = a press casts at once. */
  pick: string[];
  /** The bare command reaches the caster: the pick offers "Me". */
  self: boolean;
}

/**
 * The Spells group (owner question #7): the character's known spells, hidden ones out. Aimed by the engine's spell data
 * (`selfCast`, `onMonster`; engine `net/selfView.ts` spellAim): a spell that takes a monster and can't go on the caster is cast
 * at the attack target (`c <spell> <monster>`), a room spell bare, a self-castable one bare (`_CAST_NO_TARGET`, as the buff
 * runner does) or, when it can reach another player and one is here, on whoever the player taps. A user-reach spell that
 * can't be cast bare needs a player here. Anything else (an item spell) needs a target word: it shows, dimmed. An older
 * engine without the two flags gets the attack/room split only. `kai`: the character's pool is KAI, so every power goes as
 * `invo` (automation/combat.ts castVerb), not `c` (the KAI-must-invoke refusal).
 */
export function spellButtons(spells: readonly KnownSpell[] | null, layout: ActionLayout, state: ActionRoomState,
  self: string, kai = false): SpellButton[] {
  if (!layout.spells || !spells) return [];
  const hidden = new Set(layout.hiddenSpells);
  return spells.filter((s) => !hidden.has(s.short)).map((s) => aimSpell(s, state, self, kai));
}

/**
 * One spell aimed as the Spells group aims it (above); shared with a bar's spell slot (SYS-platform-beta/v15-bar-slot-kinds).
 */
export function aimSpell(s: KnownSpell, state: ActionRoomState, self: string, kai = false): SpellButton {
  const me = self.trim().toLowerCase();
  const others = state.occupants?.players.map(bareName).filter((p) => p.toLowerCase() !== me) ?? [];
  const target = attackTarget(state);
  const b = { short: s.short, label: s.name };
  const bare = `${castVerb({ kai })} ${s.short}`; // a kai pool invokes (actions-kai-invoke, owner s694)
  if (s.attack === "room") return { ...b, command: bare, pick: [], self: true };
  const selfCast = s.selfCast ?? s.attack !== "monster";
  const onMonster = s.onMonster ?? s.attack === "monster";
  if (s.attack === "monster" || (onMonster && !selfCast)) return { ...b, command: target ? `${bare} ${target}` : null, pick: [], self: false };
  if (selfCast) return { ...b, command: bare, pick: s.onUser ? others : [], self: true };
  if (s.onUser) return { ...b, command: others.length > 0 ? bare : null, pick: others, self: false };
  return { ...b, command: null, pick: [], self: false };
}

/** The account's store: one layout per lower-cased character name. */
export interface ActionStore {
  v: 1;
  characters: Record<string, ActionLayout>;
}

export const actionsKey = (account: string) => `lazarusmud.actions.${account}`;
export const ownerOf = (characterName: string) => characterName.trim().toLowerCase();

export function readStore(raw: unknown): ActionStore {
  const out: ActionStore = { v: 1, characters: {} };
  const chars = (raw as { characters?: unknown } | null)?.characters;
  if (typeof chars !== "object" || chars === null) return out;
  for (const [k, v] of Object.entries(chars)) out.characters[k] = readLayout(v);
  return out;
}

export function loadStore(account: string | null, storage: () => Storage = () => localStorage): ActionStore {
  if (!account) return { v: 1, characters: {} };
  try {
    return readStore(JSON.parse(storage().getItem(actionsKey(account)) ?? "null"));
  } catch {
    return { v: 1, characters: {} };
  }
}

export function saveStore(account: string | null, store: ActionStore, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(actionsKey(account), JSON.stringify(store));
  } catch {
    // Private mode or a full quota: the layout lasts for this page.
  }
}

/** The character's layout; the default until one is saved (or while the name is not yet known). */
export function layoutOf(store: ActionStore, characterName: string): ActionLayout {
  return store.characters[ownerOf(characterName)] ?? DEFAULT_ACTION_LAYOUT;
}
