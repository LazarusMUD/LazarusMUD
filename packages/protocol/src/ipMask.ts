/**
 * SYS-platform-beta/admin-connections-tab (owner-questions-2026-11-05 §14): the operator console shows masked addresses
 * only. Full addresses stay server-side, where matching (same-IP groups, IP bans) happens; they never reach the console.
 */

/** IPv4 keeps its last two octets (`*.*.100.103`); IPv6 its last two groups; anything else is `?`. */
export function maskIp(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(ip);
  if (v4) return `*.*.${v4[3]}.${v4[4]}`;
  if (ip.includes(":")) {
    const groups = ip.split(":").filter((g) => g !== "");
    if (groups.length >= 2) return `*:${groups.slice(-2).join(":")}`;
  }
  return "?";
}

/**
 * A letter per full address shared by two or more of `ips` (A, B, … in first-seen order); a lone address gets "".
 * The letters are only meaningful within one reply.
 */
export function ipGroups(ips: readonly string[]): string[] {
  const count = new Map<string, number>();
  for (const ip of ips) count.set(ip, (count.get(ip) ?? 0) + 1);
  const letter = new Map<string, string>();
  return ips.map((ip) => {
    if ((count.get(ip) ?? 0) < 2 || ip === "unknown") return "";
    if (!letter.has(ip)) letter.set(ip, String.fromCharCode(65 + (letter.size % 26)));
    return letter.get(ip)!;
  });
}

/**
 * SYS-platform-beta/sysop-accounts-view (audit gap 16): one spelling per address, so a ban typed by hand as `1.2.3.4`
 * matches a socket peer seen as `::ffff:1.2.3.4`. IPv6 is lower-cased; anything that is not an address gives null.
 */
export function canonicalIp(ip: string): string | null {
  const t = ip.trim();
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(t);
  if (v4) return v4.slice(1).every((o) => Number(o) <= 255) ? v4.slice(1).map(Number).join(".") : null;
  if (/^[0-9a-f:]+$/i.test(t) && t.includes(":") && t.split(":").length <= 8 && (t.match(/::/g) ?? []).length <= 1) return t.toLowerCase();
  return null;
}
