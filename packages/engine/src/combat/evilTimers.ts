import { s8 } from "../util/int16.js";
/**
 * The evil-timer list: the pairwise memory `_ADD_EVIL_POINTS` Branch B keeps of who did evil to
 * whom. A node is {actor +0, victim +2, ticks +4 (signed byte), points +5, flags +7, next +9}; flags bit 0 = a
 * mode-1/2 node, bit 1 = a mode-2 node. SYS-evil-points/pvp-branch-b (F-118).
 *
 * DLL citation
 *   `_ALREADY_EVIL` 1080, `_SHOULD_GIVE_EVIL` (49655), `_ADD_EVIL_TIMER` (49939)
 *   `_REMOVE_SINGLE_TIMER` (49596), `_DECREMENT_EVIL_TIMERS` (50059) + its sweep
 *    (50004).
 *
 * The DLL keys a node by channel (usrnum); the engine keys it by player id. no-finding: a node outlives its
 * actor's logoff in both (only the actor's own slow tick decrements it), and the engine has no channel reuse
 * that could hand the node to the channel's next user.
 */
export interface EvilTimer {
  actor: number;
  victim: number;
  ticks: number;
  points: number;
  flags: number;
}

export class EvilTimers {
  /** In list order (`_ADD_EVIL_TIMER` appends at the tail). */
  readonly nodes: EvilTimer[] = [];

  /** `_ALREADY_EVIL(actor, victim)`: 0 = no node, 1 = a mode-0 node, 2 = flag bit 0, 3 = bits 0 and 1. */
  already(actor: number, victim: number): number {
    const n = this.nodes.find((t) => t.actor === actor && t.victim === victim);
    if (!n) return 0;
    if ((n.flags & 1) === 0) return 1;
    return (n.flags & 2) !== 0 ? 3 : 2;
  }

  /**
   * `_SHOULD_GIVE_EVIL(actor, victim)`: the REVERSE pair first, so hitting back at someone who did evil to you
   * is not evil (0). 2 = no node either way; 1 = only an actor->victim node of mode 1/2; 0 otherwise.
   */
  shouldGive(actor: number, victim: number): number {
    if (this.already(victim, actor) !== 0) return 0;
    const own = this.already(actor, victim);
    if (own === 0) return 2;
    return own === 1 ? 0 : 1;
  }

  /**
   * `display_evil_star(attacker, viewer)`: the star is withheld only when `attacker` holds a no-star
   * (flag bit 1) node on `viewer`, so a thief the victim did not catch stays unknown.
   */
  showsStar(attacker: number, viewer: number): boolean {
    return !this.nodes.some((t) => t.victim === viewer && t.actor === attacker && (t.flags & 2) !== 0);
  }

  /**
   * `is_in_retaliation(unum)`: the player holds a node that charged points, i.e. did evil to a player who
   * may still strike back; a node on an evil victim (0 points) does not count. Read by the protected-room and safe-colliseum
   * entry refusals and SYSOP GOTO. Live s239 (protected 1/2141, colliseum 6/1351).
   */
  isInRetaliation(actor: number): boolean {
    return this.nodes.some((t) => t.actor === actor && t.points !== 0);
  }

  /** `_ADD_EVIL_TIMER(actor, victim, ticks, points, mode)`: nothing when the pair already has a node. */
  add(actor: number, victim: number, ticks: number, points: number, mode: number): void {
    if (this.already(actor, victim) !== 0) return;
    let flags = 0;
    if (mode !== 0) {
      flags |= 1;
      if (mode === 2) flags |= 2;
    }
    this.nodes.push({ actor, victim, ticks: s8(ticks), points, flags });
  }

  /** `_REMOVE_SINGLE_TIMER(actor, victim)`: a matching head node alone, else every matching node after it. */
  removeSingle(actor: number, victim: number): void {
    const head = this.nodes[0];
    if (!head) return;
    if (head.actor === actor && head.victim === victim) {
      this.nodes.shift();
      return;
    }
    for (let i = this.nodes.length - 1; i >= 1; i--) {
      if (this.nodes[i].actor === actor && this.nodes[i].victim === victim) this.nodes.splice(i, 1);
    }
  }

  /**
   * `_DECREMENT_EVIL_TIMERS(usrnum)` from `_SLOW_UPDATE_CHARACTER`: the actor's nodes lose a tick
   * (a signed byte), then drops every node at or below 0, whoever its actor. The sweep only looks
   * at each node's successor, so an expired head goes only when it is the sole node.
   */
  decrement(actor: number): void {
    if (this.nodes.length === 0) return;
    for (const n of this.nodes) if (n.actor === actor) n.ticks = s8(n.ticks - 1);
    if (this.nodes.length === 1) {
      if (this.nodes[0].ticks < 1) this.nodes.length = 0;
      return;
    }
    for (let i = this.nodes.length - 1; i >= 1; i--) if (this.nodes[i].ticks < 1) this.nodes.splice(i, 1);
  }
}
