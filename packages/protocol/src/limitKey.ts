/**
 * auth-abuse-review A3 (SYS-platform-beta/auth-ipv6-limit-key): the one key every per-address limit (counters, windows, caps) uses.
 * One IPv6 /64 is a single subscriber with endless addresses, so a limit keyed on the full address is no limit. IPv4 (and
 * IPv4-mapped IPv6, either spelling) keys as the dotted address; IPv6 keys as its /64 prefix in one spelling ("2001:db8:1:2::");
 * anything else ("local", "unknown", garbage) keys as itself. IP bans and the sign-in history stay on the full address.
 */
export function limitKey(ip: string): string {
  let t = ip.trim().toLowerCase();
  if (t.startsWith("[") && t.endsWith("]")) t = t.slice(1, -1);
  const zone = t.indexOf("%");
  if (zone >= 0) t = t.slice(0, zone);
  const v4 = parseV4(t);
  if (v4) return v4;
  if (!t.includes(":") || !/^[0-9a-f:.]+$/.test(t)) return ip;
  let words: number[] | null = expand(t);
  if (!words) return ip;
  // ::ffff:a.b.c.d written in hex (::ffff:102:304) is still the IPv4 address.
  if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
    return `${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`;
  }
  words = words.slice(0, 4);
  return `${words.map((w) => w.toString(16)).join(":")}::`;
}

function parseV4(t: string): string | null {
  const m = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(t);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n <= 255) ? o.join(".") : null;
}

/** Eight 16-bit words of an IPv6 text (a dotted IPv4 tail allowed), or null when it is not one. */
function expand(t: string): number[] | null {
  const halves = t.split("::");
  if (halves.length > 2) return null;
  const read = (s: string): number[] | null => {
    if (s === "") return [];
    const out: number[] = [];
    const parts = s.split(":");
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (i === parts.length - 1 && p.includes(".")) {
        const o = parseV4(p)?.split(".").map(Number);
        if (!o) return null;
        out.push((o[0] << 8) | o[1], (o[2] << 8) | o[3]);
      } else if (/^[0-9a-f]{1,4}$/.test(p)) out.push(parseInt(p, 16));
      else return null;
    }
    return out;
  };
  const head = read(halves[0]);
  const tail = halves.length === 2 ? read(halves[1]) : [];
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const gap = 8 - head.length - tail.length;
  if (gap < 1) return null;
  return [...head, ...new Array<number>(gap).fill(0), ...tail];
}
