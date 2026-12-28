import { DIRECTION_NAMES, oppositeDirection, type DirectionName } from "@lazarus/engine/src/shared/directions.js";
import { givenName, type Party } from "../model/party.js";

/**
 * SYS-platform-beta/automation-party-vanish (owner s772; mmud/docs/ideas/link-drop-recovery-s771.md fix 2): a follower's Auto-Combat
 * never moves, and in a fight it leaves the run to its leader (the leader's run carries it out by the engine's follow). When the
 * leader leaves the game mid-fight (a hold that ran out on a hidden tab: the vanilla hang-up), nobody runs for it, and it fought on
 * alone and died (beta, 2026-12-09).
 *
 * The signal is only what the game prints (owner s772): the game-wide quit and hang-up lines naming the
 * leader, or the let-go line (`_STOP_FOLLOWING`) naming it, which also reaches a follower with SET ENTRANCES off (the
 * game-wide lines go through `_TELL_GAME`'s entrance filter). A let-go that comes with a too-heavy or held line is
 * the leader stepping on without us (party-rejoin-after-drop's case), not a party gone. A member stepping into the next room prints
 * none of these, so it never fires. Not following (leading, or a party with no leader here), any member's quit or hang-up line counts.
 *
 * What it does is the player's own settings, never a forced retreat: with the party gone, the run mark (`runBelow`, the mana run mark)
 * that the leader kept for the party now applies in the fight too. Below it, one step back the way the last follow came in (the
 * follow line's direction word, `GameState.followMoves`; that room was the party's a moment ago), then Auto-Combat stops, as
 * the setting says ("step away and stop"). No way back known: it says so and leaves the move to the player (F-021, as below the
 * run mark today). Above the mark the fight goes on; after it, the rest marks rest as they always do.
 */
export interface VanishView {
  party: Party | null;
  /** This character's name (its given name is left out of the members watched). */
  self?: string;
  room: string | null;
  /** `GameState.leftGame` / `letGo` / `followMoves` / `heavyMoves` / `heldMoves`. */
  leftGame?: Readonly<Record<string, number>>;
  letGo?: Readonly<Record<string, number>>;
  followMoves?: { n: number; dir: string };
  heavyMoves?: number;
  heldMoves?: number;
  /** `GameState.exitCalls`: a leader that asked us to follow it through a typed exit lets go of us there (party-typed-exits). */
  exitCalls?: Readonly<Record<string, { from: string; to: string; state: string }>>;
}

export type VanishStep = { kind: "step"; command: string; who: string } | { kind: "noWay"; who: string };

const lower = (s: string): string => givenName(s).toLowerCase();

export class PartyVanish {
  /** The leader followed at the last view that had one (lower-cased given name, and as the party spelled it). */
  private leader: { key: string; display: string } | null = null;
  /** The non-invited members at the last view (not this character), lower-cased given name -> spelling. */
  private members = new Map<string, string>();
  private left: Record<string, number> | null = null;
  private letGo: Record<string, number> | null = null;
  private heavy = 0;
  private held = 0;
  private followN = 0;
  private room: string | null = null;
  /** The way back out of this room (a direction word), when a follow brought us in. */
  private back: DirectionName | null = null;
  /**
   * The way back a follow line just gave, until the room it brought us into shows: the follow line and the new room can reach
   * two views (a frame split between them), so the room change takes it then (automation-party-vanish-live-check, s777: 1 in
   * 10 live runs had the room in the next view and lost the way back).
   */
  private pendingBack: DirectionName | null = null;
  /** Who of the party left the game (as the party spelled it), until the party has someone again. */
  private goneWho: string | null = null;

  /** Whether a view since showed this character following nobody (party-typed-exits). */
  private goneAlone = false;

  /** Read one view: call once per decision, before `gone` / `step`. */
  see(v: VanishView): void {
    const left = { ...(v.leftGame ?? {}) };
    const letGo = { ...(v.letGo ?? {}) };
    const heavy = v.heavyMoves ?? 0;
    const held = v.heldMoves ?? 0;
    const follow = v.followMoves ?? { n: 0, dir: "" };
    if (this.left && this.letGo) {
      const grew = (now: Record<string, number>, was: Record<string, number>, key: string): boolean => (now[key] ?? 0) > (was[key] ?? 0);
      const was = this.goneWho;
      const steppedOn = heavy > this.heavy || held > this.held;
      if (this.leader) {
        const { key, display } = this.leader;
        const exit = v.exitCalls?.[key];
        const wentOn = exit?.state === "ask" && (exit.from === v.room || exit.to === v.room);
        if (grew(left, this.left, key) || (grew(letGo, this.letGo, key) && !steppedOn && !wentOn)) this.goneWho = display;
      } else {
        for (const [key, display] of this.members) if (grew(left, this.left, key)) this.goneWho = display;
      }
      if (this.goneWho !== was) this.goneAlone = false;
    }
    this.left = left;
    this.letGo = letGo;
    this.heavy = heavy;
    this.held = held;

    if (follow.n > this.followN) {
      const d = DIRECTION_NAMES.indexOf(follow.dir as DirectionName);
      this.pendingBack = d >= 0 ? DIRECTION_NAMES[oppositeDirection(d)] : null;
    }
    this.followN = follow.n;
    // A room not known for a view (null) is no move: the way back holds until a real room change.
    if (v.room !== null && v.room !== this.room) {
      this.room = v.room;
      this.back = this.pendingBack;
      this.pendingBack = null;
    }

    // The party view after the line: keep the last leader and members it had (the cleanup's push empties them right after).
    const me = v.self ? lower(v.self) : null;
    const following = v.party?.following ?? null;
    if (following === null) this.goneAlone = true;
    const members = (v.party?.members ?? []).filter((m) => !m.invited && lower(m.name) !== me);
    if (following || members.length > 0) {
      const sameLeader = following !== null && this.leader?.key === following.toLowerCase();
      // party-typed-exits: the same leader too, once a view had shown us on our own: it let us go at a typed exit and we joined it again.
      // A party again (a new leader, or a member back in the list): the party is whole as it now shows.
      if (this.goneWho !== null && ((following !== null && (!sameLeader || this.goneAlone)) || (!following && members.some((m) => !this.members.has(lower(m.name)))))) {
        this.goneWho = null;
      }
      if (following) this.leader = { key: following.toLowerCase(), display: following };
      else if (members.length > 0 && this.goneWho === null) this.leader = null;
      if (members.length > 0 && this.goneWho === null) this.members = new Map(members.map((m) => [lower(m.name), givenName(m.name)]));
    }
  }

  /** Who of the party left the game, or null while it is whole. */
  gone(): string | null {
    return this.goneWho;
  }

  /** With the party gone and the run mark due: the step back the way the follow came in, or no way known. */
  step(): VanishStep | null {
    if (!this.goneWho) return null;
    return this.back ? { kind: "step", command: this.back, who: this.goneWho } : { kind: "noWay", who: this.goneWho };
  }
}
