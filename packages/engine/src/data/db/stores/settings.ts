/**
 * Server settings, brand assets and player web-push subscriptions (`server_settings`, `brand_assets`, `player_push`), on PlayerDatabase's connection as
 * `db.settings`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";

/** Which fresh start (Reset world, a world switch) this game began with; no row = none. A restore keeps the backup's value (RESTORE_GAME_STATE_KEYS). */
export const LAST_RESET_KEY = "world.lastReset";

export class SettingsStore {
  constructor(private readonly db: Database.Database, private readonly clock: Clock) {}

  /** SYS-platform-beta/live-knobs: every saved operator setting, key -> value. */
  serverSettings(): Record<string, string> {
    const rows = this.db.prepare("SELECT key, value FROM server_settings").all() as { key: string; value: string }[];
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  /** SYS-platform-beta/reset-world: the id of the fresh start the characters belong to; undefined = never reset. */
  lastReset(): string | undefined {
    return (this.db.prepare("SELECT value FROM server_settings WHERE key = ?").get(LAST_RESET_KEY) as { value: string } | undefined)?.value;
  }

  /**
   * SYS-platform-beta/wipe-all-keeps-browser-settings: name a new fresh start, as Reset world does for the file it builds
   * (admin/worldSwitch.ts freshPlayersFile). A browser that saw another id drops what it kept for the old characters.
   */
  markFreshStart(id: string): void {
    this.setServerSetting(LAST_RESET_KEY, id);
  }

  /** SYS-platform-beta/sysop-banner: a branding image's facts (no bytes); null = none uploaded. */
  brandAsset(name: string): { mime: string; width: number; height: number; sha: string; updatedAt: string } | null {
    const r = this.db.prepare("SELECT mime, width, height, sha, updated_at AS updatedAt FROM brand_assets WHERE name = ?").get(name) as
      | { mime: string; width: number; height: number; sha: string; updatedAt: string }
      | undefined;
    return r ?? null;
  }

  /** The image's bytes when its sha still matches (a stale URL finds nothing). */
  brandAssetBytes(name: string, sha: string): { mime: string; bytes: Buffer } | null {
    const r = this.db.prepare("SELECT mime, bytes FROM brand_assets WHERE name = ? AND sha = ?").get(name, sha) as
      | { mime: string; bytes: Buffer }
      | undefined;
    return r ?? null;
  }

  /** Save (or, with null, remove) a branding image. */
  setBrandAsset(name: string, asset: { mime: string; width: number; height: number; sha: string; bytes: Uint8Array } | null): void {
    if (asset === null) {
      this.db.prepare("DELETE FROM brand_assets WHERE name = ?").run(name);
      return;
    }
    this.db.prepare(
      `INSERT INTO brand_assets (name, mime, width, height, sha, bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET mime = excluded.mime, width = excluded.width, height = excluded.height, sha = excluded.sha,
         bytes = excluded.bytes, updated_at = excluded.updated_at`,
    ).run(name, asset.mime, asset.width, asset.height, asset.sha, Buffer.from(asset.bytes), this.clock.isoNow());
  }

  /** Save one operator setting; null deletes it (the environment's value applies again at the next boot). */
  setServerSetting(key: string, value: string | null): void {
    if (value === null) this.db.prepare("DELETE FROM server_settings WHERE key = ?").run(key);
    else this.db.prepare("INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, value, this.clock.isoNow());
  }

  /** SYS-platform-beta/offline-push: keep a device's push subscription for the account (a device moving accounts moves). */
  addPlayerPush(accountId: number, endpoint: string, p256dh: string, auth: string): void {
    this.db.prepare(
      `INSERT INTO player_push (endpoint, account_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET account_id = excluded.account_id, p256dh = excluded.p256dh, auth = excluded.auth, last_error = NULL`,
    ).run(endpoint, accountId, p256dh, auth, this.clock.isoNow());
  }

  /** Drop a device's subscription; with `accountId`, only that account's (a player can't drop another's). */
  removePlayerPush(endpoint: string, accountId?: number): boolean {
    const r = accountId === undefined
      ? this.db.prepare("DELETE FROM player_push WHERE endpoint = ?").run(endpoint)
      : this.db.prepare("DELETE FROM player_push WHERE endpoint = ? AND account_id = ?").run(endpoint, accountId);
    return r.changes > 0;
  }

  playerPushes(accountId: number): { endpoint: string; p256dh: string; auth: string }[] {
    return this.db.prepare("SELECT endpoint, p256dh, auth FROM player_push WHERE account_id = ? ORDER BY created_at").all(accountId) as { endpoint: string; p256dh: string; auth: string }[];
  }

  /** The last send's result on a device: ok (null error) or the push service's answer. */
  notePlayerPush(endpoint: string, error: string | null): void {
    if (error === null) this.db.prepare("UPDATE player_push SET last_ok_at = ?, last_error = NULL WHERE endpoint = ?").run(this.clock.isoNow(), endpoint);
    else this.db.prepare("UPDATE player_push SET last_error = ? WHERE endpoint = ?").run(error.slice(0, 200), endpoint);
  }
}
