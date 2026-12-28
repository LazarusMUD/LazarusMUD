import { leadsParty, type Party } from "../model/party.js";
import { MAX_DEADLY_MONSTERS } from "@lazarus/protocol/partySignal";
import { keepDeadly, type PartyTell } from "../model/partySignal.js";
import type { GameState } from "../model/stream/game-state.js";
import { deadlyMonsters, type DeadlyMonsters, type LethalWho, type SpawnTable, whoMark } from "../nav/catalog.js";

/**
 * SYS-platform-beta/way-round-every-trip (ADR-0032 amendment, owner s851): Go Around Deadly Rooms counts a room as deadly when it
 * is deadly for anyone in the party. Each member's client works out its own deadly monsters and tells the leader which they are:
 * no HP, armour or resistance, and no rooms. The leader's client works out the rooms (`roundDangers`).
 */

// cap: engineering the soonest the same list goes to the same leader again
export const RESEND_MS = 10_000;

/**
 * The member's side: sent on joining, to a new leader, and when the list changes. A leader whose page reloaded lost the lists
 * and no party push tells the members so, but its client sends its own `buffs` report then (buffReport.ts): the list goes again after
 * each of those, at most once in `RESEND_MS`. Never to anyone while leading, alone, or before the character's HP is known.
 */
export class DeadlyReporter {
  private sent: { leader: string; list: DeadlyMonsters; at: number; heard: unknown } | null = null;
  private judged: { table: SpawnTable; mark: string; list: DeadlyMonsters } | null = null;

  /** The character's own lists, judged again only when what they depend on changed (a hundred runners share one thread). */
  private list(table: SpawnTable, who: LethalWho): DeadlyMonsters {
    const mark = whoMark(who);
    if (this.judged?.table !== table || this.judged.mark !== mark) this.judged = { table, mark, list: deadlyMonsters(table, who) };
    return this.judged.list;
  }

  next(v: Pick<GameState, "party" | "partyBuffs">, table: SpawnTable | null | undefined, asWho: () => LethalWho, now: number): PartyTell | null {
    const leader = v.party?.following?.toLowerCase();
    if (!leader) this.sent = null;
    if (!leader || !table) return null; // before `asWho`: a bot on its own pays nothing here
    const who = asWho();
    if (!(who.maxHp > 0)) return null;
    const list = this.list(table, who);
    const heard = v.partyBuffs[leader];
    const was = this.sent;
    if (was?.leader === leader && (was.list === list || JSON.stringify(was.list) === JSON.stringify(list))) {
      if (was.heard === heard || now - was.at < RESEND_MS) return null;
    }
    this.sent = { leader, list, at: now, heard };
    return { to: v.party!.following, signal: { v: 1, kind: "deadly", ...cut(list) } };
  }
}

/** The lists as they go on the wire, within the channel's bound: the monsters that kill first. */
const cut = (l: DeadlyMonsters): { kill: number[]; knockout: number[] } => {
  const kill = l.kill.slice(0, MAX_DEADLY_MONSTERS);
  return { kill, knockout: l.knockout.slice(0, MAX_DEADLY_MONSTERS - kill.length) };
};

/** The leader's side: the lists of the members joined now; none for a member, or a player in no party. */
export function partyLists(v: { party: Party | null; partyDeadly: GameState["partyDeadly"] }): DeadlyMonsters[] {
  return leadsParty(v.party) ? Object.values(keepDeadly(v.partyDeadly, v.party!)) : [];
}
