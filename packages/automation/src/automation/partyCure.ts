import { givenName, type Party } from "../model/party.js";
import { tellAil, tellCure, type CureAil, type CureAsk, type PartyAil, type PartyTell } from "../model/partySignal.js";
import type { KnownSpell } from "../model/stream/game-state.js";

/**
 * SYS-platform-beta/automation-cures-beyond-poison-review (b), the party half (owner pick s686, ADR-0032 amendment): with "Cure
 * Held and Blind" on, a member's client frees a held member and cures a blind one, picked by the leader.
 *
 * - A client that would cure members says so in its `buffs` report (`frees` / `clearsSight`, like `heals`): the setting on and
 *   an instant spell for it that reaches a member (`curesParty`).
 * - A held or blind member tells the whole party (`ail`), saying `self` when its own client cures itself (`AilReporter`).
 * - The leader picks one curer (`CurePicker`): the member itself (`self`: nobody else acts), then the leader, then the first able
 *   member here by the party list (its report says it cures that, and it is in the leader's room); the leader asks that member
 *   with `cure`. Nobody able: nothing is asked, and the hold is today's (blind sends `wait`; a dropped held member, `heavy held`).
 * - A member the leader's move dropped held is out of the party, so it can't be told about on the party route: the leader knows
 *   it from `heavy held`, walks back first (`HeavyMembers.back`, `cureHeld`), and once there picks a curer as above.
 * - The cast is a typed `c <spell> <name>` from the curer's own client (`PartySupport`): decision 3, nothing on the channel acts.
 */

/** A spell that cures `ail` and reaches a member: instant, cast at a name or at the party. */
const reaches = (ail: CureAil) => (k: KnownSpell) =>
  (ail === "held" ? k.frees === true : k.clearsSight === true) && !k.lasting && (k.onUser === true || k.onParty === true);

/** What this client's `buffs` report says it cures for members: "Cure Held and Blind" on and a spell that reaches one. */
export const curesParty = (on: boolean, spells: readonly KnownSpell[]): { frees: boolean; clearsSight: boolean } => ({
  frees: on && spells.some(reaches("held")),
  clearsSight: on && spells.some(reaches("blind")),
});

/** The cheapest spell this client casts at a member for `ail` with the mana it has; undefined when none. */
export const memberCureSpell = (ail: CureAil, spells: readonly KnownSpell[], ma: number | null): KnownSpell | undefined =>
  ma === null ? undefined : spells.filter((k) => reaches(ail)(k) && k.mana <= ma).sort((a, b) => a.mana - b.mana)[0];

export interface AilView {
  party: Party | null;
  held: boolean;
  blind: boolean;
  /** This client cures itself of what it has (its own setting, spell or Cure Item). */
  self: boolean;
}

/**
 * The member's side: its held/blind state to the whole party when it changes (and to a member who joins, as `buffs` does).
 * Nothing while solo, and nothing to say while neither held nor blind and nothing was said before.
 */
export class AilReporter {
  private sent: string | null = null;
  private members = new Set<string>();

  next(v: AilView): PartyTell | null {
    const members = (v.party?.members ?? []).filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase());
    if (members.length === 0) {
      this.sent = null;
      this.members = new Set();
      return null;
    }
    const tell = tellAil(v.held, v.blind, v.self);
    const key = JSON.stringify(tell.signal);
    const joined = members.some((m) => !this.members.has(m));
    this.members = new Set(members);
    const clear = !v.held && !v.blind;
    if (key === this.sent && !(joined && !clear)) return null;
    if (this.sent === null && clear) return null;
    this.sent = key;
    return tell;
  }
}

export interface PickView {
  party: Party | null;
  /** This character's name. */
  self: string;
  roomPlayers: readonly string[];
  /** `GameState.partyAils`. */
  partyAils: Readonly<Record<string, PartyAil>>;
  /** `GameState.partyBuffs`: `frees` / `clearsSight` say that member's client cures that. */
  partyBuffs?: Readonly<Record<string, { up?: readonly string[]; frees?: true; clearsSight?: true }>>;
  /** Members our move dropped held, now in this room (`HeavyMembers.heldHere`): lower-cased given names. */
  heldHere?: readonly string[];
  spells: readonly KnownSpell[];
  ma: number | null;
}

/** A cure this client casts: at `who` (display name) for `ail`. */
export interface CureTarget {
  who: string;
  ail: CureAil;
}

/** The leader asks its pick again this long after, while that member is still held or blind (the curer may have been short). */
// cap: safety re-ask spacing (30 s) for a leader's `cure` pick still unanswered
export const ASK_AGAIN_MS = 30_000;

const cap = (k: string): string => `${k.charAt(0).toUpperCase()}${k.slice(1)}`;

/**
 * The leader's side: for each member held or blind here, the one curer. Returns the casts the leader makes itself and the
 * `cure` asks to send. Off ("Cure Held and Blind" off on the leader) it picks nobody: the leader's setting is the party's switch
 * for the pick, as Leading's settings are.
 */
export class CurePicker {
  /** Per "<member>:<ail>": whom it last asked and when. */
  private asked = new Map<string, { to: string; at: number }>();

  next(on: boolean, v: PickView, now: number): { mine: CureTarget[]; tells: PartyTell[] } {
    const mine: CureTarget[] = [];
    const tells: PartyTell[] = [];
    const party = v.party;
    const me = givenName(v.self).toLowerCase();
    if (!on || !party || party.following !== null) {
      this.asked.clear();
      return { mine, tells };
    }
    const here = new Set(v.roomPlayers.map((p) => givenName(p).toLowerCase()));
    const members = party.members.filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase());
    const live = new Set<string>();
    const want: { who: string; ail: CureAil; self: boolean }[] = [];
    for (const k of members) {
      const a = v.partyAils[k];
      if (!a || !here.has(k)) continue;
      if (a.held) want.push({ who: k, ail: "held", self: a.self });
      if (a.blind) want.push({ who: k, ail: "blind", self: a.self });
    }
    // A member our move dropped held is out of the list and can't send `ail`; it is here once we walked back.
    for (const k of v.heldHere ?? []) if (!want.some((w) => w.who === k && w.ail === "held")) want.push({ who: k, ail: "held", self: false });
    for (const w of want) {
      if (w.self) continue;
      const id = `${w.who}:${w.ail}`;
      live.add(id);
      if (memberCureSpell(w.ail, v.spells, v.ma)) {
        mine.push({ who: cap(w.who), ail: w.ail });
        continue;
      }
      const flag = w.ail === "held" ? "frees" : "clearsSight";
      const curer = members.find((k) => k !== w.who && k !== me && here.has(k) && v.partyBuffs?.[k]?.[flag] === true);
      if (!curer) continue;
      const last = this.asked.get(id);
      if (last && last.to === curer && now - last.at < ASK_AGAIN_MS) continue;
      this.asked.set(id, { to: curer, at: now });
      tells.push(tellCure(cap(curer), cap(w.who), w.ail));
    }
    for (const id of [...this.asked.keys()]) if (!live.has(id)) this.asked.delete(id);
    return { mine, tells };
  }
}

/**
 * The curer's side: the leader's asks to this client still standing: from the leader it follows, for a member still held or
 * blind by its last `ail` (or, held and dropped, not yet back in the list), in this room, and not over `ASK_AGAIN_MS` old twice.
 */
export function askedTargets(v: {
  party: Party | null; roomPlayers: readonly string[]; cureAsks: Readonly<Record<string, CureAsk>>; partyAils: Readonly<Record<string, PartyAil>>;
}, now: number): CureTarget[] {
  const leader = v.party?.following ? givenName(v.party.following).toLowerCase() : null;
  if (!leader) return [];
  const ask = v.cureAsks[leader];
  if (!ask || now - ask.at > 2 * ASK_AGAIN_MS) return [];
  const here = new Set(v.roomPlayers.map((p) => givenName(p).toLowerCase()));
  if (!here.has(ask.who)) return [];
  const listed = (v.party?.members ?? []).some((m) => !m.invited && givenName(m.name).toLowerCase() === ask.who);
  const a = v.partyAils[ask.who];
  if (listed && !(a && (ask.ail === "held" ? a.held : a.blind))) return [];
  return [{ who: cap(ask.who), ail: ask.ail }];
}

/**
 * The leader walks back to a member its move dropped held (`HeavyMembers.back(cureHeld)`) only when someone can free it there:
 * "Cure Held and Blind" on, and the leader itself casts a free at a member, or a member's report says it frees members.
 */
export const freesDropped = (on: boolean, v: { spells: readonly KnownSpell[]; ma: number | null; partyBuffs?: Readonly<Record<string, { up?: readonly string[]; frees?: true }>> }): boolean =>
  on && (memberCureSpell("held", v.spells, v.ma) !== undefined || Object.values(v.partyBuffs ?? {}).some((b) => b.frees === true));

/**
 * Held now, for `AilReporter`: a (`GameState.heldMoves`) since the last hold's wear-off line
 * (`freedLines`), and not over `HELD_TELL_MS` since that line (no wear-off line seen: a host bound, as `HeavyRejoin` frees a held
 * drop after `HELD_READY_MS`). The game says held only at a move tried: a follower learns it at its leader's move.
 */
export class HeldWatch {
  private end = -1;
  private freed = -1;
  private since: number | null = null;
  private moves = 0;

  next(v: { heldMoves?: number; freedLines?: number }, now: number): boolean {
    const moves = v.heldMoves ?? 0;
    const freed = v.freedLines ?? 0;
    if (this.freed < 0 || freed > this.freed) {
      this.end = moves;
      this.freed = freed;
      this.since = null;
    }
    if (moves <= this.end) return false;
    if (moves > this.moves || this.since === null) this.since = now;
    this.moves = moves;
    if (now - this.since > HELD_TELL_MS) {
      this.end = moves;
      this.since = null;
      return false;
    }
    return true;
  }
}

/** As `droppedMembers.ts` HELD_READY_MS (a run waits held at a move this long): a host bound, not a game rule. */
// cap: safety bound (180 s) on a held state with no wear-off line seen
export const HELD_TELL_MS = 180_000;

/** It cures itself of `ail` (`AilView.self`): "Cure Held and Blind" on and an instant spell for it that `c <spell>` alone aims at the caster. */
export const curesSelf = (on: boolean, ail: CureAil, spells: readonly KnownSpell[]): boolean =>
  on && spells.some((k) => (ail === "held" ? k.frees === true : k.clearsSight === true) && !k.lasting && k.selfCast === true);
