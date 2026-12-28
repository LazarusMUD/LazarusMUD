/**
 * SYS-platform-beta/sysop-system-name (owner s344, mmud/docs/ideas/platform-audit.md "Sysop branding"): the name the sysop gives
 * their system. The client uses it for the page title and the game top bar (later the banner's alt text). Client branding, not
 * game content (ADR-0021). Empty = not set: the client shows the product name as before.
 */
import type { SettingsStore } from "../data/db/stores/settings.js";

export const SYSTEM_NAME_KEY = "system.name";
// cap: input system name length
export const MAX_SYSTEM_NAME = 40;

/** One line, control bytes out, spaces collapsed; null = longer than `MAX_SYSTEM_NAME`. */
export function cleanSystemName(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
  return [...t].length > MAX_SYSTEM_NAME ? null : t;
}

export function systemName(db: { settings: Pick<SettingsStore, "serverSettings"> }): string {
  return db.settings.serverSettings()[SYSTEM_NAME_KEY] ?? "";
}

/** The product's own name, used where the sysop has set no system name (the client's PRODUCT_NAME). */
export const PRODUCT_NAME = "LazarusMUD";

/**
 * SYS-platform-beta/editor-world-welcome-text (owner s617: the server's name, not the world's): the line every socket gets on
 * open. Host text, not game content: no vanilla string (not in the DAT data or the decompile). "Welcome to <system name>!",
 * the product name while none is set.
 */
export function welcomeLine(db: { settings: Pick<SettingsStore, "serverSettings"> } | null | undefined): string {
  return `Welcome to ${(db && systemName(db)) || PRODUCT_NAME}!`;
}
