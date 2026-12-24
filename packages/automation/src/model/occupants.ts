import { lookOf, type AvatarLook } from "./avatar/look.js";

/** Who the player can see in their room: the engine's `occupants` message (spec §6.4). */
export interface Occupants {
  players: string[];
  /**
   * One per player (SYS-platform-beta/avatar-others-look): what `look <player>` shows of them, null = a silhouette (a shadowy
   * figure or a text-block description). Absent = not known (the parser fallback, or a malformed list): no avatars drawn.
   */
  looks?: (AvatarLook | null)[];
  monsters: string[];
  /** Index into `monsters` of the player's attack target, when the engine says one is listed. */
  fighting?: number;
  /** Indexes into `monsters` of those that may attack the player; absent = not known, so any may. */
  hostile?: number[];
}

const names = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((n) => typeof n === "string") ? v : null;

/** A malformed message yields null: the client keeps the parser fallback rather than guess. */
export function parseOccupants(msg: { players?: unknown; monsters?: unknown; fighting?: unknown; hostile?: unknown; looks?: unknown }): Occupants | null {
  const players = names(msg.players);
  const monsters = names(msg.monsters);
  if (!players || !monsters) return null;
  const index = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < monsters.length;
  const out: Occupants = { players, monsters };
  // An out-of-range index is dropped, not trusted: the list itself is still good.
  if (index(msg.fighting)) out.fighting = msg.fighting as number;
  // A bad hostile list is dropped whole: "not known" (any may attack) is safer than a wrong "won't".
  if (Array.isArray(msg.hostile) && msg.hostile.every(index)) out.hostile = msg.hostile as number[];
  // A look list that doesn't line up with the players is dropped whole; an entry that isn't a look draws a silhouette.
  if (Array.isArray(msg.looks) && msg.looks.length === players.length) out.looks = msg.looks.map((l) => (l === null ? null : lookOf(l)));
  return out;
}

/**
 * The list without monster `i` (client-stale-attack-speech): a kill the client has seen drops the body before the engine's next
 * `occupants` message, so a runner deciding in between doesn't attack it by name. The indexes after it shift down.
 */
export function withoutMonster(o: Occupants, i: number): Occupants {
  const out: Occupants = { players: o.players, monsters: o.monsters.filter((_, j) => j !== i) };
  if (o.looks) out.looks = o.looks;
  if (o.hostile) out.hostile = o.hostile.filter((j) => j !== i).map((j) => (j > i ? j - 1 : j));
  return out;
}

/**
 * The Here list in line order (players, then monsters). Once the engine has sent
 * `occupants` it decides; before that, the parsed "Also here:" line is the fallback, with
 * names from the last `who` taken as players.
 */
export function hereList(state: {
  occupants: Occupants | null;
  monstersInRoom: readonly string[];
  playersOnline: readonly { name: string }[];
}): Occupants {
  if (state.occupants) return state.occupants;
  const known = new Set(state.playersOnline.map((p) => p.name.toLowerCase()));
  const players: string[] = [];
  const monsters: string[] = [];
  for (const entry of state.monstersInRoom) (known.has(bareName(entry).toLowerCase()) ? players : monsters).push(entry);
  return { players, monsters };
}

/**
 * A player's name without the evil star: the line, and so the panel, shows a bare "*" after it (
 * client-occupants-evil-star), but party and stranger checks compare the name itself.
 */
export function bareName(entry: string): string {
  return entry.replace(/\*$/, "");
}
