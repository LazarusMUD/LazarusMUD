/**
 * SYS-platform-beta/automation-settings-server-sync (owner s314, decision 1): a character's automation settings live on the
 * server, so they follow the player to any device; the browser keeps a cache. Client data, outside the game save: the
 * engine stores each part as the client's JSON text and never reads it (ADR-0021, no game content).
 *
 * The 16 KB socket frame cap (platform/rateLimit.ts) stays: a part larger than one frame comes in pieces (`index` of
 * `count`), joined here per socket, and is stored once the last piece lands.
 */

/**
 * A character's parts: the combat profile, the paths runner, saved paths, its travel profile + pins, its action bar; and
 * (settings-sync-scope-rest, owner s318) what the player's client learned while playing it: danger rooms, found exits, the
 * death marker and worn-gear snapshot, loop yields, shop quotes and the keys seen dropped (travel-key-detour). All of it is
 * what the game showed that player.
 */
export const CHARACTER_PARTS = [
  "profile", "runner", "paths", "travel", "actions", "danger", "found", "quest", "death", "gear", "yields", "prices", "keyDrops",
] as const;
/** The account's parts: the saved loops and places (shared by its characters, like the world), key bindings and party ranks. */
export const ACCOUNT_PARTS = ["loops", "keybinds", "ranks", "onboarding", "mapStyle", "interface", "actionMode", "vellum", "places"] as const;

export type SettingsScope = "character" | "account";

/** The most one part may hold (the joined JSON text). */
export const PART_MAX_CHARS = 256 * 1024; // cap: storage settings size per part
/** The most an account's parts may hold together (every character's and the account's). */
export const ACCOUNT_MAX_CHARS = 2 * 1024 * 1024; // cap: storage account settings total
/** Pieces per part: PART_MAX_CHARS over the smallest useful piece. */
export const MAX_PIECES = 64; // cap: derived PART_MAX_CHARS over the smallest useful piece (packages/protocol/src/clientSettings.ts)

export interface SettingsEntry {
  scope: SettingsScope;
  part: string;
  /** The part's JSON text. */
  value: string;
}

export type SettingsClientMessage =
  /** The socket's character's parts and the account's, answered with `op: "all"`. In the game only. */
  | { type: "settings"; op: "get" }
  /**
   * Store one part (or one piece of it): answered with `saved` once whole, or `refused`. `world` repeats the `lastReset` this
   * browser was given: after a reset a character's part without it comes from a page that still holds the old characters.
   */
  | { type: "settings"; op: "put"; scope: SettingsScope; part: string; value: string; world?: string; index?: number; count?: number };

export type SettingsServerMessage =
  /**
   * `lastReset` names the fresh start the characters belong to (SYS-platform-beta/reset-world; a world switch makes one too);
   * absent when there never was one. A browser that last saw another drops what it kept for its characters.
   */
  | { type: "settings"; op: "all"; character: string; entries: SettingsEntry[]; lastReset?: string }
  | { type: "settings"; op: "saved"; scope: SettingsScope; part: string }
  | { type: "settings"; op: "refused"; scope: SettingsScope | null; part: string | null; reason: string }
  /** Another socket of the account stored a part this socket shares (the account's, or its own character's). */
  | { type: "settings"; op: "changed"; character: string; scope: SettingsScope; part: string; value: string };

export function isPart(scope: unknown, part: unknown): scope is SettingsScope {
  if (typeof part !== "string") return false;
  if (scope === "character") return (CHARACTER_PARTS as readonly string[]).includes(part);
  if (scope === "account") return (ACCOUNT_PARTS as readonly string[]).includes(part);
  return false;
}

/** Joins pieces per socket. One part in flight per scope+part; a new first piece starts it again. */
export class PieceJoiner {
  private pending = new Map<string, { count: number; pieces: string[]; chars: number }>();

  /**
   * Adds a piece; returns the whole text once every piece is in, `null` while pieces are still owed, or an error reason.
   * A put without `count` is a whole part.
   */
  add(scope: SettingsScope, part: string, value: string, index = 0, count = 1): string | null | { error: string } {
    if (!Number.isInteger(count) || count < 1 || count > MAX_PIECES) return { error: "bad piece count" };
    if (!Number.isInteger(index) || index < 0 || index >= count) return { error: "bad piece index" };
    const key = `${scope}:${part}`;
    if (count === 1) {
      this.pending.delete(key);
      return value.length > PART_MAX_CHARS ? { error: "too large" } : value;
    }
    let p = this.pending.get(key);
    if (index === 0 || !p || p.count !== count) {
      if (index !== 0) return { error: "piece out of order" };
      p = { count, pieces: [], chars: 0 };
      this.pending.set(key, p);
    }
    if (p.pieces.length !== index) {
      this.pending.delete(key);
      return { error: "piece out of order" };
    }
    p.pieces.push(value);
    p.chars += value.length;
    if (p.chars > PART_MAX_CHARS) {
      this.pending.delete(key);
      return { error: "too large" };
    }
    if (p.pieces.length < count) return null;
    this.pending.delete(key);
    return p.pieces.join("");
  }
}

/** True when `text` is JSON (the engine stores it as given and never reads it). */
export function isJsonText(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
