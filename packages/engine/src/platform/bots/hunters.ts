/**
 * SYS-platform-beta/bots-yield-to-players (owner 2026-12-26): which rooms people hunt in, so that bots hunt elsewhere. The
 * record holds each person's own fights with monsters, in a browser or on offline Autopilot alike: no bot's fights, and no
 * monsters that are merely present. Only the runner reads it, to pick and leave loops by; no player sees it.
 */

/** A person hunts on a loop once they fought in its rooms in this many different minutes of the last `HUNT_WINDOW_MINUTES`. */
// cap: internal judgement (main, s888): a passer-by has one or two fights; resting between fights still leaves three minutes
export const HUNT_MIN_MINUTES = 3;
/** How long a fight counts: this many minutes after the last ones the loop is free again. */
// cap: internal judgement (main, s888): longer than a trip to the shop or the bank, short enough to free the loop soon
export const HUNT_WINDOW_MINUTES = 10;

/** One person's fights: each room with the minutes they fought in it. */
export type HuntedRooms = [room: string, minutes: number[]][];
/** What the runner is told (`OfflineRunner.people`; web-client `headless/spread.ts` counts it). */
export interface PeopleHunting { need: number; people: HuntedRooms[] }

export class Hunters {
  /** By player id; at most HUNT_WINDOW_MINUTES minutes a room, and only rooms fought in within them (`report` drops the rest). */
  private readonly fights = new Map<number, Map<string, number[]>>();

  /** `playerId` is in a fight with a monster in `room` now. Called every tick of it; writes once a minute and room. */
  fought(playerId: number, room: string, now: number): void {
    const minute = Math.floor(now / 60_000);
    let rooms = this.fights.get(playerId);
    if (!rooms) this.fights.set(playerId, (rooms = new Map()));
    const minutes = rooms.get(room);
    if (!minutes) rooms.set(room, [minute]);
    else if (minutes[minutes.length - 1] !== minute) minutes.push(minute);
  }

  /** The fights of the last HUNT_WINDOW_MINUTES of the people `here` (in the game); anyone else's, and older ones, are dropped. */
  report(here: ReadonlySet<number>, now: number): PeopleHunting {
    const from = Math.floor(now / 60_000) - HUNT_WINDOW_MINUTES;
    const people: HuntedRooms[] = [];
    for (const [id, rooms] of this.fights) {
      for (const [room, minutes] of rooms) {
        const kept = minutes.filter((m) => m > from);
        if (kept.length) rooms.set(room, kept);
        else rooms.delete(room);
      }
      if (!here.has(id) || rooms.size === 0) this.fights.delete(id);
      else people.push([...rooms]);
    }
    return { need: HUNT_MIN_MINUTES, people };
  }

  /** Bots are off: nothing is kept. */
  clear(): void {
    this.fights.clear();
  }
}
