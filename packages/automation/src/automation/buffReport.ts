import { givenName, type Party } from "../model/party.js";
import { tellBuffs, type PartyTell } from "../model/partySignal.js";
import type { GameState, KnownSpell } from "../model/stream/game-state.js";
import { healsMembers } from "./healList.js";
import type { CombatProfile } from "./profile.js";

/**
 * SYS-platform-beta/party-buff-reports (owner s523: a member's buffs are recast from the member's own wear-off): this client tells its
 * party, on the party channel (ADR-0032), the lines its own `st` shows for its active spells (the `self` push's `upLines`):
 * a fact of its own that the player can read by typing `st`, nothing the server adds. A caster's `BuffKeeper` matches them
 * against its own spells' `st` lines, so a member buff is recast when the member's line goes, not on a guessed timer.
 *
 * party-buff-names-from-casts: the report names the spell this client learned put each line there (`buffSources.self`,
 * nav/buffSources.ts), so the Party panel can show "bles" where the line alone could be bless or chant.
 *
 * party-buff-bare-blocks: a spell whose target block is bare names itself to nobody but its caster, so the report also
 * carries `gave`: what this client learned it cast on the other members, for their panels.
 *
 * buff-strip-server-names: `named` is the name the server gave for each line (`upSpells`), which a panel takes before any learned one.
 *
 * Sent when the lines (or their names) change, when a member joins (it has no report yet), and every `REFRESH_MS` while in a party (a member
 * whose tab reloaded lost the reports it had). Never when solo, and never before the first `upLines` push (an older engine).
 */
// cap: engineering buff report refresh poll
export const REFRESH_MS = 60_000;

/**
 * party-auto-aid-downed: this client heals party members when its settings heal them between fights and it knows a heal that
 * reaches them (`spellsFor.memberHeal`). The tab reads its profile; a headless run its run's settings, while the run goes
 * (SYS-platform-beta/party-heals-headless: with no run nothing heals the party).
 */
export const healsParty = (s: Partial<Pick<CombatProfile, "partyHealBelow" | "healList" | "healListSeeded" | "healSpells" | "partyHeal">>, spells: readonly KnownSpell[]): boolean =>
  healsMembers(s, spells, 0); // automation-heal-list-one-limit: with a heal list, the list says (healList.ts).

export interface ReportView {
  upLines: readonly string[] | null;
  /** The server's name for each of `upLines`, in the same order (`GameState.upSpells`); null or absent = an older engine. */
  upSpells?: GameState["upSpells"];
  party: Party | null;
  /** What this client learned of its own buffs (`GameState.buffSources`); absent = nothing learned. */
  buffSources?: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
  /** This client heals party members (party-auto-aid-downed): told in the report so a leader knows the party has a healer. */
  heals?: boolean;
  /** automation-cures-beyond-poison-review (b): the report covers freeing members and curing blind ones (`partyCure.ts` `curesParty`). */
  cures?: { frees: boolean; clearsSight: boolean };
}

export class BuffReporter {
  private sentLines: string | null = null;
  private sentAt = 0;
  private members = new Set<string>();

  /** The report to send now, or null. `now`: the game clock. */
  next(v: ReportView, now: number): PartyTell | null {
    const members = (v.party?.members ?? []).filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase());
    if (members.length === 0 || !v.upLines) {
      // Solo (or no lines yet): the next party starts fresh.
      this.sentLines = null;
      this.members = new Set();
      return null;
    }
    const names = v.buffSources?.self;
    // party-buff-bare-blocks: what this client learned of the other members' buffs (its casts on them), shared with them.
    const gave: Record<string, Readonly<Record<string, readonly string[]>>> = {};
    for (const m of members) if (m !== "self" && v.buffSources?.[m]) gave[m] = v.buffSources[m];
    const report = tellBuffs(v.upLines, names, v.heals === true, gave, v.cures, v.upSpells?.map((s) => s.name));
    const lines = JSON.stringify(report.signal);
    const joined = members.some((m) => !this.members.has(m));
    this.members = new Set(members);
    if (lines === this.sentLines && !joined && now - this.sentAt < REFRESH_MS) return null;
    this.sentLines = lines;
    this.sentAt = now;
    return report;
  }
}
