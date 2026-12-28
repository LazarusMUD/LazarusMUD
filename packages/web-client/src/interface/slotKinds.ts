import { ACTIONS, CLIENT_ACTIONS, ITEM_VERBS } from "@lazarus/automation/model/actions/catalog";
import { worldVerb } from "@lazarus/automation/automation/worldCommand";
import type { GameState, KnownSpell } from "@lazarus/automation/model/stream/game-state";
import { castVerb } from "@lazarus/automation/automation/combat";
import { actionCommands, attackTarget, type ActionRoomState } from "../actions/filter.js";
import { aimSpell, cleanLine, LABEL_MAX } from "../actions/layout.js";
import { bareName, hereList } from "@lazarus/automation/model/occupants";
import { spellReach } from "./spellIcons/slotIcon.js";
import { resolveCommand, TARGET_TOKEN } from "../keybinds/bindings.js";
import { helpCandidates, type HelpWhere } from "./helpTarget.js";
import { slotKind, type BarSlot, type SlotScreen, type SlotSwitch, type SpellOn, type SpellSlot, type TravelSlot } from "./bars.js";

/**
 * SYS-platform-beta/v15-bar-slot-kinds (AB3, owner s698/s699; plan `mmud/docs/ideas/ui-v15-talk.md`, page v4 "What a slot
 * can hold"): what a press of each kind of slot does, and when the slot dims in place. A slot sends a line the player could
 * type (a typed line, a spell as the Spells group casts it, an item verb), presses a named client action (a screen, a
 * client switch) or stands in for an Actions panel button (a Game Action, v15-bars-move-over). Rule 2: a slot dims only
 * on what the game told this player (the occupants frame, the `self` push's spells and mana, the last pack listing); with
 * no such fact yet it stays lit and the game answers the line. A dimmed slot sends nothing and says why. Nothing here hides, adds or moves a slot.
 *
 * A Sequence (`v15-bar-sequence-slots`) sends its lines in order, each as a Typed Line would; it dims when its first line
 * dims, and when a later `{target}` line has no one to aim at (it would send a bare attack, F-162).
 * A Travel slot (`v15-bar-travel-slots`) never dims: a press starts its place or loop, or opens Travel on it (`travelSlot.ts`).
 * A Spell Book screen slot (v15-spellbook-screen) never dims: the screen sends `spells` / `powers` and the game answers.
 * Not here (own row): the Shop joins SLOT_SCREENS with its row (it dims outside a shop room).
 */

/** What the slot reads: the game state plus the room facts the action bar reads (`filter.ts`) and the client's switches. */
export interface SlotFacts {
  state: Pick<GameState, "spells" | "ma" | "poolLabel" | "inventory" | "inventorySeen" | "characterName" | "caps"> & Partial<Pick<GameState, "party">> & ActionRoomState;
  /** Whether each client switch has something to do now (Step Back: a run with a room behind it; Next Character: another one). */
  switches: Readonly<Record<SlotSwitch, boolean>>;
  /** The Help Target (v15-help-target) and where they are; absent or "none": spells aim as the Spells group does. */
  help?: { name: string | null; where: HelpWhere };
  /** The Bar Sets there are and the one shown (v15-bar-sets-pages slice 2); absent: a Set key does nothing. */
  sets?: { list: readonly { id: string; name: string }[]; shown: string };
}

/** `lines`: more than one line on one press: a Sequence, or a Game Action as its Actions button does (Get Coins, Deposit All). */
export type SlotDoes = { send: string } | { lines: string[] } | { screen: SlotScreen } | { client: SlotSwitch } | { trip: TravelSlot } | { set: string } | { ask: AskChoice[] };
/** v15-slot-editor-redesign "Ask each time": one choice of the short list a press opens (You first, then who is here). */
export interface AskChoice { label: string; send: string }

/** The keys that pick from an Ask list: 1-9 then 0 (the tenth), on the top row or the number pad. */
const ASK_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
/** The key shown beside the n-th choice (0-based), or null past the tenth. */
export const askDigit = (n: number): string | null => ASK_DIGITS[n] ?? null;
/**
 * SYS-platform-beta/v15-ask-list-digits: which choice of an open Ask list (`count` choices) this key picks, 0-based; null leaves
 * the key alone (a digit past the list, a held or modified key, an IME, or typing in a text field).
 */
export function askPick(p: { code: string; count: number; repeat: boolean; modified: boolean; composing: boolean; typing: boolean }): number | null {
  if (p.repeat || p.modified || p.composing || p.typing) return null;
  const face = p.code.startsWith("Digit") ? p.code.slice(5) : p.code.startsWith("Numpad") ? p.code.slice(6) : "";
  const n = face.length === 1 ? ASK_DIGITS.indexOf(face) : -1;
  return n >= 0 && n < p.count ? n : null;
}

/**
 * A press: what it does, or (dimmed) the plain reason it does nothing now. Exactly one of the two is set. `help`: the line goes
 * on the Help Target (v15-help-target), so a press inside the window is held (`pressHelp`) rather than sent.
 */
export type SlotPress = { does: SlotDoes; dim: null; help?: string } | { does: null; dim: string; help?: string };

const lit = (does: SlotDoes): SlotPress => ({ does, dim: null });
const dim = (why: string): SlotPress => ({ does: null, dim: why });

// The greyed tooltip the Actions panel already uses for an Attack with no one here (modules/controls.tsx).
export const NO_TARGET = "No target here";
/** A spell that only goes on another player, with no one to pick (spellbook-cast-choose-target). */
export const NO_ONE = "No one to cast on";
export const NO_COINS = "No coins here";
export const CANT = "Your character can't do this";

/**
 * A spell the Help Target takes: one that can go on another player (`onUser`), never on a monster (`onMonster`: target kind 8,
 * the bolts and curses, `spellAim`) and not a debuff (`harmful`: glitterdust, song of ugliness). Those keep their own aim.
 */
const helpsOthers = (s: KnownSpell): boolean => !!s.onUser && !(s.onMonster ?? s.attack === "monster") && !s.attack && !s.harmful;

/**
 * The players a Choose list offers (SYS-platform-beta/party-sneaked-member-not-pickable, main s826): those seen here, then every
 * party member not among them. A member who sneaked in quietly is held off the Here list until a look or a line shows them
 * (engine party-sneak-member-seen-acting, vanilla), yet the panel shows them; offering them reveals nothing the roster didn't.
 * One who is not here gets the game's own refusal. Never you; each name once.
 */
function askPlayers(state: SlotFacts["state"], me: string): string[] {
  const here = (state.occupants?.players.map(bareName) ?? []).filter((p) => p.toLowerCase() !== me);
  const seen = new Set(here.map((p) => p.toLowerCase()));
  const members = helpCandidates(state.party, state.characterName ?? "").filter((m) => !seen.has(m.toLowerCase()));
  return [...here, ...members];
}

/** The list of who: You (a spell that can go on you), then each player. */
const whoChoices = (bare: string, selfCast: boolean, players: readonly string[]): AskChoice[] =>
  [...(selfCast ? [{ label: "You", send: bare }] : []), ...players.map((p) => ({ label: p, send: `${bare} ${p}` }))];

/**
 * A spell cast as the Spells group aims it (a Spell slot). The `self` push
 * lists the spells this character knows; before it comes there is no fact, so the press stays lit and the game answers.
 */
export function spellPress(spell: string, state: SlotFacts["state"], help?: SlotFacts["help"], on?: SpellOn, who?: string): SlotPress {
  const known = state.spells?.find((s) => s.short.toLowerCase() === spell.toLowerCase());
  if (state.spells && !known) return dim("Not one of your spells");
  // vellum-key-reason-cut: the pool's word, never the prompt's own label (the game's prompt says MA, which read as a cut "mana").
  const kai = state.poolLabel === "KAI";
  if (known && state.ma !== null && state.ma < known.mana) return dim(`Not enough ${kai ? "kai" : "mana"}`);
  if (!known) return lit({ send: `${castVerb({ kai })} ${spell}` });
  const bare = `${castVerb({ kai })} ${known.short}`;
  const aimed = () => {
    const a = aimSpell(known, state, state.characterName ?? "", kai);
    return a.command ? lit({ send: a.command }) : dim(NO_TARGET);
  };
  const c = castsOnChoices(known);
  if ("fixed" in c) return aimed();
  const pick = on && c.choices.includes(on) ? on : c.filled;
  const selfCast = known.selfCast ?? known.attack !== "monster";
  switch (pick) {
    case "target":
      return aimed();
    case "you":
      return lit({ send: bare });
    case "help":
      // v15-help-target (owner pick E, s732): a spell that can go on another player goes on the Help Target; away, it dims and
      // sends nothing (never on you). Inside the window (`HELP_GRACE_MS`) the key stays as it was and a press is held. With no
      // Help Target picked it goes as the Spells group aims it (on you for a spell that can go on you).
      if (help?.name && help.where !== "none") {
        if (help.where === "away") return { does: null, dim: `${help.name} isn't here`, help: help.name };
        return { does: { send: `${bare} ${help.name}` }, dim: null, help: help.name };
      }
      return selfCast ? lit({ send: bare }) : aimed();
    case "name": {
      if (!who) return aimed();
      // No occupants frame yet: no fact, so the key stays lit and the game answers (rule 2).
      const here = state.occupants ? state.occupants.players.map(bareName).some((p) => p.toLowerCase() === who.toLowerCase()) : true;
      return here ? lit({ send: `${bare} ${who}` }) : dim(`${who} isn't here`);
    }
    case "ask": {
      const me = (state.characterName ?? "").trim().toLowerCase();
      const list: AskChoice[] = known.onMonster ?? known.attack === "monster"
        ? hereList(state).monsters.map((m) => ({ label: m, send: `${bare} ${m}` }))
        : whoChoices(bare, selfCast, askPlayers(state, me));
      if (list.length === 0) return dim(NO_TARGET);
      return list.length === 1 ? lit({ send: list[0]!.send }) : lit({ ask: list });
    }
  }
}

/**
 * The Spell Book's Cast (SYS-platform-beta/spellbook-cast-choose-target, owner s836). A spell with one sensible target (you, the
 * party, the room, the monster you attack) goes as a key sends it. One that can go on another player opens the keys' list: You,
 * then the Help Target while here, then everyone else. With no one else about, one that can go on you is cast on you, unless it
 * harms: that is never sent at you without a pick.
 */
export function bookPress(spell: string, state: SlotFacts["state"], help?: SlotFacts["help"]): SlotPress {
  const known = state.spells?.find((s) => s.short.toLowerCase() === spell.toLowerCase());
  const plain = spellPress(spell, state);
  if (!known || spellReach(known) !== "one") return plain;
  // Too little mana stops any cast; having no one to aim at is this function's own question.
  if (plain.dim !== null && plain.dim !== NO_TARGET) return plain;
  const others = askPlayers(state, (state.characterName ?? "").trim().toLowerCase());
  const first = help?.name && help.where !== "away" ? others.find((p) => p.toLowerCase() === help.name!.toLowerCase()) : undefined;
  const players = first ? [first, ...others.filter((p) => p !== first)] : others;
  const bare = `${castVerb({ kai: state.poolLabel === "KAI" })} ${known.short}`;
  const list = whoChoices(bare, known.selfCast ?? known.attack !== "monster", players);
  if (list.length === 0) return dim(NO_ONE);
  return players.length === 0 && helpsOthers(known) ? lit({ send: bare }) : lit({ ask: list });
}

/**
 * SYS-platform-beta/v15-slot-editor-redesign (Casts on, owner s756): what a Spell key may cast on, from the spell's own target
 * data (`spellReach`: the same facts `aimSpell` reads); the client never guesses. A spell that only goes on you, on the party
 * or on the room has no choice. `filled` is the one a new key gets, so it works with no extra step.
 */
export function castsOnChoices(s: KnownSpell): { fixed: string } | { choices: SpellOn[]; filled: SpellOn } {
  const reach = spellReach(s);
  if (reach === "room") return { fixed: "The whole room" };
  if (reach === "party") return { fixed: "Your party" };
  if (reach === "self") return { fixed: "You" };
  if (reach === "foe") return { choices: ["target", "ask"], filled: "target" };
  const selfCast = s.selfCast ?? s.attack !== "monster";
  if (!helpsOthers(s)) return { choices: ["ask", "name"], filled: "ask" };
  return { choices: selfCast ? ["help", "you", "ask", "name"] : ["help", "ask", "name"], filled: "help" };
}

export const SPELL_ON_NAMES: Record<SpellOn, string> = {
  you: "You",
  help: "Help Target",
  ask: "Ask each time",
  name: "A player you name",
  target: "The monster you're attacking",
};

/**
 * The words under a Spell key's name saying who it hits, one short word so it never cuts off (owner s823; replaced the
 * reach badge, owner s756): "Self", "Party", "Room", "Choose" (Ask each time), or the bare name ("Brannoc"); null = nothing to say (an attack spell on the monster you're attacking, a spell not known yet).
 */
export function castsOnWords(slot: SpellSlot, spells: readonly KnownSpell[] | null, help?: SlotFacts["help"]): string | null {
  const known = spells?.find((s) => s.short.toLowerCase() === slot.spell.toLowerCase());
  if (!known) return null;
  const c = castsOnChoices(known);
  if ("fixed" in c) return c.fixed === "You" ? "Self" : c.fixed === "Your party" ? "Party" : "Room";
  const pick = slot.on && c.choices.includes(slot.on) ? slot.on : c.filled;
  const selfCast = known.selfCast ?? known.attack !== "monster";
  switch (pick) {
    case "target": return null;
    case "you": return "Self";
    case "ask": return "Choose";
    case "name": return slot.who ? slot.who : null;
    case "help": return help?.name && help.where !== "none" ? help.name : selfCast ? "Self" : null;
  }
}

export function pressSlot(slot: BarSlot, facts: SlotFacts): SlotPress {
  const { state } = facts;
  switch (slot.kind) {
    case undefined:
    case "line": {
      // `{target}` with no one on Here: a bare attack only restarts a remembered fight (F-162), so the slot dims instead.
      const target = attackTarget(state);
      if (target === null && slot.line.includes(TARGET_TOKEN)) return dim(NO_TARGET);
      return lit({ send: resolveCommand(slot.line, target) });
    }
    case "spell":
      return spellPress(slot.spell, state, facts.help, slot.on, slot.who);
    case "item": {
      // Dims only once a pack listing was read and the item is not in it (worn or carried).
      const want = slot.item.toLowerCase();
      const has = state.inventory.some((i) => i.name.toLowerCase() === want);
      return state.inventorySeen > 0 && !has ? dim("Not in your pack") : lit({ send: itemLine(slot) });
    }
    case "action": {
      // As the Actions button: hidden there without the capability (the engine's `capabilities`; none yet = lit), greyed with
      // nothing to act on (no one to attack, no coins on the ground, not in a bank with coins).
      const def = ACTIONS.find((a) => a.id === slot.action);
      if (!def) return dim(NO_TARGET);
      if (def.requires && state.caps && !state.caps.includes(def.requires)) return dim(CANT);
      const lines = actionCommands(def, state);
      if (lines.length === 0) return dim(def.idle ?? (def.when === "coinsOnGround" ? NO_COINS : NO_TARGET));
      return lit(lines.length === 1 ? { send: lines[0] } : { lines });
    }
    case "sequence": {
      const target = attackTarget(state);
      if (target === null && slot.lines.some((l) => l.includes(TARGET_TOKEN))) return dim(NO_TARGET);
      return lit({ lines: slot.lines.map((l) => resolveCommand(l, target)) });
    }
    case "screen":
      return lit({ screen: slot.screen });
    case "client":
      return facts.switches[slot.action] ? lit({ client: slot.action }) : dim(SWITCH_IDLE[slot.action]);
    case "travel":
      return lit({ trip: slot });
    case "set":
      // v15-bar-sets-pages slice 2: shows the named set; greyed while it is the one shown, or once it is gone.
      if (!facts.sets?.list.some((x) => x.id === slot.set)) return dim("No such Bar Set");
      return facts.sets.shown === slot.set ? dim("Already shown") : lit({ set: slot.set });
  }
}

const SWITCH_IDLE: Record<SlotSwitch, string> = {
  stepback: "No room to go back to",
  nextchar: "No other character to switch to",
};

/** The names a kind's form offers (glossary: Action Bars). */
export const KIND_NAMES: Record<NonNullable<BarSlot["kind"]>, string> = {
  line: "Typed Line",
  spell: "Spell",
  item: "Item",
  screen: "Screen",
  client: "Client Action",
  action: "Game Action",
  sequence: "Sequence",
  travel: "Travel",
  set: "Bar Set",
};
/** The game buttons a Game Action slot offers: the Actions panel's catalog, by its button names. */
export const GAME_ACTION_NAMES: Record<string, string> = Object.fromEntries(ACTIONS.map((a) => [a.id, a.label]));

export const SCREEN_NAMES: Record<SlotScreen, string> = { pack: "Pack", stats: "Stat Sheet", spells: "Spell Book", bank: "Bank" };
export const SWITCH_NAMES: Record<SlotSwitch, string> = Object.fromEntries(
  CLIENT_ACTIONS.filter((a) => a.id === "nextchar" || a.id === "stepback").map((a) => [a.id, a.label]),
) as Record<SlotSwitch, string>;
/** Each item verb's declared command (catalog `resolvesTo`), for the world's spelling (client-actions-world-spellings). */
const VERB_RESOLVES: Record<string, string> = Object.fromEntries(ITEM_VERBS.map((v) => [v.command, v.resolvesTo]));
/** The line an Item slot sends: its verb as the game reads it, then the item. */
export const itemLine = (slot: { verb: string; item: string }): string => `${worldVerb(slot.verb, VERB_RESOLVES[slot.verb] ?? "")} ${slot.item}`;
export const VERB_NAMES: Record<string, string> = Object.fromEntries(ITEM_VERBS.map((v) => [v.command, v.label]));

/** v15-shop-screen: a Game Action Shop slot opens the Shop when lit (the Shop sends its `list` as it opens). */
export const opensShop = (slot: BarSlot): boolean => slotKind(slot) === "action" && (slot as { action?: string }).action === "shop";

/** A slot's hover text when lit: what a press does, in the player's words. */
export function slotTitle(slot: BarSlot, press: SlotPress, sets: readonly { id: string; name: string }[] = []): string {
  if (press.dim !== null) return press.dim;
  const d = press.does;
  if (opensShop(slot)) return "Opens the Shop";
  if ("send" in d) return `Sends: ${d.send}`;
  if ("lines" in d) return `Sends: ${d.lines.join(" · ")}`;
  if ("screen" in d) return `Opens ${d.screen === "bank" ? "the" : "your"} ${SCREEN_NAMES[d.screen]}`;
  if ("trip" in d) return d.trip.trip === "loop" ? `Starts the loop ${d.trip.name}` : `Travels to ${d.trip.name}`;
  if ("ask" in d) return "Asks who to cast on";
  if ("set" in d) { const set = d.set; return `Shows your Bar Set ${sets.find((x) => x.id === set)?.name ?? ""}`.trim(); }
  return slotKind(slot) === "client" && d.client === "stepback" ? "Stop the run and go back one room" : "Switch to your next character";
}

/**
 * SYS-platform-beta/v15-slot-editor-redesign: the label a pick fills in (a spell's short name, what players type; an item's verb
 * and name; an action's, screen's, place's or set's own name; a line's text).
 */
export function autoLabel(slot: BarSlot, sets: readonly { id: string; name: string }[] = []): string {
  const fit = (t: string) => cleanLine(t, LABEL_MAX);
  switch (slot.kind) {
    case undefined:
    case "line": return fit(slot.line);
    case "spell": return fit(slot.spell);
    case "item": return fit(`${VERB_NAMES[slot.verb] ?? slot.verb} ${slot.item}`);
    case "screen": return SCREEN_NAMES[slot.screen];
    case "client": return SWITCH_NAMES[slot.action];
    case "action": return GAME_ACTION_NAMES[slot.action] ?? slot.label;
    case "sequence": return fit(slot.lines.join(" · "));
    case "travel": return fit(slot.name);
    case "set": return fit(sets.find((x) => x.id === slot.set)?.name ?? slot.label);
  }
}

/** A slot with its filled-in label, unless the player typed their own (`labelSet`), which stays theirs. */
export const relabel = (slot: BarSlot, sets: readonly { id: string; name: string }[] = []): BarSlot =>
  slot.labelSet ? slot : { ...slot, label: autoLabel(slot, sets) || slot.label };
