import { ORIGINALS_CLIENT as O } from "@lazarus/protocol/originalsClient";

/**
 * SYS-platform-beta/vellum-shell: invented lines standing in for the world's roles the margin reads (no game text in tests or the
 * fixture without BYO data). Shapes as the client meets them: a lead and its list, a bare banner, a blow with verb, target, number.
 */
export const MARGIN_WORLD: Readonly<Record<string, string>> = {
  [O.exits]: "Ways out:\r",
  [O.alsoHere]: "Standing here:\r",
  [O.itemsOnGround[0]]: "You spot\r",
  [O.itemsOnGround[1]]: "lying about.\r",
  [O.combatEngaged]: "*Fight On*\r",
  [O.combatOff]: "*Fight Over*\r",
  [O.ownHit]: "You %s %s, dealing %d!\r",
};
