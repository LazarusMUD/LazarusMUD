/*
 * The quest graph (SYS-platform-beta/editor-quests S1, design editor-experience.md §15; ADR-0036 phase 4): derived from the
 * world each time it is asked for, never stored (ADR-0036 rule 3). Host tooling (ADR-0021): never loaded by the boot or tick.
 *
 * Nodes: entry points (content/scriptEntries.ts, the list the world check uses), text blocks, and state keys (an ability
 * id, an item, a spell, an exit a remoteaction reveals). Edges: `runs` (entry -> block, with how it runs), `links`
 * (text / roomtext show a block; random / testskill / checkspell run one), and the state edges from QUEST_EFFECTS.
 * A quest = a connected component that holds an entry and a state edge.
 *
 * Problems (ADR-0036 rule 6 "problems shown in place"; warnings: they never block a publish, a vanilla world has some):
 *   unsourced     a line needs (or takes) an ability or item that nothing in the world gives
 *   flag          a `flag` token: it does nothing in vanilla
 *   dead-link     a link to a block that is missing, or that the engine won't run (quests/host.ts blockIsLive)
 *   unreached     a block with script lines that nothing reaches, or a line its block's run mode never runs
 */
import { worldLoadWords } from "./worldLoadWords.js";
import { buildGameData } from "../data/loader.js";
import { WorldDataError } from "../data/worldData.js";
import { blockIsLive } from "../quests/host.js";
import type { GameData, TextBlock } from "../types/templates.js";
import { atol, blockParts, type ScriptOp } from "../shared/scriptText.js";
import { parseBlock, type LineToken, type ScriptLine } from "./questLines.js";
import { scriptEntries, type ScriptRunMode } from "./scriptEntries.js";
import { withDraftApplied } from "./drafts.js";
import type { ContentStore } from "./store.js";
import { s16, u16 } from "../util/int16.js";

export type StateKind = "ability" | "item" | "spell" | "exit";
/** gives: the line makes it so; needs: the line fails without it; takes: needs it and removes it; needsNot: fails WITH it; tests: reads it, no requirement. */
export type QuestEffect = "gives" | "needs" | "takes" | "needsNot" | "tests";

interface EffectRow {
  op: ScriptOp;
  effect: QuestEffect | ((read: (k: number) => number) => QuestEffect | null);
  state: StateKind;
  /** The state id from the token's ATOL reads, or null for none. */
  id: (read: (k: number) => number) => string | null;
  /** Item edges: carried by the player or lying in the room. */
  place?: "carried" | "room";
  source: string;
}

const pos = (v: number): string | null => (v > 0 ? String(v) : null);
const ABILITY_LEARN_SPELL = 160;

/** Which op gives, needs or takes which state: one row per effect, each cited to quests/script.ts runOp. */
export const QUEST_EFFECTS: readonly EffectRow[] = [
  { op: "giveability", effect: "gives", state: "ability", id: (a) => pos(s16(a(0))), source: "script.ts giveability: a grant slot takes id a(0)" },
  { op: "giveability", effect: (a) => (a(0) === ABILITY_LEARN_SPELL ? "gives" : null), state: "spell", id: (a) => pos(u16(a(1))), source: "script.ts giveability: id 160 adds spell a(1) (host.addSpell)" },
  { op: "addability", effect: (a) => (s16(a(0)) === ABILITY_LEARN_SPELL ? null : "gives"), state: "ability", id: (a) => pos(s16(a(0))), source: "script.ts addability: 160 fails, else a slot takes id a(0)" },
  { op: "removeability", effect: "takes", state: "ability", id: (a) => pos(a(0)), source: "script.ts removeability: clears the slot; fails when no slot holds a(0)" },
  { op: "checkability", effect: "needs", state: "ability", id: (a) => pos(s16(a(0))), source: "script.ts checkability: fails without ability a(0) (or under value a(1))" },
  { op: "testability", effect: (a) => (a(1) >= 0 ? "needs" : "tests"), state: "ability", id: (a) => pos(s16(a(0))), source: "script.ts testability: without the ability it fails when a(1) >= 0" },
  { op: "failability", effect: "needsNot", state: "ability", id: (a) => pos(s16(a(0))), source: "script.ts failability: fails WITH ability a(0)" },
  { op: "takeitem", effect: "takes", state: "item", place: "carried", id: (a) => pos(a(0)), source: "script.ts takeitem: host.removeInventoryItem(a(0)); fails when not carried" },
  { op: "giveitem", effect: "gives", state: "item", place: "carried", id: (a) => pos(a(0)), source: "script.ts giveitem: host.addInventoryItem (else dropped in the room)" },
  { op: "hideitem", effect: "gives", state: "item", place: "room", id: (a) => pos(a(0)), source: "script.ts hideitem: host.addRoomItem(a(0), hidden)" },
  { op: "checkitem", effect: "needs", state: "item", place: "carried", id: (a) => pos(a(0)), source: "script.ts checkitem: host.carriesItem(a(0))" },
  { op: "failitem", effect: "needsNot", state: "item", place: "carried", id: (a) => pos(a(0)), source: "script.ts failitem: fails when carried" },
  { op: "roomitem", effect: "needs", state: "item", place: "room", id: (a) => pos(a(0)), source: "script.ts roomitem: host.roomHasItem(a(0))" },
  { op: "failroomitem", effect: "needsNot", state: "item", place: "room", id: (a) => pos(a(0)), source: "script.ts failroomitem: fails when in the room" },
  { op: "clearitem", effect: "takes", state: "item", place: "room", id: (a) => pos(a(0)), source: "script.ts clearitem: host.clearRoomItem(a(0)); fails when absent" },
  { op: "learnspell", effect: "gives", state: "spell", id: (a) => pos(s16(a(0))), source: "script.ts learnspell: adds spell a(0) to the spellbook" },
  { op: "checkspell", effect: "needs", state: "spell", id: (a) => (a(0) >= 0 && a(0) <= 0xffff ? pos(s16(a(0))) : null), source: "script.ts checkspell: spell a(0) must be ACTIVE on the player" },
  {
    op: "remoteaction",
    effect: (a) => (s16(a(3)) >= 0 && s16(a(3)) < 0xb ? "gives" : null),
    state: "exit",
    id: (a) => (a(0) > 0 ? `${a(0)}.${s16(a(3))}` : null),
    source: "script.ts remoteaction: host.remoteAction(room a(0) on the player's map, msg, code, exit a(3) < 11)",
  },
];

/** The ops that show or run another block: [op, the read that names it, how the target runs]. */
const LINKS: readonly [ScriptOp, number, "display" | ScriptRunMode][] = [
  ["text", 0, "display"], // script.ts text: longText(a(0))
  ["roomtext", 0, "display"], // script.ts roomtext: longText(a(0), toRoom)
  ["random", 0, "random"], // script.ts random: performRandomBlock(a(0))
  ["testskill", 1, "whole"], // script.ts skillOp: the fail block (after the skill word) runs whole
  ["checkspell", 1, "whole"], // script.ts checkspell: performTextBlockAsSpecialCommand(a(1)) when the spell is not active
];

export interface QuestNode {
  /** `entry:<kind>:<id>:<field>`, `block:<id>`, `ability:<id>`, `item:<id>`, `spell:<id>`, `exit:<room>.<exit>`. */
  id: string;
  type: "entry" | "block" | StateKind;
  label: string;
}

export interface QuestEdge {
  from: string;
  to: string;
  kind: "runs" | "links" | QuestEffect;
  /** runs / links: how the target runs (display = shown, not run). */
  mode?: "display" | ScriptRunMode;
  /** Item edges: carried or in the room. */
  place?: "carried" | "room";
  /** The line it comes from (links and state edges). */
  part?: number;
  line?: number;
  op?: ScriptOp;
}

export type QuestProblemCode = "unsourced" | "flag" | "dead-link" | "unreached";

export interface QuestProblem {
  severity: "warning";
  code: QuestProblemCode;
  kind: "textblocks";
  id: string;
  part: number;
  line: number;
  token?: string;
  message: string;
  /** What would fix it. */
  fix: string;
}

export interface Quest {
  /** Every node of the component, entries first. */
  nodes: string[];
  entries: string[];
  blocks: string[];
  states: string[];
}

export interface QuestGraph {
  nodes: QuestNode[];
  edges: QuestEdge[];
  quests: Quest[];
  problems: QuestProblem[];
  /** The world would not load (the engine refuses it): nothing else is filled. */
  loadError?: string;
}

/** How a block is run, from every way it is reached; "unknown" when nothing reaches it (all tokens are read). */
type Mode = ScriptRunMode | "display";

/** Does token `ti` of `line` run when its block runs in `mode`? Pattern and random lines spend their first token as the head. */
function tokenRuns(line: ScriptLine, ti: number, modes: ReadonlySet<Mode>): boolean {
  if (modes.size === 0) return true;
  if (modes.has("whole")) return true;
  if (modes.has("pattern") || modes.has("random")) return ti > 0;
  return false;
}

const readOf = (t: LineToken) => (k: number) => t.args.find((a) => a.pos === k && !a.afterSkillWord)?.value ?? 0;
const skillReadOf = (t: LineToken) => (k: number) => t.args.find((a) => a.pos === k && a.afterSkillWord)?.value ?? 0;

/**
 * The lines of one part that a mode runs (1-based line numbers of the line holding each run token list), with why the
 * others are not. pattern / random follow the colon scan of performSpecialCommand / performRandomBlock; whole follows
 * performTextBlockAsSpecialCommand. `rollFloor` carries the random scan's running highest threshold across parts.
 */
function linesRun(text: string, mode: ScriptRunMode, state: { maxThreshold: number }): Map<number, string | null> {
  const lineOf = (i: number) => text.slice(0, i).split("\n").length;
  const out = new Map<number, string | null>(); // line -> null (runs) or the reason it never does
  if (mode === "whole") {
    let start = 0;
    let line = 1;
    for (;;) {
      out.set(line, null);
      const nl = text.indexOf("\n", start);
      if (nl < 0) break;
      start = nl + 1;
      line++;
      if (text.indexOf(":", start) < 0) {
        for (let l = line; l <= text.split("\n").length; l++) out.set(l, "no `:` follows it in its record, so the block stops before it");
        break;
      }
    }
    return out;
  }
  let lineStart = 0;
  for (;;) {
    const colon = text.indexOf(":", lineStart);
    if (colon < 0) break;
    const nl = text.indexOf("\n", colon + 1);
    const line = lineOf(colon);
    if (mode === "pattern") {
      const glued = text.slice(lineStart, colon).includes("\n");
      out.set(line, glued ? "its pattern starts on a line above (a line with no `:`), so it never matches what a player types" : null);
    } else {
      const n = atol(text.slice(lineStart, colon));
      const floor = Math.max(state.maxThreshold, 0);
      // GENRDN(0,100) draws 0..99 (combat/resolve.ts genrnd); the first line whose N is above the roll runs
      out.set(line, floor < n && state.maxThreshold <= 99 ? null : n <= 0 ? `its chance number ${n} is never above the roll (0 to 99), so it is never picked` : `its chance number ${n} is not above an earlier line's (${state.maxThreshold}), so it is never picked`);
      state.maxThreshold = Math.max(state.maxThreshold, n);
    }
    if (nl < 0) break;
    lineStart = nl + 1;
  }
  return out;
}

function isScriptLike(lines: ScriptLine[][]): boolean {
  return lines.some((part) => part.some((l) => l.tokens.some((t) => t.op !== null)));
}

/** The graph of the store as it stands (inside withDraftApplied for a draft). */
export function buildQuestGraph(store: ContentStore): QuestGraph {
  let gd: GameData;
  try {
    gd = buildGameData(store.rawContent());
  } catch (e) {
    if (!(e instanceof WorldDataError)) throw e;
    return { nodes: [], edges: [], quests: [], problems: [], loadError: worldLoadWords(e) };
  }
  const nodes = new Map<string, QuestNode>();
  const edges: QuestEdge[] = [];
  const problems: QuestProblem[] = [];
  const node = (id: string, type: QuestNode["type"], label: string) => {
    if (!nodes.has(id)) nodes.set(id, { id, type, label });
    return id;
  };
  const blockNode = (b: number) => node(`block:${b}`, "block", `text block ${b}`);
  const parsed = new Map<number, ScriptLine[][]>();
  const linesOf = (b: number) => {
    let p = parsed.get(b);
    if (!p) parsed.set(b, (p = parseBlock(gd.textBlocks.get(b))));
    return p;
  };

  // 1. entries and how each block is reached (a BFS over links)
  const modes = new Map<number, Set<Mode>>();
  const queue: [number, Mode][] = [];
  const reach = (b: number, m: Mode) => {
    if (b <= 0) return;
    const s = modes.get(b) ?? new Set<Mode>();
    if (!modes.has(b)) modes.set(b, s);
    if (!s.has(m)) {
      s.add(m);
      queue.push([b, m]);
    }
  };
  for (const e of scriptEntries(gd)) {
    const from = node(`entry:${e.kind}:${e.id}:${e.field}`, "entry", e.label);
    edges.push({ from, to: blockNode(e.block), kind: "runs", mode: e.mode });
    reach(e.block, e.mode);
  }
  while (queue.length > 0) {
    const [b, m] = queue.shift()!;
    if (m === "display" || !gd.textBlocks.has(b)) continue;
    for (const part of linesOf(b)) for (const line of part) line.tokens.forEach((t, ti) => {
      if (!tokenRuns(line, ti, new Set([m]))) return;
      for (const [op, k, to] of LINKS) if (t.op === op) reach((op === "testskill" ? skillReadOf(t) : readOf(t))(k), to);
    });
  }

  // 2. every block with script lines, reached or not, plus every reached block: links and state edges
  const blocks = new Set<number>(modes.keys());
  for (const [id] of gd.textBlocks) if (!modes.has(id) && isScriptLike(linesOf(id))) blocks.add(id);
  const gives = new Map<string, number>();
  for (const b of [...blocks].sort((x, y) => x - y)) {
    const m = modes.get(b) ?? new Set<Mode>();
    if (!gd.textBlocks.has(b)) continue;
    const from = blockNode(b);
    for (const part of linesOf(b)) for (const line of part) line.tokens.forEach((t, ti) => {
      if (t.op === null || !tokenRuns(line, ti, m)) return;
      const at = { part: line.part, line: line.line, op: t.op };
      for (const [op, k, to] of LINKS) {
        if (t.op !== op) continue;
        const target = (op === "testskill" ? skillReadOf(t) : readOf(t))(k);
        if (target <= 0) continue;
        edges.push({ from, to: blockNode(target), kind: "links", mode: to, ...at });
        const where = { kind: "textblocks" as const, id: String(b), part: line.part, line: line.line, token: t.text };
        if (!gd.textBlocks.has(target)) {
          problems.push({ severity: "warning", code: "dead-link", ...where, message: `\`${op}\` names text block ${target}, which doesn't exist`, fix: `make text block ${target}, or change the number to a block that exists` });
        } else if (to !== "display" && !blockIsLive({ gameData: gd }, target)) {
          problems.push({ severity: "warning", code: "dead-link", ...where, message: `\`${op}\` runs text block ${target}, which the engine won't run (it casts a spell the engine can't cast)`, fix: `change text block ${target} so every spell it casts is one the engine runs` });
        }
      }
      for (const row of QUEST_EFFECTS) {
        if (row.op !== t.op) continue;
        const read = readOf(t);
        const effect = typeof row.effect === "function" ? row.effect(read) : row.effect;
        const id = row.id(read);
        if (effect === null || id === null) continue;
        const key = node(`${row.state}:${id}`, row.state, `${row.state} ${id}`);
        edges.push({ from, to: key, kind: effect, ...(row.place ? { place: row.place } : {}), ...at });
        if (effect === "gives") gives.set(key, (gives.get(key) ?? 0) + 1);
      }
      if (t.op === "flag") {
        problems.push({ severity: "warning", code: "flag", kind: "textblocks", id: String(b), part: line.part, line: line.line, token: t.text, message: "`flag` does nothing in vanilla: its verb is never matched", fix: "remove the token, or use giveability / checkability to remember a step" });
      }
    });
  }

  // 3. needs nothing gives (abilities: any race, class, item or spell that has it counts; items: any record but a text block)
  const abilityHolders = new Set<number>();
  for (const list of [gd.races, gd.classes, gd.items, gd.spells] as unknown as Map<number, { abilities: { id: number }[] }>[]) {
    for (const r of list.values()) for (const a of r.abilities) abilityHolders.add(a.id);
  }
  for (const e of edges) {
    if (e.kind !== "needs" && e.kind !== "takes") continue;
    const [state, id] = e.to.split(":") as [string, string];
    if (gives.has(e.to)) continue;
    let what: string | null = null;
    if (state === "ability" && !abilityHolders.has(Number(id))) what = "no line gives it and no race, class, item or spell has it";
    if (state === "item" && !gd.items.has(Number(id))) what = "no such item exists";
    else if (state === "item" && store.whereUsed("items", id).every((r) => r.kind === "textblocks")) what = "no line gives it and no room, monster, shop or other record holds it";
    if (what === null) continue;
    problems.push({
      severity: "warning", code: "unsourced", kind: "textblocks", id: e.from.slice("block:".length), part: e.part!, line: e.line!,
      message: `\`${e.op}\` needs ${state} ${id}, but ${what}`,
      fix: what === "no such item exists" ? `make item ${id}, or change the number to an item that exists` : state === "ability" ? `give ability ${id} somewhere (giveability, or a race, class, item or spell)` : `give item ${id} somewhere (giveitem, a shop, a monster drop or a room)`,
    });
  }

  // 4. unreached blocks and lines
  const topicAnswers = new Set<number>();
  for (const mon of gd.monsters.values()) {
    const key = mon.greetTxt > 0 ? gd.textBlocks.get(mon.greetTxt) : undefined;
    if (key) for (const l of key.text.split("\n")) if (l.includes(":")) topicAnswers.add(atol(l.slice(l.indexOf(":") + 1)));
  }
  for (const b of [...blocks].sort((x, y) => x - y)) {
    const tb = gd.textBlocks.get(b);
    if (!tb) continue;
    const m = modes.get(b);
    if (!m) {
      if (topicAnswers.has(b) || store.whereUsed("textblocks", String(b)).length > 0) continue;
      const first = linesOf(b).flat().find((l) => l.tokens.some((t) => t.op !== null))!;
      problems.push({ severity: "warning", code: "unreached", kind: "textblocks", id: String(b), part: first.part, line: first.line, message: `text block ${b} has script lines, but nothing runs it`, fix: "run it from a room's Command Text, an NPC's answer, an item's death hook or a spell, or link it from another block" });
      continue;
    }
    const runModes = [...m].filter((x): x is ScriptRunMode => x !== "display");
    if (runModes.length === 0) continue;
    const per = runModes.map((mode) => {
      const state = { maxThreshold: -Infinity };
      return blockParts(tb as TextBlock).map((text) => linesRun(text, mode, state));
    });
    for (const part of linesOf(b)) for (const line of part) {
      if (!line.tokens.some((t, ti) => t.op !== null && (ti > 0 || line.tokens.length === 1 || runModes.includes("whole")))) continue;
      const reasons = per.map((p) => p[line.part]?.get(line.line));
      if (reasons.some((r) => r === null)) continue;
      const why = reasons.find((r) => typeof r === "string") ?? "no `:` on it, so the scan never stops on it";
      problems.push({ severity: "warning", code: "unreached", kind: "textblocks", id: String(b), part: line.part, line: line.line, message: `this line never runs: ${why}`, fix: "move it or fix the line above it" });
    }
  }

  return { nodes: [...nodes.values()], edges, quests: questsOf([...nodes.values()], edges), problems };
}

/**
 * The maps each block can run on: its room entries' maps, and "*" (any map) when a monster, an item or a spell runs it, or
 * nothing does.
 */
function mapsOfBlocks(edges: QuestEdge[]): (block: string) => string[] {
  const out = new Map<string, string[]>();
  for (const e of edges) if (e.kind === "runs" || e.kind === "links") out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const maps = new Map<string, Set<string>>();
  for (const from of out.keys()) {
    if (!from.startsWith("entry:")) continue;
    const map = /^entry:rooms:(\d+)\//.exec(from)?.[1] ?? "*";
    const queue = [...out.get(from)!];
    while (queue.length > 0) {
      const b = queue.pop()!;
      const s = maps.get(b) ?? new Set<string>();
      if (s.has(map)) continue;
      maps.set(b, s.add(map));
      queue.push(...(out.get(b) ?? []));
    }
  }
  return (block) => [...(maps.get(block) ?? ["*"])];
}

/**
 * Connected components (over every edge) that hold an entry and a state edge. An exit node names a room number on the
 * player's map, not the map (remoteaction), so it joins scripts of one map only, and is in each map's quest
 * (editor-quests-exit-joins-maps). A script of any map joins the one map that opens the exit; with several, none of them.
 */
export function questsOf(nodes: QuestNode[], allEdges: QuestEdge[]): Quest[] {
  const mapsOf = mapsOfBlocks(allEdges);
  const exitMaps = new Map<string, Set<string>>(); // exit node id -> the maps it is opened on
  const isExit = new Set(nodes.filter((n) => n.type === "exit").map((n) => n.id));
  for (const e of allEdges) if (isExit.has(e.to)) for (const m of mapsOf(e.from)) exitMaps.set(e.to, (exitMaps.get(e.to) ?? new Set()).add(m));
  const at = (exit: string, map: string) => {
    const known = [...exitMaps.get(exit)!].filter((m) => m !== "*");
    return `${exit}@${map === "*" && known.length === 1 ? known[0] : map}`;
  };
  const edges = allEdges.flatMap((e) => (isExit.has(e.to) ? mapsOf(e.from).map((m) => ({ from: e.from, to: at(e.to, m) })) : [e]));
  const ids = [...new Set(nodes.flatMap((n) => (isExit.has(n.id) ? [...(exitMaps.get(n.id) ?? [])].map((m) => at(n.id, m)) : [n.id])))];
  const parent = new Map<string, string>(ids.map((id) => [id, id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (const e of edges) parent.set(find(e.from), find(e.to));
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const r = find(id);
    const own = id.startsWith("exit:") ? id.slice(0, id.lastIndexOf("@")) : id;
    const g = groups.get(r) ?? [];
    if (!g.includes(own)) groups.set(r, [...g, own]);
  }
  const type = new Map(nodes.map((n) => [n.id, n.type]));
  const out: Quest[] = [];
  for (const ids of groups.values()) {
    const entries = ids.filter((i) => type.get(i) === "entry");
    const states = ids.filter((i) => type.get(i) !== "entry" && type.get(i) !== "block");
    if (entries.length === 0 || states.length === 0) continue;
    const blocks = ids.filter((i) => type.get(i) === "block");
    out.push({ nodes: [...entries, ...blocks, ...states], entries, blocks, states });
  }
  return out.sort((a, b) => a.entries[0]!.localeCompare(b.entries[0]!));
}

/** The component a node is in (`from` = a node id such as `block:12`, `item:5`, `entry:rooms:1/5:specialCommand`). */
export function questOf(graph: QuestGraph, from: string): Quest | null {
  return graph.quests.find((q) => q.nodes.includes(from)) ?? null;
}

/** The graph of the published world, or of the world with draft `draftId` applied (rolled back after). */
export function questGraph(store: ContentStore, draftId?: number): QuestGraph {
  return draftId === undefined ? buildQuestGraph(store) : withDraftApplied(store, draftId, () => buildQuestGraph(store));
}

export interface BlockLines {
  id: number;
  linkTo: number;
  /** parts[p] = the lines of record part p (ScriptLine.part = p, line 1-based). */
  parts: ScriptLine[][];
  /** What runs or links to this block, and how (the graph's runs / links edges into `block:<id>`). */
  reachedBy: { from: string; kind: QuestEdge["kind"]; mode?: QuestEdge["mode"] }[];
  problems: QuestProblem[];
  /** The world would not load: no reachedBy or problems (the lines are still parsed). */
  loadError?: string;
}

/** Blocks' lines, parsed only (no graph): editor-quests S2's step cards (addon-api 2.1.0). A missing block is left out. */
export function scriptLines(store: ContentStore, ids: readonly number[]): Record<string, ScriptLine[][]> {
  const out: Record<string, ScriptLine[][]> = {};
  for (const id of ids) {
    const rec = store.get("textblocks", String(id)) as { text?: string; partTexts?: string[] } | undefined;
    if (rec) out[id] = parseBlock({ text: rec.text ?? "", ...(rec.partTexts ? { partTexts: rec.partTexts } : {}) });
  }
  return out;
}

/** One block's lines, how it is reached and its problems; null = no such textblock (editor-quests S1b). */
export function blockLines(store: ContentStore, id: number): BlockLines | null {
  const rec = store.get("textblocks", String(id)) as { text?: string; partTexts?: string[]; linkTo?: number } | undefined;
  if (!rec) return null;
  const parts = parseBlock({ text: rec.text ?? "", ...(rec.partTexts ? { partTexts: rec.partTexts } : {}) });
  const g = buildQuestGraph(store);
  const node = `block:${id}`;
  return {
    id,
    linkTo: Number(rec.linkTo ?? 0),
    parts,
    reachedBy: g.edges.filter((e) => e.to === node && (e.kind === "runs" || e.kind === "links"))
      .map((e) => ({ from: e.from, kind: e.kind, ...(e.mode ? { mode: e.mode } : {}) })),
    problems: g.problems.filter((p) => p.id === String(id)),
    ...(g.loadError ? { loadError: g.loadError } : {}),
  };
}
