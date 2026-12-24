/**
 * SYS-platform-beta/manual-help-quotes-from-originals (ADR-0040 rule 3; mmud/docs/ideas/dll-originals.md, main's call s700):
 * help, manual and alert copy that quotes a game line, or names a game term, takes it from the world's login set by role,
 * so the bundle carries no game text and a custom world's wording shows as that world says it.
 *
 * When the role was not sent (no set yet, or a world without that line), the caller's fallback is used instead: our own words
 * that say the same thing without quoting, written to fit the same sentence.
 */
import { roleLine } from "@lazarus/automation/model/originals";
import type { OriginalsClientRole } from "@lazarus/protocol/originalsClient";
import { applyCachedOriginals, pageStorage } from "../stream/originalsCache.js";

/** A game line or term as the world sends it (a status term such as the downed state), or `fallback`. */
export function gameLine(role: OriginalsClientRole, fallback: string): string {
  // A page opened before any game this visit (the manual from the lobby) still has the set from the last sign-in.
  applyCachedOriginals(pageStorage());
  return roleLine(role) ?? fallback;
}

/** A game line quoted, or `fallback` unquoted (`that you feel ill`). */
export function said(role: OriginalsClientRole, fallback: string): string {
  applyCachedOriginals(pageStorage());
  const line = roleLine(role);
  return line === undefined ? fallback : `"${line}"`;
}
