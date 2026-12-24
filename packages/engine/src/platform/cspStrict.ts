/**
 * SYS-platform-beta/test-console-csp-strict (s858 audit): what makes a Content-Security-Policy strict, read the way a
 * browser reads it (CSP Level 3): a fetch directive the policy leaves out falls back to `default-src`; `frame-ancestors`
 * and `base-uri` never fall back, so a policy without them allows any framer and any <base>. Used by the console, editor
 * and game-client tests to check every policy we ship, so one rule set covers all three.
 */

/** The policy's directives by name (lower case), each with its source list; a repeated directive keeps the first, as browsers do. */
export function cspDirectives(policy: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of policy.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (!name) continue;
    const key = name.toLowerCase();
    if (!out.has(key)) out.set(key, sources);
  }
  return out;
}

/** The sources a fetch directive enforces: its own, else `default-src`'s, else undefined (no limit at all). */
function effective(d: Map<string, string[]>, ...chain: string[]): string[] | undefined {
  for (const name of [...chain, "default-src"]) if (d.has(name)) return d.get(name);
  return undefined;
}

/**
 * Every way `policy` falls short of strict, in plain words; empty = strict. Strict means: scripts limited and never
 * inline or eval (script-src-elem and script-src-attr included); plug-ins off (`object-src 'none'`); framing decided
 * (`frame-ancestors` set, never `*`); the base address pinned (`base-uri` 'none' or 'self').
 */
export function cspStrictProblems(policy: string): string[] {
  const d = cspDirectives(policy);
  const problems: string[] = [];
  const scripts: [string, string[] | undefined][] = [
    ["script-src", effective(d, "script-src")],
    ["script-src-elem", effective(d, "script-src-elem", "script-src")],
    ["script-src-attr", effective(d, "script-src-attr", "script-src")],
  ];
  for (const [name, src] of scripts) {
    if (!src) problems.push(`${name}: no limit (neither it nor default-src is set)`);
    else for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "*", "data:", "http:", "https:"]) {
      if (src.includes(bad)) problems.push(`${name}: allows ${bad}`);
    }
  }
  const object = effective(d, "object-src");
  if (!object || object.join(" ") !== "'none'") problems.push(`object-src: ${object ? object.join(" ") : "no limit"} (want 'none')`);
  const frame = d.get("frame-ancestors");
  if (!frame?.length) problems.push("frame-ancestors: not set (any site may frame the page)");
  else if (frame.includes("*")) problems.push("frame-ancestors: allows *");
  const base = d.get("base-uri");
  if (!base?.length) problems.push("base-uri: not set (a <base> tag could move every relative address)");
  else if (!(base.join(" ") === "'none'" || base.join(" ") === "'self'")) problems.push(`base-uri: ${base.join(" ")} (want 'none' or 'self')`);
  return problems;
}
