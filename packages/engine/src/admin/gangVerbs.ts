/**
 * SYS-gangs/sysop-gang-verbs: the vanilla sysop's gang verbs as admin-console actions (D-016, ADR-0021: the panel is the
 * operator's tool, the end state on the records is the DLL's). Source
 *
 *   gang disband <name>      SYSOP DISBAND (2084): flags |= GF_DISBANDED|GF_DELETE. Members and players are untouched: each
 *                            member is stripped at his next login (load_player, SYS-gangs/disband-lazy-cleanup) and the
 *                            record goes at the nightly cleanup whatever its count (`GangStore.purgeNightly`).
 *   gang hide <name>         SYSOP DISABLE (2196): flags |= GF_HIDDEN (off TOPTEN GANGS).
 *   gang show <name>         SYSOP ENABLE (2224): flags &= ~GF_HIDDEN.
 *   gang size <n> <name>     SYSOP GANGSIZE (2252): members = atoi(n); only 0 is refused (a negative is taken, as vanilla).
 *   gang list <name> SYSOP LIST GANG (2855, display_gang_members :~5634): the count, the leader, the
 *                            disbanded mark and every character carrying the name, online marked.
 *   set <account> gang <name|none>   SYSOP GOD <user> CHANGE GANG (2628): the character's gang name, cut to 20; no record or
 *                            count is touched. The console also
 *                            reaches an offline character (host modernization). Vanilla's `gang[20]=0` writes one byte past
 *                            the field (+0x6cd, the hair length): not reproduced (mmud/docs/vanilla-bug-fixes.md).
 *
 * The replies are console-only, so they are our own words (dll-originals.md §B, ADR-0021); each cites the DLL line it
 * stands in for (the typed name is echoed, as margv is). The console turns them into its sentences (lib/words.ts gangText). The sysop-key gates (sysdisbandkey, sysdisgangs)
 * and demo mode are the operator's access, which the console's sign-in replaces (D-016).
 */
import { GF_DELETE, GF_DISBANDED, GF_HIDDEN, sameGang, type GangStore } from "../world/gangs.js";

export type GangVerbSpec =
  | { verb: "disband" | "hide" | "show" | "list"; name: string }
  | { verb: "size"; name: string; size: number };

/** The CLI words after `gang`, or an error message. A gang name is one word (margv), as the DLL reads it. */
export function parseGangArgs(words: string[]): GangVerbSpec | string {
  const [verb, a, b] = words;
  if ((verb === "disband" || verb === "hide" || verb === "show" || verb === "list") && words.length === 2) return { verb, name: a! };
  if (verb === "size" && words.length === 3) {
    if (!/^-?\d+$/.test(a!)) return "gang size <n> <name>: n is a whole number";
    return { verb, size: Number(a), name: b! };
  }
  return "gang disband|hide|show|list <name> | gang size <n> <name>";
}

export function decodeGangSpec(arg: string): GangVerbSpec | null {
  try {
    const o = JSON.parse(arg) as { verb?: unknown; name?: unknown; size?: unknown };
    if (typeof o.verb !== "string" || typeof o.name !== "string") return null;
    const spec = parseGangArgs(o.verb === "size" ? [o.verb, String(o.size), o.name] : [o.verb, o.name]);
    return typeof spec === "string" ? null : spec;
  } catch {
    return null;
  }
}

/** One character for `gang list`: given name, and online or not. */
export interface GangRosterEntry {
  name: string;
  online: boolean;
}

/** Run the verb on the store; `roster` supplies the characters carrying a gang name (list only). */
export function runGangVerb(store: GangStore, spec: GangVerbSpec, roster: () => { name: string; gang: string; online: boolean }[] = () => []): string {
  const gng = store.get(spec.name);
  if (!gng) return `no gang named ${spec.name}`;
  switch (spec.verb) {
    case "disband":
      gng.flags |= GF_DISBANDED | GF_DELETE;
      store.touch(gng);
      return `gang ${spec.name} disbanded`;
    case "hide":
      gng.flags |= GF_HIDDEN;
      store.touch(gng);
      return `gang ${spec.name} hidden`;
    case "show":
      gng.flags &= ~GF_HIDDEN;
      store.touch(gng);
      return `gang ${spec.name} shown`;
    case "size":
      if (spec.size === 0) return "member count cannot be 0";
      gng.members = spec.size;
      store.touch(gng);
      return `gang ${spec.name} member count ${gng.members}`;
    case "list": {
      const members = roster().filter((r) => r.gang !== "" && sameGang(r.gang, gng.name));
      return JSON.stringify({
        gang: gng.name, members: gng.members, leader: gng.leader, disbanded: (gng.flags & GF_DISBANDED) !== 0,
        hidden: (gng.flags & GF_HIDDEN) !== 0, exp: gng.exp, characters: members.map(({ name, online }) => ({ name, online })),
      });
    }
  }
}

/** GOD <user> CHANGE GANG: the new name cut to 20 ("none" or "" = no gang); the reply stands in for. */
export function changeGang(player: { gang: string }, given: string, raw: string): string {
  // "none" clears the field: a console convenience (vanilla's margc > 5 needs a word, so it can only rename).
  const next = raw.toLowerCase() === "none" ? "" : raw.slice(0, 20);
  const line = `${given}: gang changed from "${player.gang}" to "${next}"`;
  player.gang = next;
  return line;
}
