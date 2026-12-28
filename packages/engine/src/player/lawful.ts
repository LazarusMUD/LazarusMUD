import type { Player } from "../types/player.js";
import { effectiveEnablawf } from "../data/sysopOptions.js";

/**
 * SYS-character-creation/lawful-flag. The lawful flag is player+0x53e == 0xf6 (`Player.lawful`).
 * Writers: the creation Lawful prompt (YES only; `player/factory.ts`) and the sysop
 * `lawful`/`unlawful` keywords (`_CMD_SYSOP`; the engine has no
 * sysop command, SYS-sysop). `_CREATE_PLAYER` (:1088) zeroes it.
 *
 * Every reader also requires, loaded from WCCMMUD.MSG option 0x47 `ENABLAWF`
 * (the option that offers Lawful, shipped YES) in `_RELOAD__WCCMMUD` (:10490). The DLL forces it to 0
 * in tournament mode (:10493): `effectiveEnablawf`.
 */

/** `field_53e == 0xf6 && != 0`, the guard every lawful reader uses. */
export function isLawful(p: Pick<Player, "lawful">): boolean {
  return p.lawful && effectiveEnablawf();
}
