/**
 * SYS-platform-beta/console-actions-origin: where a queued sysop action came from, for the Sysop actions list's "From"
 * column. Only a short label is kept, never the raw user agent.
 *   computer  the console in a computer's browser
 *   phone     the console on a phone (a paired phone, or a phone's browser)
 *   tablet    the console on a tablet
 *   server    the command line on the server (no console in between)
 * Old rows have no origin (null): the list shows nothing for them rather than a guess.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export const ACTION_ORIGINS = ["computer", "phone", "tablet", "server"] as const;
export type ActionOrigin = (typeof ACTION_ORIGINS)[number];

/** The word the CLI takes after `--from=`; anything else is refused there. */
export function isActionOrigin(s: unknown): s is ActionOrigin {
  return typeof s === "string" && (ACTION_ORIGINS as readonly string[]).includes(s);
}

/** A request's device class from its User-Agent. An iPad's Safari says "Macintosh", so a paired phone is told apart elsewhere. */
export function originFromUserAgent(ua: string | undefined): ActionOrigin {
  const s = ua ?? "";
  if (/iPad|Tablet|PlayBook|Silk/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s))) return "tablet";
  if (/iPhone|iPod|Android.*Mobile|Windows Phone|Mobile.*Firefox|\bMobi\b/i.test(s)) return "phone";
  return "computer";
}

/** The origin of the request being served; the console's runners read it when they call the CLI. */
export const actionOrigin = new AsyncLocalStorage<ActionOrigin>();

/** `args` with the current request's origin added, or unchanged outside a request. */
export function withOrigin(args: string[]): string[] {
  const o = actionOrigin.getStore();
  return o ? [...args, `--from=${o}`] : args;
}
