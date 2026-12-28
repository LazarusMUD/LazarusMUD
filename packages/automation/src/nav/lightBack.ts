/**
 * SYS-platform-beta/loop-replaces-its-light (owner 2026-12-23): a loop that lost its light and stands in a dark room of its lap gets one
 * back: it buys one, from the bank's coins if need be, or stops in a safe place and says why. Pure: `travel/lightBack.ts` finds the offers and
 * walks. A light spell or a party member's light comes first (`darkHold.ts`), and a character that never carried a light walks on as before.
 */

/** How many it buys with no Restock To on the light: one to burn and one spare, so a loop makes half the trips. */
// cap: engineering lights bought a trip; the player's Restock To and Pick Up win
export const LIGHTS_BOUGHT = 2;

/** One light the shops sell, at the lowest price a shop not found empty this time asks; the caller lists them in the order wanted. */
export interface LightOffer {
  item: string;
  copper: number;
  want: number;
  /** One more of it stays under its Pick Up, and the character can still move (`Shops.lightFits`). */
  fits: boolean;
  /** A way there with the deadly rooms shut (`open`), only through them (`deadly`), or none. */
  way: "open" | "deadly" | "none";
}

export interface LightBackIn {
  offers: readonly LightOffer[];
  copper: number;
  /** The coins the loop keeps on hand (its tolls). */
  float: number;
  /** The bank may still be asked for this light. */
  bank: boolean;
  /** A shop this time had none to sell. */
  dry: boolean;
}

export type LightBackStep = { kind: "buy"; item: string; want: number } | { kind: "bank"; copper: number } | { kind: "stop"; why: string };

const stop = (why: string): LightBackStep => ({ kind: "stop", why: `Stopped: no light left, and ${why}.` });

export function lightBackStep(i: LightBackIn): LightBackStep {
  const open = i.offers.filter((o) => o.way === "open");
  const can = open.filter((o) => o.fits);
  // The bank before a lesser light: the first one wanted is the player's own choice.
  const first = can[0];
  if (first && first.copper > i.copper && i.bank) return { kind: "bank", copper: first.copper * first.want + i.float - i.copper };
  const buy = can.find((o) => o.copper <= i.copper);
  if (buy) return { kind: "buy", item: buy.item, want: buy.want };
  if (can.length) return stop("you can't afford another");
  if (open.length) return stop("another would put you over your carry limits");
  if (i.offers.some((o) => o.way === "deadly")) return stop("every way to a shop that sells one goes through deadly rooms");
  return stop(i.dry ? "the shops you can reach had none to sell" : "no shop you can reach sells one");
}
