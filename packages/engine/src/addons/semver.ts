/**
 * SYS-platform-beta/addon-host-core (ADR-0042 rules 1, 5): the version checks an add-on's `addon.json` asks for. A plain
 * semver version (`1.2.3`, no pre-release or build tag) and the range forms npm uses most:
 *   `1.2.3` / `=1.2.3`  exactly
 *   `^1.2.3`            same major (for 0.x: same minor; for 0.0.x: exactly)
 *   `~1.2.3`            same minor
 *   `>=1.2.3` `>1.2.3` `<=1.2.3` `<1.2.3`
 *   `1.2.x` `1.x` `*`   a wildcard
 * Comparators separated by spaces must all hold; `||` joins alternatives. Anything else is not a range (refused, never
 * read loosely: a manifest the host cannot read is a manifest it does not load).
 */

export type Version = readonly [number, number, number];

const NUM = "(0|[1-9]\\d{0,8})";
const VERSION_RE = new RegExp(`^${NUM}\\.${NUM}\\.${NUM}$`);

/** `1.2.3` -> [1, 2, 3]; anything else (a `v` prefix, a pre-release, leading zeros) -> null. */
export function parseVersion(text: string): Version | null {
  const m = VERSION_RE.exec(String(text).trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
}

type Test = (v: Version) => boolean;

const WILD_RE = new RegExp(`^${NUM}(?:\\.(${NUM.slice(1, -1)}|[xX*]))?(?:\\.(${NUM.slice(1, -1)}|[xX*]))?$`);

function comparator(token: string): Test | null {
  if (token === "*" || token === "x" || token === "X") return () => true;
  const op = /^(>=|<=|>|<|=|\^|~)?(.*)$/.exec(token)!;
  const sign = op[1] ?? "";
  const body = op[2]!;
  const exact = parseVersion(body);
  if (exact) {
    const c = (v: Version) => compareVersions(v, exact);
    const [maj, min] = exact;
    switch (sign) {
      case "":
      case "=": return (v) => c(v) === 0;
      case ">=": return (v) => c(v) >= 0;
      case ">": return (v) => c(v) > 0;
      case "<=": return (v) => c(v) <= 0;
      case "<": return (v) => c(v) < 0;
      case "~": return (v) => c(v) >= 0 && v[0] === maj && v[1] === min;
      case "^":
        if (maj > 0) return (v) => c(v) >= 0 && v[0] === maj;
        if (min > 0) return (v) => c(v) >= 0 && v[0] === 0 && v[1] === min;
        return (v) => c(v) === 0;
    }
    return null;
  }
  // A wildcard (`1.x`, `1.2.x`, `1`): only bare or `=`.
  if (sign !== "" && sign !== "=") return null;
  const w = WILD_RE.exec(body);
  if (!w) return null;
  const parts = [w[1], w[2], w[3]];
  const fixed: number[] = [];
  for (const p of parts) {
    if (p === undefined || /^[xX*]$/.test(p)) break;
    fixed.push(Number(p));
  }
  // `1.x.3` is not a range.
  if (parts.slice(fixed.length).some((p) => p !== undefined && !/^[xX*]$/.test(p))) return null;
  return (v) => fixed.every((n, i) => v[i] === n);
}

/** Read a range; null when it is not one of the forms above. */
export function parseRange(range: string): ((v: Version) => boolean) | null {
  const text = String(range).trim();
  if (!text) return null;
  const alts: Test[] = [];
  for (const alt of text.split("||")) {
    const tokens = alt.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return null;
    const tests: Test[] = [];
    for (const t of tokens) {
      const c = comparator(t);
      if (!c) return null;
      tests.push(c);
    }
    alts.push((v) => tests.every((t) => t(v)));
  }
  return (v) => alts.some((a) => a(v));
}

/** Does `version` satisfy `range`? False when either is unreadable. */
export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version);
  const r = parseRange(range);
  return !!v && !!r && r(v);
}
