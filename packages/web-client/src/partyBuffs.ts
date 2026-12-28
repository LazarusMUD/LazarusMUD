import { useEffect, useState } from "react";
import { loadGameData, gameDataVersion, useGameDataVersion } from "./gameData.js";
import type { GameState, KnownSpell } from "@lazarus/automation/model/stream/game-state";
import type { BuffCandidate, BuffCast } from "@lazarus/automation/nav/buffNames";
import type { QuestDetectors, QuestLandings } from "@lazarus/automation/nav/questLearn";
import { lightNames, type LightOuts } from "@lazarus/automation/nav/lightOut";
import type { CatalogItem } from "@lazarus/automation/nav/catalog";
import { linesUp } from "@lazarus/automation/automation/buffs";
import { itemCureTable, type ItemCureTable } from "@lazarus/automation/automation/itemUse";

/** One buff tag: the word on the member's name row and the name in its hover/tap list (owner s527: short on the row, full on tap). */
export interface BuffTag { short: string; full: string }

/**
 * The server's tables from nav.json: an `st` line exactly one spell prints -> that spell's short and full name; and
 * (party-buff-names-from-casts) every line -> all the spells that print it (`candidates`), absent from an older server.
 */
export interface BuffNameTables {
  short: Readonly<Record<string, string>>;
  full: Readonly<Record<string, string>>;
  candidates?: Readonly<Record<string, readonly BuffCandidate[]>>;
}

/** Where a tag may take a learned name from (party-buff-names-from-casts): your own record of the member, and its report. */
export interface BuffClaims {
  /** What this client learned of the member (`GameState.buffSources[who]`): its casts on them, the room's lines. */
  learned?: Readonly<Record<string, readonly string[]>>;
  /** The member's own report (`buffs` `names`): what its client learned. Another player's word: checked like the rest. */
  reported?: Readonly<Record<string, readonly string[]>>;
  /** The full name the member's server gave for each reported line, in order (its report's `named`; "" = none). Checked too. */
  named?: readonly string[];
}

/**
 * The claims about `member`'s lines (party-buff-bare-blocks): the member's own report `names` and every other member's
 * `gave[member]`, joined per line, once each. Still only claims: `buffTags` checks them against the line's candidates.
 */
export function reportedClaims(member: string, partyBuffs: GameState["partyBuffs"]): Record<string, string[]> {
  const who = member.toLowerCase();
  // A Map, not an object: a line is another player's text ("__proto__" too).
  const out = new Map<string, string[]>();
  const add = (src: Readonly<Record<string, readonly string[]>> | undefined) => {
    for (const line of Object.keys(src ?? {})) {
      const list = src![line];
      if (!Array.isArray(list)) continue;
      const got = out.get(line) ?? out.set(line, []).get(line)!;
      for (const n of list) if (typeof n === "string" && !got.includes(n)) got.push(n);
    }
  };
  add(own(partyBuffs, who)?.names);
  for (const [sender, rep] of Object.entries(partyBuffs)) if (sender !== who) add(own(rep.gave, who));
  return Object.fromEntries(out);
}

/**
 * SYS-platform-beta/party-panel: the Party panel's tags for a member's reported buffs (the party channel's `buffs` report,
 * party-buff-reports): the lines the member's own `st` shows, restyled, never added to (ADR-0021). A line one of your own
 * spells prints, and only that one, is named by that spell (short on the row, full name in the list); any other line is
 * shortened (line 3 -> "lucky"). A line two of your spells share (bless and chant: line 3) stays a
 * short line: which one it is isn't known. After your own spells, the server's tables (`names`, nav/buffNames.ts) name a
 * line exactly one spell in the game prints.
 *
 * SYS-platform-beta/party-buff-names-from-casts (owner 2026-11-21): before those, the spells learned from the cast lines
 * (nav/buffSources.ts), yours (`claims.learned`) and the member's report (`claims.reported`) together. A learned name is
 * taken only when it is one of the spells the game prints that very line for (`names.candidates`); anything else is
 * ignored, so a forged report can't put a word on the panel the line couldn't carry.
 *
 * party-buff-names-shared-line (s530 live): `st` prints a line once per spell, so bless and chant up together show their shared line (line 3) twice. Each copy takes its own learned name when the learned names are exactly as many as the copies; with
 * fewer, the unnamed copies fall back as above (never repeating a learned name); with more (one wore off: both spells'
 * wear-off line is line 1, so which one went is unknown), every copy falls back.
 *
 * buff-strip-server-names (ADR-0021 amendment 2026-12-15): before all of these, the name the member's server gave for that very
 * line (`claims.named`), under the same check. The rest is for a member whose client or server is older and sends none.
 */
export function buffTags(up: readonly string[], spells: readonly KnownSpell[] | null, names: BuffNameTables | null = null, claims: BuffClaims = {}): BuffTag[] {
  const count = new Map<string, number>();
  for (const line of up) count.set(line, (count.get(line) ?? 0) + 1);
  const learnedFor = new Map<string, BuffTag[]>();
  for (const [line, k] of count) {
    const got = claimedTags(line, [claims.learned, claims.reported], names);
    learnedFor.set(line, got.length <= k ? got : []);
  }
  const named = up.map((line, i) => namedTag(line, claims.named?.[i], names));
  const used = new Map<string, number>();
  return up.map((line, at) => {
    if (named[at]) return named[at];
    // A copy with no name beside one that has it: which spell it is isn't known, so never the learned guess.
    if (up.some((l, j) => l === line && named[j])) return plainTag(line);
    const got = learnedFor.get(line)!;
    const i = used.get(line) ?? 0;
    used.set(line, i + 1);
    if (i < got.length) return got[i];
    const tag = fallbackTag(line, spells, names);
    return got.some((t) => t.short === tag.short) ? plainTag(line) : tag;
  });
}

/** The tag for a server-given full name, only when the spell of that name prints this line; else null. */
function namedTag(line: string, full: string | undefined, names: BuffNameTables | null): BuffTag | null {
  const list = full ? own(names?.candidates, line) : undefined;
  const hit = Array.isArray(list) ? list.find((c) => c.full === full) : undefined;
  return hit ? { short: hit.short, full: hit.full } : null;
}

/** The tag for a line no learned name covers: your one spell that prints it, the server's one-spell table, else the line. */
function fallbackTag(line: string, spells: readonly KnownSpell[] | null, names: BuffNameTables | null): BuffTag {
  const mine = (spells ?? []).filter((k) => k.upLine === line);
  if (mine.length === 1) return { short: mine[0].short, full: mine[0].name };
  const short = own(names?.short, line);
  if (short) return { short, full: own(names?.full, line) ?? short };
  return plainTag(line);
}

const plainTag = (line: string): BuffTag => {
  const w = shortLine(line);
  return { short: w, full: w };
};

/** `table[key]` when the table has it as its own string (a reported line may be any text, "constructor" too). */
function own<T>(table: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return table && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

/** The learned names for `line`, from every source, once each: only those of the spells that print that line. */
function claimedTags(line: string, from: readonly (Readonly<Record<string, readonly string[]>> | undefined)[], names: BuffNameTables | null): BuffTag[] {
  const list = own(names?.candidates, line);
  if (!Array.isArray(list)) return [];
  const out: BuffTag[] = [];
  for (const src of from) {
    const said = own(src, line);
    if (!Array.isArray(said)) continue;
    for (const n of said) {
      const hit = typeof n === "string" ? list.find((c) => c.short === n) : undefined;
      if (hit && !out.some((t) => t.short === hit.short)) out.push({ short: hit.short, full: hit.full });
    }
  }
  return out;
}

/** Gap between tags on the name row, in px (layout.css `.party-buffs-row` gap). */
const TAG_GAP = 4;
/**
 * How many tags fit in `width`: all of them when they do, else as many as leave room for the "+N" (the ruler's last width).
 */
export function fitCount(width: number, widths: readonly number[]): number {
  const tags = widths.slice(0, -1);
  const plus = widths[widths.length - 1] ?? 0;
  const span = (n: number) => tags.slice(0, n).reduce((a, w) => a + w, 0) + Math.max(0, n - 1) * TAG_GAP;
  if (span(tags.length) <= width) return tags.length;
  let n = tags.length;
  while (n > 0 && span(n) + TAG_GAP + plus > width) n--;
  return n;
}

type NavBuffs = {
  buffNames?: Record<string, string>;
  buffFullNames?: Record<string, string>;
  buffCasts?: BuffCast[];
  buffCandidates?: Record<string, BuffCandidate[]>;
  questDetectors?: QuestDetectors;
  questLandings?: QuestLandings;
  lightOuts?: LightOuts;
  items?: CatalogItem[];
};
let loading: Promise<{ names: BuffNameTables | null; casts: BuffCast[]; quest: QuestDetectors; landings: QuestLandings; lightOuts: LightOuts; itemCures: ItemCureTable; lights: ReadonlySet<string> }> | null = null;
let loadedAt = -1;
/** nav.json's buff tables, fetched once per map-data version: the name tables (null when absent) and the cast table the learner reads. */
export function loadBuffTables(): Promise<{ names: BuffNameTables | null; casts: BuffCast[]; quest: QuestDetectors; landings: QuestLandings; lightOuts: LightOuts; itemCures: ItemCureTable; lights: ReadonlySet<string> }> {
  if (loadedAt !== gameDataVersion()) { loading = null; loadedAt = gameDataVersion(); }
  loading ??= loadGameData<NavBuffs>("/data/nav.json", {}).then((c) => ({
    names: c.buffNames ? { short: c.buffNames, full: c.buffFullNames ?? {}, ...(c.buffCandidates ? { candidates: c.buffCandidates } : {}) } : null,
    casts: Array.isArray(c.buffCasts) ? c.buffCasts : [],
    quest: c.questDetectors && typeof c.questDetectors === "object" ? c.questDetectors : {},
    landings: c.questLandings && typeof c.questLandings === "object" ? c.questLandings : {},
    lightOuts: c.lightOuts && typeof c.lightOuts === "object" ? c.lightOuts : {},
    // automation-cures-beyond-poison-review (b): what each item cures, from the catalogue items' `cures` (owner pick 4a).
    itemCures: itemCureTable(Array.isArray(c.items) ? c.items : []),
    lights: lightNames(Array.isArray(c.items) ? c.items : []),
  }));
  return loading;
}

/** The server's line -> spell name tables (nav.json `buffNames`, `buffFullNames`, `buffCandidates`); null until they arrive or when absent. */
export function useBuffNames(): BuffNameTables | null {
  const [t, setT] = useState<BuffNameTables | null>(null);
  const dataVersion = useGameDataVersion(); // client-map-refetch-after-publish
  useEffect(() => {
    let live = true;
    void loadBuffTables().then((v) => live && setT(v.names));
    return () => { live = false; };
  }, [dataVersion]);
  return t;
}

/** line 3 -> a resistance phrase; a line in another shape is kept as it is, trimmed of its stop. */
export function shortLine(line: string): string {
  const t = line.trim().replace(/[.!]+$/, "");
  const m = /^You (?:feel|are|have)\s+(.+)$/i.exec(t);
  return m ? m[1] : t;
}

/** One mark on a member's row: a kept buff the member's report doesn't show (short tag, full words for hover). */
export interface MissingTag { short: string; full: string }

/**
 * SYS-platform-beta/mudplay-party-buffs-glance (owner pick c, s777): the buffs this character's Buffs settings keep on party
 * members (`target: "members"`, not a light rule; a spell it knows with an `st` line) that member `report` doesn't show now.
 * Only from what the game printed: the member's own `st` lines (party-buff-reports), so a member who never reported gets
 * nothing (null report = unknown, never "missing"). Counting as the keeper does (`automation/buffs.ts` memberMarks): per
 * `st` line, the rules behind it beyond the copies showing are down. When spells share a line and only some copies show,
 * which one is down isn't known: one mark names them together ("bles/chan", "Bless or Chant"). A report that names the spell behind
 * each line (`named`, buff-keeper-shared-line-names) says which one.
 */
export function keptMissing(
  rules: readonly { spell: string; target?: string; kind?: string }[] | null | undefined,
  spells: readonly KnownSpell[] | null,
  report: { up: readonly string[]; named?: readonly string[] } | null | undefined,
): MissingTag[] {
  if (!report || !rules || !spells) return [];
  const copies = linesUp(report.up, report.named);
  const groups = new Map<string, KnownSpell[]>();
  for (const r of rules) {
    if (r.target !== "members" || r.kind === "light") continue;
    const spell = spells.find((k) => k.short.toLowerCase() === r.spell.trim().toLowerCase());
    if (!spell?.upLine || !spell.onUser) continue;
    const behind = copies.key(spell);
    const kept = groups.get(behind) ?? [];
    if (!kept.includes(spell)) kept.push(spell);
    groups.set(behind, kept);
  }
  const out: MissingTag[] = [];
  for (const [behind, kept] of groups) {
    const showing = copies.of(behind);
    if (showing >= kept.length) continue;
    if (showing === 0) {
      for (const s of kept) out.push({ short: s.short.toLowerCase(), full: s.name });
    } else {
      out.push({ short: kept.map((s) => s.short.toLowerCase()).join("/"), full: kept.map((s) => s.name).join(" or ") });
    }
  }
  return out;
}
