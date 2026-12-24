/**
 * SYS-platform-beta/editor-remote-builders, part 2 (ADR-0039 Amendment 2): the builders' door's own guards, apart from the
 * request handler (adminConsole.ts `builderDoor`). Threat list: mmud/docs/ideas/editor-experience.md §16.
 *  - `builderHostProblem` (T9): the builders' address must be a plain domain of its own, never the console's address or the
 *    game's (nor a domain above either) (one origin again would undo the amendment). A problem keeps the door shut.
 *  - `addonPublicOrigin` (T10): where add-ons' links (the editor's invites) point: the builders' address when the door is on.
 *  - `createDoorLimiter` (T8): a token bucket per visitor address over every door request.
 */

/** A plain domain, as the console's own address setting takes it (consoleSettings.ts ADMIN_CONSOLE_PHONE_HOST). */
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The editor add-on's page: where the builders' bare address goes (the mount in its manifest). */
export const EDITOR_PAGE = "/editor/";

/** Why `host` cannot be the builders' address, or null. `phoneHost` = the console's address; `gameOrigin` = CLIENT_ORIGIN. */
export function builderHostProblem(host: string, others: { phoneHost?: string | undefined; gameOrigin?: string | undefined }): string | null {
  if (!DOMAIN_RE.test(host)) return "not a plain domain (like build.mygame.com)";
  const phone = others.phoneHost?.toLowerCase() ?? "";
  let game = "";
  try {
    game = others.gameOrigin ? new URL(others.gameOrigin).hostname.toLowerCase() : "";
  } catch { /* not an origin: nothing to compare */ }
  // A parent of either (mygame.com over console.mygame.com) could set Domain= cookies on it: refused as the same.
  const covers = (other: string) => !!other && (host === other || other.endsWith(`.${host}`));
  if (covers(phone)) return "the same as the console's address, or a domain above it";
  if (covers(game)) return "the same as the game domain, or a domain above it";
  return null;
}

/**
 * The Remote builders card's words for `builderHostProblem` (console Settings: Save and Check refuse in these, the log line
 * keeps the short form above).
 */
export function builderHostRefusal(host: string, others: { phoneHost?: string | undefined; gameOrigin?: string | undefined }): string | null {
  const problem = builderHostProblem(host, others);
  if (!problem) return null;
  if (problem.startsWith("not a plain domain")) return "Type a domain, like build.mygame.com.";
  const [which, eg] = problem.includes("console's") ? ["the console's address", "console.mygame.com"] : ["the game domain", "play.mygame.com"];
  return `This is ${which}, or a domain that covers it (mygame.com covers ${eg}). Use a name of its own, like build.mygame.com.`;
}

/** Add-ons' public origin (addon-api 1.17.0 `ctx.publicOrigin`): the builders' door when on, else the console's address. */
export function addonPublicOrigin(builderHost: string | undefined, phoneHost: string | undefined): string | undefined {
  if (builderHost) return `https://${builderHost}`;
  return phoneHost ? `https://${phoneHost}` : undefined;
}

/** A visitor's address as a limit key: an IPv6 address by its /64 (one household or host), so rotating within it buys nothing. */
export function doorAddressKey(address: string | undefined): string {
  if (!address) return "?";
  if (!address.includes(":") || /^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(address)) return address.replace(/^::ffff:/i, "");
  const [head = "", tail] = address.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail !== undefined && tail !== "" ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export interface DoorLimit {
  /** Requests a visitor may make at once. */
  burst: number;
  /** Requests a second the bucket refills. */
  perSec: number;
}

// cap: abuse every door request per visitor address: a page load is ~30 files, an editing session a few calls a second
export const DOOR_LIMIT: DoorLimit = { burst: 240, perSec: 8 };
// cap: storage the most visitor addresses held at once; past it the fullest buckets (idle visitors) go first
const DOOR_LIMIT_MAX_KEYS = 20_000;

/** `take(address)` = may this request go on. Full buckets are forgotten once there are too many addresses. */
export function createDoorLimiter(limit: DoorLimit = DOOR_LIMIT, now: () => number = () => Date.now(), maxKeys = DOOR_LIMIT_MAX_KEYS): { take(address: string | undefined): boolean } {
  const buckets = new Map<string, { tokens: number; at: number }>();
  const refill = (b: { tokens: number; at: number }, t: number) => {
    b.tokens = Math.min(limit.burst, b.tokens + ((t - b.at) / 1000) * limit.perSec);
    b.at = t;
  };
  return {
    take(address) {
      const key = doorAddressKey(address);
      const t = now();
      let b = buckets.get(key);
      if (!b) {
        if (buckets.size >= maxKeys) {
          for (const [k, v] of buckets) {
            refill(v, t);
            if (v.tokens >= limit.burst) buckets.delete(k);
          }
          // Still full: the least recently seen go.
          for (const k of buckets.keys()) {
            if (buckets.size < maxKeys) break;
            buckets.delete(k);
          }
        }
        b = { tokens: limit.burst, at: t };
        buckets.set(key, b);
      }
      // Least recently used last in line: eviction (above) takes idle visitors first, never a busy one.
      buckets.delete(key);
      buckets.set(key, b);
      refill(b, t);
      if (b.tokens < 1) return false;
      b.tokens -= 1;
      return true;
    },
  };
}

/**
 * ADR-0039 Amendment 2, changes of 2026-12-10 (owner s791, twice): the editor may frame its own play page and nothing
 * else, at the builders' door and on the console's own address alike. A path under `<mount>/play/` of a `signIn` mount
 * gets `frame-ancestors 'self'`; every other answer keeps `'none'` (editor-sandbox-play T8, design §17.4 and §17.7). The play page runs in an opaque origin (CSP sandbox,
 * T3), so framing it gives the client script none of the editor's powers. `pathname` is the parsed URL's (dot-segments
 * already resolved); the match is exact and case-sensitive, as the door's mount match is.
 */
export function playFrameAncestors(pathname: string, signInMounts: readonly string[]): "'self'" | "'none'" {
  return signInMounts.some((m) => m.startsWith("/") && !m.endsWith("/") && pathname.startsWith(`${m}/play/`)) ? "'self'" : "'none'";
}

/** `csp` with its `frame-ancestors` directive set to `value` (added when the policy has none). */
export function withFrameAncestors(csp: string, value: "'self'" | "'none'"): string {
  const parts = csp.split(";").map((p) => p.trim()).filter(Boolean);
  const i = parts.findIndex((p) => p.split(/\s+/)[0]!.toLowerCase() === "frame-ancestors");
  if (i >= 0) parts[i] = `frame-ancestors ${value}`;
  else parts.push(`frame-ancestors ${value}`);
  return parts.join("; ");
}
