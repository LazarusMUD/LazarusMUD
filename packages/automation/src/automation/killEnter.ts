/**
 * SYS-platform-beta/automation-ground-refresh-enter (owner s723): every automated character (leader, follower, solo) sends one
 * bare Enter after every kill, mid-fight too, wanted items or not. The empty line shows a FULL-status-line player the brief
 * room (execute_input, margc 0), so the ground list catches what a kill dropped without a word for it (the game
 * names only the coins, and only to the killer:). Under any other status line it shows nothing, and no `look`
 * stands in for it (owner s723).
 *
 * A kill is the experience line (`GameState.lastKill.n`, matchers.ts), told only to the players fighting that monster (engine
 * distributeKillExperience). A party member that did not fight hears no kill (its death line is the monster's own data message,
 * empty for some), so for a member following a leader a monster gone from its room's list, the member still in that room, counts
 * too (SYS-platform-beta/party-pickup-unshared-kill, U s826). A monster that walked out also gets the Enter: a blank line, harmless.
 * Kills made before the runner first saw the count are not answered.
 */
export class KillEnter {
  private seen: number | null = null;
  private here: { room: string | null; monsters: Map<string, number> } | null = null;

  /** True once for each rise in `kills` (the sitting's kill count), or, for a following member (`here.member`), for a monster gone
   *  from the room it is still in; several between two decisions get one Enter. */
  due(kills: number | undefined, here?: { room: string | null; monsters: readonly string[]; member: boolean }): boolean {
    const prev = this.seen;
    if (kills !== undefined) this.seen = kills;
    const was = this.here;
    const counts = new Map<string, number>();
    for (const m of here?.monsters ?? []) counts.set(m.toLowerCase(), (counts.get(m.toLowerCase()) ?? 0) + 1);
    this.here = here ? { room: here.room, monsters: counts } : null;
    if (kills !== undefined && prev !== null && kills > prev) return true;
    // No count in the view (only a test leaves it out) answers nothing, as before the room list counted.
    if (kills === undefined || !here?.member || !was || here.room === null || was.room !== here.room) return false;
    return [...was.monsters].some(([name, n]) => (counts.get(name) ?? 0) < n);
  }
}

/**
 * SYS-platform-beta/autocombat-round-after-kill-slow-link: whether the runner waits for the kill Enter's answer before its next
 * line. Only with nothing here to fight (`foes`, the monsters the settings would attack): the answer is the fresh ground list,
 * which pickups and the walk on need. With one to fight, the attack is typed right behind the Enter: the game swings only for a
 * player engaged when its round comes (attack_user_monster), and on a slow link the answer arrives after it.
 */
export function holdsForGround(foes: number): boolean {
  return foes === 0;
}
