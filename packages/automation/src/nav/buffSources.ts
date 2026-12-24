import { stripAnsi } from "../model/stream/ansi-strip.js";
import type { BuffCast } from "./buffNames.js";
import { originalsVersion, roleList } from "../model/originals.js";

/**
 * SYS-platform-beta/party-buff-names-from-casts (owner 2026-11-21): which spell put a line under `st`, learned from the cast
 * lines this client is shown. Many lines are printed by several spells (line 3: bless and chant), so the line
 * alone can't name the spell; the cast that came before it can. The lines a cast prints are the engine's
 * `commands/castNoTarget.ts` `displayArgs` / `displaySpellSuccess` / `displayArea` / `displayDefaultLines` (DLL
 * `_DISPLAY_SPELL_SUCCESS`): the caster sees line 1, a target player gets [ability 120's line 2, line 2, the `st` line] in one
 * block, the room sees line 3. Three rules record `who -> st line -> short names` ("self" = this character; every spell
 * learned for a line, since two that share it can both be up):
 *   a. the caster's line 1 of a spell: its target, or "self" when it names this character or the next line is the spell's
 *      `st` line;
 *   b. a target block: a line 2 (or ability 120's line 2 when line 2 is empty) followed at once by the `st` line -> "self";
 *   c. a room line 3 that names the spell and a target -> that target.
 * A record is made only when the lines leave exactly one short name (spells sharing a short count as one). A line with no
 * line 2 before it (a bare `st` line) is never read: `st` itself and monster casts print those
 * (no-finding: a bare `st` line can't tell a cast from `st` itself or a monster's cast; a platform choice, not game behaviour).
 * Pure: the caller feeds the line stream (`castSegments`) and reads `entries()`.
 */

/** What a `%` in a cast line is given, by line (engine `displayArgs`; the built-in lines' own order). */
type Kind = "spell" | "target" | "caster" | "value" | "desc";
type Which = "l1" | "l2" | "l3" | "s1" | "s2" | "s3";

/** The `%` arguments a cast line is printed with: msgStyle bit 0 picks the odd lists; the built-in lines have their own. */
export function argKinds(cast: Pick<BuffCast, "msgStyle" | "dflt">, which: Which): Kind[] {
  if (which === "s1") return ["target"];
  if (which === "s2") return ["caster"];
  if (which === "s3") return ["caster", "target"];
  if (cast.dflt) return which === "l1" ? ["spell", "target"] : which === "l2" ? ["caster", "spell"] : ["caster", "spell", "target"];
  const odd = (cast.msgStyle & 1) !== 0;
  if (which === "l1") return odd ? ["target", "value"] : ["spell", "target", "value"];
  if (which === "l2") return odd ? ["value"] : ["caster", "spell", "value"];
  return odd ? ["target", "desc"] : ["caster", "spell", "target", "desc"];
}

export interface CompiledLine {
  re: RegExp;
  /** The kind of each capture, in order. */
  kinds: Kind[];
}

const CONVERSION = /%%|%[-+ #0']*\d*(?:\.\d+)?([sd])/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A cast line as a whole-line regex: `%s` a lazy capture, `%d` (and a descriptor's `%s`) a number, the rest literal. Null when
 * the line would print stack garbage (a `%s` on the value, a `%d` on a name, more `%`s than arguments): never matched.
 */
export function compileTemplate(template: string, kinds: readonly Kind[]): CompiledLine | null {
  let re = "^";
  let at = 0;
  let k = 0;
  const used: Kind[] = [];
  for (const m of template.matchAll(CONVERSION)) {
    re += escape(template.slice(at, m.index!));
    at = m.index! + m[0].length;
    if (m[0] === "%%") {
      re += "%";
      continue;
    }
    const kind = kinds[k++];
    if (!kind) return null;
    const num = kind === "value" || kind === "desc";
    if (m[1] === "d" ? !num : kind === "value") return null;
    re += num ? "(-?\\d+)" : "(.*?)";
    used.push(kind);
  }
  re += escape(template.slice(at)) + "$";
  return { re: new RegExp(re), kinds: used };
}

/** Area kinds print no target name (engine `displayArgs`: target types 3 and 9-13). */
const BLANK_TARGET = new Set([3, 9, 10, 11, 12, 13]);
/** A given name a capture may record under. */
const NAME = /^[A-Za-z]{1,30}$/;
/** Bounds: names kept (party-sized, and some), lines kept per name. */
// cap: budget 16 party members kept in the buff capture; a group is at most 6 (NGROUP 5 plus the leader)
export const MAX_WHO = 16;
// cap: internal 64 lines kept per member in the buff capture memory
export const MAX_LINES_PER_WHO = 64;
/** Spells kept per line (more than share any one line in the game; a bound, not a game rule). */
// cap: source packages/engine/src/net/partySignal.ts:62 MAX_BUFF_NAMES 8, spells per line
export const MAX_NAMES_PER_LINE = 8;

/** A match of one cast's line: its target capture ("" when the line has none or it is blank). */
function fits(cast: BuffCast, line: CompiledLine, m: RegExpExecArray): { target: string; hasTarget: boolean } | null {
  let target = "";
  let hasTarget = false;
  for (let i = 0; i < line.kinds.length; i++) {
    const v = m[i + 1].trim();
    switch (line.kinds[i]) {
      case "spell":
        if (v !== cast.name) return null;
        break;
      case "caster":
        if (!v) return null;
        break;
      case "target":
        if (BLANK_TARGET.has(cast.target) ? v !== "" : v === "") return null;
        hasTarget = !BLANK_TARGET.has(cast.target);
        target = v;
        break;
    }
  }
  return { target, hasTarget };
}

interface Group {
  line: CompiledLine;
  casts: BuffCast[];
}

/** Each distinct template once, with the casts that print it (many spells share line 1). */
function groups(casts: readonly BuffCast[], which: Which, keep: (line: CompiledLine) => boolean = () => true): Group[] {
  const out = new Map<string, Group | null>();
  for (const c of casts) {
    const t = c[which];
    if (!t) continue;
    const kinds = argKinds(c, which);
    const key = `${t}\u0000${kinds.join(",")}`;
    let g = out.get(key);
    if (g === undefined) {
      const line = compileTemplate(t, kinds);
      g = line && keep(line) ? { line, casts: [] } : null;
      out.set(key, g);
    }
    g?.casts.push(c);
  }
  return [...out.values()].filter((g): g is Group => g !== null);
}

/** The one short name a set of casts leaves, or null (none, or several). */
function oneShort(casts: readonly BuffCast[]): string | null {
  const s = new Set(casts.map((c) => c.short));
  return s.size === 1 ? [...s][0] : null;
}

const PROMPT_LEAD = /^\[HP=[^\]]*\]:\s*/;

/**
 * A raw game line as the learner reads it: split on a bare carriage return (the built-in cast lines and ability 120's lead
 * ride one tell joined by `\r`, which the terminal-style strip would overwrite), colour stripped, a prompt in front dropped.
 */
export function castSegments(raw: string): string[] {
  return raw.split("\r").map((s) => stripAnsi(s).replace(PROMPT_LEAD, "").trim()).filter(Boolean);
}

export class BuffSourceLearner {
  private l1: Group[] = [];
  private l3: Group[] = [];
  private readonly byLine = new Map<string, BuffCast[]>();
  /** The line before a target block's `st` line, per cast: line 2, else ability 120's line 2. */
  private lead = new Map<BuffCast, CompiledLine | null>();
  /** The login set's version the groups were built from (the built-in lines come from it). */
  private builtAt = -1;
  private readonly learned = new Map<string, Map<string, string[]>>();
  private prev: string | null = null;
  private pending: BuffCast[] | null = null;

  constructor(private readonly casts: readonly BuffCast[]) {
    this.build();
  }

  /**
   * The groups from the cast table, a built-in spell (`dflt`) taking the built-in lines from the login set (originals role
   * `castLines`; release-no-original-text): rebuilt when the set changes, with none of them while it is not sent.
   */
  private build(): void {
    this.builtAt = originalsVersion();
    const [d1, d2, d3] = roleList("castLines");
    const casts = this.casts.map((c) => (c.dflt ? { ...c, l1: d1, l2: d2, l3: d3 } : c));
    this.l1 = groups(casts, "l1");
    // Rule c needs the spell's name and a target in the line.
    this.l3 = groups(casts, "l3", (l) => l.kinds.includes("spell") && l.kinds.includes("target"));
    this.byLine.clear();
    this.lead = new Map();
    for (const c of casts) {
      (this.byLine.get(c.line) ?? this.byLine.set(c.line, []).get(c.line)!).push(c);
      const which: Which | null = c.l2 ? "l2" : c.s2 ? "s2" : null;
      this.lead.set(c, which ? compileTemplate(c[which]!, argKinds(c, which)) : null);
    }
  }

  /** One segment of the stream (`castSegments`); `me` = this character's lower-cased given name. True when a record changed. */
  feed(segment: string, me: string): boolean {
    if (this.builtAt !== originalsVersion()) this.build();
    const text = segment.trim();
    if (!text) return false;
    let changed = false;
    const prev = this.prev;
    const pending = this.pending;
    this.prev = text;
    this.pending = null;
    const here = this.byLine.get(text);
    // a, second half: our own cast with no target named, then its `st` line.
    if (pending && here) {
      const hit = pending.filter((c) => c.line === text);
      const short = oneShort(hit);
      if (short) changed = this.record("self", text, short) || changed;
    }
    // b: a target block, its lead line then the `st` line.
    if (prev !== null && here && !pending) {
      const hit = here.filter((c) => {
        const lead = this.lead.get(c);
        const m = lead?.re.exec(prev);
        return !!(lead && m && fits(c, lead, m));
      });
      const short = oneShort(hit);
      if (short) changed = this.record("self", text, short) || changed;
    }
    // a: the caster's line 1.
    const cast: { c: BuffCast; target: string; hasTarget: boolean }[] = [];
    for (const g of this.l1) {
      const m = g.line.re.exec(text);
      if (!m) continue;
      for (const c of g.casts) {
        const f = fits(c, g.line, m);
        if (f) cast.push({ c, ...f });
      }
    }
    if (cast.length) {
      const short = oneShort(cast.map((x) => x.c));
      const targets = new Set(cast.map((x) => (x.hasTarget ? x.target.toLowerCase() : "")));
      const who = targets.size === 1 ? [...targets][0] : "";
      if (short && who && who !== me && NAME.test(who)) {
        for (const line of new Set(cast.map((x) => x.c.line))) changed = this.record(who, line, short) || changed;
      } else if (short && who && who === me) {
        for (const line of new Set(cast.map((x) => x.c.line))) changed = this.record("self", line, short) || changed;
      } else if (!who) this.pending = cast.map((x) => x.c);
    }
    // c: the room's line 3, naming the spell and its target.
    const room: { c: BuffCast; target: string }[] = [];
    for (const g of this.l3) {
      const m = g.line.re.exec(text);
      if (!m) continue;
      for (const c of g.casts) {
        const f = fits(c, g.line, m);
        // the built-in line 2 fits the built-in line 3 too: "you" is the target block, not a name
        if (f?.hasTarget && NAME.test(f.target) && f.target.toLowerCase() !== "you") room.push({ c, target: f.target.toLowerCase() });
      }
    }
    const short = oneShort(room.map((x) => x.c));
    const targets = new Set(room.map((x) => x.target));
    if (short && targets.size === 1) {
      const t = [...targets][0];
      for (const line of new Set(room.map((x) => x.c.line))) changed = this.record(t === me ? "self" : t, line, short) || changed;
    }
    return changed;
  }

  /**
   * `short` put `line` on `who`: kept with the other spells learned for that line (bless and chant both print the same line, line 3, and both can be up: `st` then shows the line twice, party-buff-names-shared-line). A recast moves its name to
   * the end; the oldest name or line goes past the bounds.
   */
  private record(who: string, line: string, short: string): boolean {
    let lines = this.learned.get(who);
    const had = lines?.get(line);
    if (had && had[had.length - 1] === short) return false;
    if (!lines) {
      lines = new Map();
      this.learned.set(who, lines);
      if (this.learned.size > MAX_WHO) this.learned.delete(this.learned.keys().next().value!);
    }
    const next = [...(had ?? []).filter((n) => n !== short), short].slice(-MAX_NAMES_PER_LINE);
    lines.delete(line);
    lines.set(line, next);
    if (lines.size > MAX_LINES_PER_WHO) lines.delete(lines.keys().next().value!);
    return true;
  }

  /** Drops `who`'s records of these lines (they wore off). True when one went. */
  forget(who: string, lines: readonly string[]): boolean {
    const mine = this.learned.get(who);
    if (!mine) return false;
    let changed = false;
    for (const l of lines) changed = mine.delete(l) || changed;
    if (!mine.size) this.learned.delete(who);
    return changed;
  }

  /** Drops every record (another character, or a fresh connection). */
  forgetAll(): void {
    this.learned.clear();
    this.prev = null;
    this.pending = null;
  }

  /** Every record: who ("self" or a lower-cased given name) -> `st` line -> the short names learned for it, oldest cast first. */
  entries(): Record<string, Record<string, string[]>> {
    const out: Record<string, Record<string, string[]>> = {};
    for (const [who, lines] of this.learned) out[who] = Object.fromEntries([...lines].map(([l, n]) => [l, [...n]]));
    return out;
  }
}
