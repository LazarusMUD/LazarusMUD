import { givenName } from "../model/party.js";
import { doorLine } from "../nav/doorState.js";
import type { ExitGate } from "../nav/gates.js";
import { formatToRegExp, fromOriginals, roleList } from "../model/originals.js";

/**
 * SYS-platform-beta/nav-key-door-party, the member's half (owner s571; vanilla answers main s637, Confirmed from capture,
 * mmud/docs/reference/live-capture-nav-key-door-s637.md; s638 live-capture-nav-oracle-s638.md; s639 live-capture-s639.md
 * "Reading"). No door or key rule decides the carry: a follower numbered below its leader is moved by the leader's own move;
 * one numbered above follows on its own update only when its room is in the leader's saved 20-room trail (written on each
 * move, kept across boots; the engine's roomHistory). A leader whose trail lacks the room (it logged in or was teleported
 * there) leaves such a follower behind, its follow unbroken (`party` still shows it following; no refusal line). So the
 * member's own client passes the door on its own key, and is back with its leader with no rejoin: the leader's next move
 * carries it again. Carried, it sends nothing (below).
 *
 * Armed by the leader's departure line in this room (the left-by-compass-direction and left-up/down lines, engine move.ts `_MOVE_USER`) through an exit whose gate needs a key
 * - a key exit (type 3, `k: "key"`): carrying the item is the whole gate (move.ts keyExitMove, a charge per pass), so it moves.
 * - a door with a key (`k: "door"` / `"locked"` with `key`, `use <key> <dir>`, keyUnlock.ts F-164): the leader opened it,
 *   so it walks first (an open door costs nothing, and `use` on a door that is not locked still spends a charge: the not-locked line, _DEDUCT_ITEM_CHARGE). Refused as locked (the use's unlock is short-lived: the relock, world/exitRelock.ts), it sends
 *   `use`, `open` and the move back to back (spaced seconds apart the door re-locked before the move, s637); refused as only
 *   closed, `open` and the move. One key try per departure: refused again, or a key answer that it failed, and it stops.
 * The line only arms it: a follower the leader carries (numbered below it, or above it with the room in its trail) goes
 * through the just-opened door (engine `moveFollowers`; vanilla the same, s638/s639) and hears the departure first. So it acts in `due` only once `SETTLE_MS` pass with no room push (`moved`); carried, it sends nothing.
 * A door's member without the key still walks: the leader left it open, and a keyless player walks an opened door with no
 * refusal (s638; it stayed open 329-435 s after the unlock); refused,
 * it has no key to try and stops. A type 3 key exit without its item: nothing (the leader's `needs` ask covered it before the trip).
 * The leader's half: it holds past the gate until every member is in the room (travel.ts `keyDoorWait`, `KEY_DOOR_WAIT_MS`).
 */

/** What the member's client knows when a line comes in. */
export interface KeyDoorView {
  /** `Party.following`: the leader this character follows, or null. */
  following: string | null;
  /** The gate of this room's exit in a direction (`RoomExit.gate`), or undefined for none or an unknown room. */
  gate: (dir: string) => ExitGate | undefined;
  /** Item names carried (`Traveller.items`). */
  items: readonly string[];
}

/** After the departure line, this long with no room push before the member walks (a carried follower's push comes first). */
// cap: safety settle wait before following
export const SETTLE_MS = 1000;

/** After its departure, how long the member keeps trying to follow through. */
// cap: safety how long to follow a key door opener
export const FOLLOW_WINDOW_MS = 15_000;

/** A departure format as RegExp source, its conversions filled in order by `slots` (the filler and drag suffix empty). */
function leftSrc(text: string, ...slots: string[]): string {
  let i = 0;
  return formatToRegExp(text.trim()).replace(/\(\.\*\?\)/g, () => slots[i++] ?? "");
}

/**
 * The leader's departure (role `justLeft`: up, down, a compass direction; engine commands/move.ts): group 1 the name, 2 the
 * direction word, 3 up, 4 down. Null while any of the three is not sent.
 */
const leftRe = fromOriginals((): RegExp | null => {
  const [up, down, to] = roleList("justLeft");
  if (!up || !down || !to) return null;
  return new RegExp(`^(\\S+) (?:${leftSrc(to, "", "(\\w+)", "")}|(${leftSrc(up)})|(${leftSrc(down)}))$`);
});

const dirOf = (to: string | undefined, up: string | undefined, down: string | undefined) => (up ? "up" : down ? "down" : (to ?? ""));

/** A player's departure line read (role `justLeft`): who left and which way; null for any other line or while the role is off. */
export function leaderDeparture(line: string): { name: string; dir: string } | null {
  const m = leftRe()?.exec(line);
  return m ? { name: m[1]!, dir: dirOf(m[2], m[3], m[4]) } : null;
}

interface Pending {
  dir: string;
  key: string | null;
  at: number;
  /** "wait": armed, not sent (`due`); "walk": the move went, the door's answer not yet in; "key": the key's commands went. */
  tried: "wait" | "walk" | "key";
}

export class KeyDoorFollow {
  private pending: Pending | null = null;
  /** A line's answer (`line`) waiting for the runner (`next`). */
  private queued: string[] | null = null;

  /** A new room (this character moved), or a new socket: the follow-through is over. */
  moved(): void {
    this.pending = null;
    this.queued = null;
  }

  /** The session's feed (StreamCore, each game line while following): a line's commands wait for the runner's `next`. */
  hear(text: string, v: KeyDoorView, now: number): void {
    const c = this.line(text, v, now);
    if (c) this.queued = c;
  }

  /** What the runner sends now, back to back (the member's auto-combat): a line's answer, else the settled walk; null for none. */
  next(now: number): string[] | null {
    const q = this.queued;
    this.queued = null;
    return q ?? this.due(now);
  }

  /** The walk, once the departure settled with no room push (call on the runner's tick); null for none. */
  due(now: number): string[] | null {
    const p = this.pending;
    if (!p || p.tried !== "wait") return null;
    if (now - p.at > FOLLOW_WINDOW_MS) {
      this.pending = null;
      return null;
    }
    if (now - p.at < SETTLE_MS) return null;
    p.tried = "walk";
    return [p.dir];
  }

  /** The commands to send now for one game line (an answer to its own walk), back to back; null for none. `now`: the game clock. */
  line(text: string, v: KeyDoorView, now: number): string[] | null {
    const l = text.replace(/^\[[^\]]*\]:\s*/, "").trim();
    const leader = v.following ? givenName(v.following).toLowerCase() : null;
    const p = this.pending;
    if (p && now - p.at > FOLLOW_WINDOW_MS) this.pending = null;
    const left = leaderDeparture(l);
    if (left) {
      if (!leader || left.name.toLowerCase() !== leader) return null;
      this.leaderLeft(left.dir, v, now);
      return null;
    }
    if (!this.pending || this.pending.tried === "wait") return null;
    return this.answer(l, this.pending);
  }

  private leaderLeft(dir: string, v: KeyDoorView, now: number): void {
    const g = v.gate(dir);
    if (!g) return;
    if (g.k === "key") {
      if (!carries(v.items, g.item)) return;
      this.pending = { dir, key: null, at: now, tried: "wait" };
      return;
    }
    if ((g.k !== "door" && g.k !== "locked") || !g.key) return;
    this.pending = { dir, key: carries(v.items, g.key) ? g.key.toLowerCase() : null, at: now, tried: "wait" };
  }

  private answer(l: string, p: Pending): string[] | null {
    if (doorLine(l)?.keyFailed) {
      this.pending = null;
      return null;
    }
    const a = doorLine(l);
    if (!a || a.state === "open") return null;
    if (p.tried === "key" || !p.key) {
      this.pending = null; // refused after its one try: the leader's hold and its ask take it from here
      return null;
    }
    p.tried = "key";
    if (a.state === "closed") return [`open ${p.dir}`, p.dir];
    return [`use ${p.key} ${p.dir}`, `open ${p.dir}`, p.dir];
  }
}

const carries = (items: readonly string[], item: string) => items.some((i) => i.toLowerCase() === item.toLowerCase());
