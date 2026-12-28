import type { GameState, KnownSpell } from "@lazarus/automation/model/stream/game-state";
import { givenName } from "@lazarus/automation/model/party";
import { REFRESH_MS } from "@lazarus/automation/automation/buffReport";
import type { SpellSlot } from "./bars.js";
import { spellOnYou } from "./buffChips.js";
import { castsOnChoices, type SlotFacts } from "./slotKinds.js";

/**
 * SYS-platform-beta/v15-bar-live-states (Action Bar v2 P2, owner pick s756: style 1, ring + corner tag; page
 * https://claude.ai/artifact/Vy8pV1f9pXTjeF1uCzjrMw). Who a Spell key's spell is on now, drawn only from what the client was
 * told (ADR-0021: restyle, never reveal):
 * - on you: the `self` push's `upLines` (the lines `st` prints, resynced every prompt) and the server's name for each
 *   (`upSpells`, `spellOnYou`). A spell with no status line never lights.
 * - on another player or the party: only that member's own report on the party channel (`partyBuffs`, automation/buffReport.ts),
 *   from a member still in the party, and only while it is fresh. A member with no fresh report is not known: never counted
 *   as "off", never guessed.
 * Two spells can share a line (live-keys-shared-line-names): the names say which one is up, yours (`upSpells`) and a member's (its
 * report's `named`). An older server sends no names: then spells that share a line light together.
 * No durations or cooldowns: the game sends none.
 */
export type KeyOn = { who: "you" } | { who: "one"; name: string } | { who: "party"; on: number; of: number };

/**
 * A member's report older than this is no longer known (the pick page: an old share fades back to unknown). Reports
 * come on change and every `REFRESH_MS`; two missed refreshes and a half (a reload, a slow link) is the margin.
 */
export const SHARE_STALE_MS = REFRESH_MS * 2.5;

export interface OnFacts {
  state: Pick<GameState, "spells" | "upLines" | "upSpells" | "party" | "partyBuffs" | "characterName">;
  help?: SlotFacts["help"];
  now: number;
}

const find = (spells: readonly KnownSpell[] | null, short: string): KnownSpell | undefined =>
  spells?.find((s) => s.short.toLowerCase() === short.toLowerCase());

/** The party's other members (given names, not invitees, not you). */
function others(state: OnFacts["state"]): string[] {
  const me = givenName(state.characterName ?? "").toLowerCase();
  return (state.party?.members ?? []).filter((m) => !m.invited).map((m) => givenName(m.name)).filter((n) => n.toLowerCase() !== me);
}

/** Whether `name`'s own fresh report lists `spell` (its line, under its name when the report carries names): true / false, or null when there is no fresh report from a party member. */
function sharedOn(f: OnFacts, name: string, spell: KnownSpell): boolean | null {
  const who = name.toLowerCase();
  if (!others(f.state).some((n) => n.toLowerCase() === who)) return null;
  const rep = Object.prototype.hasOwnProperty.call(f.state.partyBuffs, who) ? f.state.partyBuffs[who] : undefined;
  if (!rep || !Array.isArray(rep.up) || !(f.now - rep.at <= SHARE_STALE_MS)) return null;
  return rep.up.some((line, i) => line === spell.upLine && (!rep.named || rep.named[i] === spell.name));
}

/** Who the key's spell is on now; null = nothing known to show. */
export function keyOn(slot: SpellSlot, f: OnFacts): KeyOn | null {
  const known = find(f.state.spells, slot.spell);
  if (!known?.upLine) return null;
  const onMe = spellOnYou(known, f.state);
  const me: KeyOn | null = onMe ? { who: "you" } : null;
  const one = (name: string | null | undefined): KeyOn | null => (name && sharedOn(f, name, known) ? { who: "one", name } : null);
  const c = castsOnChoices(known);
  if ("fixed" in c) {
    if (c.fixed === "You") return me;
    if (c.fixed !== "Your party") return null; // a room spell: nothing stays on anyone the client is told of
    const shared = others(f.state).map((n) => sharedOn(f, n, known)).filter((v): v is boolean => v !== null);
    if (shared.length === 0) return me; // solo, or no member shares: only you are known
    const on = shared.filter(Boolean).length + (onMe ? 1 : 0);
    return on === 0 ? null : { who: "party", on, of: shared.length + 1 };
  }
  const pick = slot.on && c.choices.includes(slot.on) ? slot.on : c.filled;
  const selfCast = known.selfCast ?? known.attack !== "monster";
  switch (pick) {
    case "target": return null;
    case "you": return me;
    case "ask": return me; // its list starts with You; who else it went on isn't the key's to say
    case "name": return one(slot.who);
    case "help": return f.help?.name && f.help.where !== "none" ? one(f.help.name) : selfCast ? me : null;
  }
}

/** The corner tag's text: "You", the person's initial; a party tag is dots (`KeyOn.on` of `of`). */
export const tagText = (on: KeyOn): string | null =>
  on.who === "you" ? "You" : on.who === "one" ? on.name.charAt(0).toUpperCase() : on.of > PARTY_DOTS ? `${on.on}/${on.of}` : null;

/** Party dots fit the corner up to this many; a bigger party's tag is "3/8". */
export const PARTY_DOTS = 6;

/** The hover / accessible words for the state. */
export function onWords(on: KeyOn): string {
  if (on.who === "you") return "On you now";
  if (on.who === "one") return `On ${on.name} now`;
  return `On ${on.on} of ${on.of} who share their spells`;
}
