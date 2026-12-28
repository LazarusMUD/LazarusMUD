// Server › Settings › Remote access (SYS-platform-beta/console-remote-access, owner s416): the console's own web address
// is a name under the game's domain, so the sysop types only the first part ("console") and picks the domain from a list
// made from the game's address: the domain is never typed twice. A console address left on an old domain after the game
// moved gets a warning on both pages.

/** Two-part endings that are not a domain anyone owns (so "co.uk" is never offered as the domain). */
const SHARED_ENDINGS = new Set(["co.uk", "org.uk", "me.uk", "ac.uk", "com.au", "net.au", "org.au", "co.nz", "co.jp", "com.br", "co.za", "com.mx", "co.in", "com.sg"]);

/** The host name of the game's address ("https://play.mygame.com" -> "play.mygame.com"), or "" when it has none. */
export function gameHost(clientOrigin: string | undefined): string {
  if (!clientOrigin) return "";
  try { return new URL(clientOrigin).hostname.toLowerCase(); } catch { return ""; }
}

/**
 * The domains the console's address may sit under, shortest first: "play.mygame.com" -> ["mygame.com", "play.mygame.com"].
 * Shortest first because Cloudflare's free certificate covers one level under the domain (console.mygame.com), not two
 * (console.play.mygame.com). Empty for an address with no domain (localhost, an IP).
 */
export function parentDomains(host: string): string[] {
  const parts = host.split(".").filter(Boolean);
  if (parts.length < 2 || /^\d+$/.test(parts[parts.length - 1]!)) return [];
  const out: string[] = [];
  for (let i = parts.length - 2; i >= 0; i--) {
    const d = parts.slice(i).join(".");
    if (!SHARED_ENDINGS.has(d)) out.push(d);
  }
  return out;
}

/** "console.mygame.com" with these domains -> { sub: "console", parent: "mygame.com" }; parent "" when none fits. */
export function splitHost(host: string, parents: string[]): { sub: string; parent: string } {
  const fit = [...parents].sort((a, b) => b.length - a.length).find((p) => host.endsWith(`.${p}`));
  return fit ? { sub: host.slice(0, -fit.length - 1), parent: fit } : { sub: "", parent: "" };
}

/** The first part typed: letters, digits and dashes, dots allowed between parts ("console", "admin.eu"). */
export function subProblem(sub: string, sample = "console"): string | null {
  if (!sub) return null;
  return /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(sub)
    ? null
    : `Use letters, numbers, and dashes only, like ${sample}.`;
}

/**
 * The domain-change warning: the console's address is not under the game's domain any more (the game moved), or null.
 * Only when both are set and the game's address has a domain.
 */
export function remoteDomainWarning(clientOrigin: string | undefined, consoleHost: string | undefined): string | null {
  const host = gameHost(clientOrigin);
  const parents = parentDomains(host);
  if (!consoleHost || !parents.length) return null;
  if (parents.some((p) => consoleHost === p || consoleHost.endsWith(`.${p}`))) return null;
  return `The console address, ${consoleHost}, is not under the game domain, ${parents[0]}. If the game moved to a new domain, change the console address on Remote Access too. Then, in Cloudflare, change the console's Access application and its tunnel route to the new address.`;
}
