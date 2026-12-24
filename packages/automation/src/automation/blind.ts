import { READ_ROOM } from "./readPack.js";

/**
 * SYS-platform-beta/automation-cure-blind-held (owner s648: not a cure; the party waits it out). Blind (ST_BLIND, ability 107)
 * blocks no move, attack, cast or rest in the game: it lowers to-hit and hides the room (`can_see`
 * room events sent with TRB_SIGHT skip a blind player), so what the client knows of the room is stale.
 * The runs hold while blind (`GameState.blind`): no move on to a new room and no new fight, only answering a monster that
 * strikes the player. A party member's auto-combat asks its leader to `wait`, and `resume` once it sees again.
 *
 * The end is line 1 (msg 8534) or any room shown with its name. That line can be missed, so a blind run looks
 * again once each `BLIND_RELOOK_MS`, never in a loop: silently (`READ_ROOM`, automation-look-silent), and once it can see, the stream
 * types the one real `look` that shows the room (`lookAgain`). A leader that got a member's
 * `wait` goes on after its own `partyWaitMinutes` lapse whatever comes.
 */
export class BlindWatch {
  private since: number | null = null;
  private looked = -Infinity;
  private hp: number | null = null;
  private hit = false;

  /** Each step: whether the player is blind now, and its HP (a fall while blind is a monster it may answer). */
  update(blind: boolean, hp: number, now: number): boolean {
    if (!blind) {
      this.since = null;
      this.hp = null;
      this.hit = false;
      return false;
    }
    if (this.since === null) {
      this.since = now;
      this.looked = now;
    }
    if (this.hp !== null && hp < this.hp) this.hit = true;
    this.hp = hp;
    return true;
  }

  /** HP fell since the last fight it answered while blind: something strikes it, so it may fight back (once per fall). */
  takeStruck(): boolean {
    const hit = this.hit;
    this.hit = false;
    return hit;
  }

  /** `READ_ROOM` once each `BLIND_RELOOK_MS` while blind, to see whether it has worn off; else null. */
  relook(now: number): string | null {
    if (this.since === null || now - this.looked < BLIND_RELOOK_MS) return null;
    this.looked = now;
    return READ_ROOM;
  }
}

/** How often a blind run looks again (owner s648: "after a minute or so"). */
// cap: owner s648 look again after about a minute
export const BLIND_RELOOK_MS = 60_000;

/** The runs' note while blind (plain words, client-style-guide). */
export const BLIND_NOTE = "blind: waiting to see again";
