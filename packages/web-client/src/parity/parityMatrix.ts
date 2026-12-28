/**
 * SYS-platform-beta/client-parity-matrix (owner s802; style guide §2 1a/1b): the comparator behind the parity matrix.
 *
 * The browser layer (`e2e/parityMatrix.spec.ts`, project `parity`) opens each player screen of the fixture in each
 * interface (Original, Lazarus) at phone, tablet and computer sizes, in every state it has, walks every tab and menu, and
 * records the controls and the information it can reach there. This module is the no-browser half: it compares those
 * records and lists each difference that no owner-approved exception covers. Arranging is ours (tabs instead of panes,
 * stacked instead of side by side), so a control counts wherever it is reached in the cell; what differs is a control or a
 * piece of information one cell reaches and another does not.
 */

export const INTERFACES = ["original", "lazarus"] as const;
export type Iface = (typeof INTERFACES)[number];

// cap: owner s802 (the three device sizes of style guide §2 1b); widths are common devices (390 phone, 820 tablet, 1280 laptop)
export const SIZES = {
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  computer: { width: 1280, height: 800 },
} as const;
export type Size = keyof typeof SIZES;

/** One cell's record: what a player can reach on this screen, in this state, interface and size. */
export interface Cell {
  screen: string;
  state: string;
  iface: Iface;
  size: Size;
  /** The screen isn't drawn in this interface at all (e.g. a Lazarus-only screen). */
  absent?: boolean;
  /** A dialog screen drawn with no dialog role, so the whole page was read. */
  unscoped?: boolean;
  /** Normalized names of the controls reached (tab switchers left out: they only arrange). */
  controls: string[];
  /** Information keys (from the state) found somewhere on the screen. */
  facts: string[];
}

export type Axis = "interface" | "device";

/** A difference: `name` is reached in `has` but not in `lacks`. */
export interface Difference {
  axis: Axis;
  kind: "control" | "fact" | "screen";
  screen: string;
  state: string;
  name: string;
  has: string;
  lacks: string;
}

/** An owner-approved difference, with the decision it rests on. Matching fields left out match anything. */
export interface ParityException {
  axis?: Axis;
  kind?: Difference["kind"] | readonly Difference["kind"][];
  screen?: string | readonly string[] | RegExp;
  name?: string | readonly string[] | RegExp;
  /** Matches the cell that has it, e.g. "lazarus" or "computer" or "lazarus/computer". */
  has?: string | readonly string[] | RegExp;
  lacks?: string | readonly string[] | RegExp;
  /** The owner decision, cited (session + doc), never a guess. */
  decision: string;
}

/**
 * One thing under two labels (parity-matrix-rig-followups A5): each pair names the same control, so it is compared under one
 * name. Whether a shorter label is right is a wording question for the style guide, not a parity one; add a pair only when both
 * labels reach the same thing (same handler, same line sent), never to hide a missing control.
 */
export const CONTROL_ALIASES: ReadonlyArray<readonly [string | RegExp, string]> = [
  // the Deposit All key: the phone's short label (Original's Actions panel)
  ["depo all", "deposit all"],
  // the experience readout that opens Time to Level: Original's bar (#% · # to lvl, #% before a level is known), Lazarus's cue
  [/^#%( · # to lvl)?$/, "time to level"],
  [/^exp: # · level: #$/, "time to level"],
  // Help's way back to the character list: its own page on a phone, a pane on a computer (LobbyScreen)
  ["return to character selection", "back to characters"],
];

const COMPASS: Readonly<Record<string, string>> = { n: "north", ne: "northeast", e: "east", se: "southeast", s: "south", sw: "southwest", w: "west", nw: "northwest", u: "up", d: "down" };

/** A control's accessible name, made comparable: case, spacing, ellipses, counts and numbers dropped, aliases folded. */
export function normalizeControl(raw: string): string {
  const n = raw
    .replace(/[…]|\.\.\./g, "")
    .replace(/\b\d+\s*(h|m|s|min|d)\b/g, "#")
    .replace(/\(\d+\)|\b\d+([.,:/]\d+)*\b/g, "#")
    .replace(/#( #)+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    // a door named with its way short ("sealed hatch ne") is the same door as with the way in full; a bare "ne" stays a move key
    .replace(/^(\S.*) (n|ne|e|se|s|sw|w|nw|u|d)$/, (_, door: string, way: string) => `${door} ${COMPASS[way]}`);
  return CONTROL_ALIASES.find(([m]) => (typeof m === "string" ? m === n : m.test(n)))?.[1] ?? n;
}

/**
 * A row on one screen that opens another screen of the matrix (parity-matrix-rig-followups): Lazarus's Settings row opens the
 * one Settings window (v15-settings-one-window) where Original's drills into the menu, so what that window reaches counts as
 * reached from the play screen too. `from` the screens with the row, `opens` the screen:state whose cell is added (same
 * interface and size), `via` the control that must be in the cell.
 */
export const OPENS: ReadonlyArray<{ iface: Iface; from: RegExp; via: string; opens: { screen: string; state: string } }> = [
  { iface: "lazarus", from: /^play/, via: "settings", opens: { screen: "settings-window", state: "solo" } },
  // Original's menu Settings row drills into the settings menu, whose Automation row opens the Automation window (the fixture's
  // menu rows open nothing, so the play screen would never reach it)
  { iface: "original", from: /^play/, via: "settings", opens: { screen: "automation", state: "solo" } },
  // Help is a page of its own on a phone and a pane beside its buttons on a computer, as Account and Message Sysop are (owner pick s801, "B"): all lead back to the list
  { iface: "original", from: /^picker-(help|account)$/, via: "back to characters", opens: { screen: "picker", state: "solo" } },
  { iface: "lazarus", from: /^picker-(help|account)$/, via: "back to characters", opens: { screen: "picker", state: "solo" } },
  // Message Sysop names no way back of its own (its Close, or its button in the menu again)
  { iface: "original", from: /^picker-contact$/, via: "message sysop", opens: { screen: "picker", state: "solo" } },
  { iface: "lazarus", from: /^picker-contact$/, via: "message sysop", opens: { screen: "picker", state: "solo" } },
];

/**
 * A run's cells made ready to compare: names folded again (so an alias added after a run applies), a bar key's second name
 * (its label run into its hover text, "attacksends: a lantern wisp. press #") dropped where the key's own name is in the cell,
 * and what an OPENS row reaches added to its screen.
 */
export function prepareCells(cells: readonly Cell[]): Cell[] {
  const tidy = cells.map((c) => {
    const names = new Set(c.controls.map(normalizeControl));
    for (const n of [...names]) if (/press #$/.test(n) && [...names].some((o) => o !== n && n.startsWith(o))) names.delete(n);
    return { ...c, controls: [...names].sort() };
  });
  const at = new Map(tidy.map((c) => [`${c.screen}|${c.state}|${c.iface}|${c.size}`, c]));
  return tidy.map((c) => {
    const add = OPENS.filter((o) => o.iface === c.iface && o.from.test(c.screen) && c.controls.includes(o.via))
      .map((o) => at.get(`${o.opens.screen}|${o.opens.state}|${c.iface}|${c.size}`))
      .filter((x): x is Cell => !!x && !x.absent);
    if (!add.length) return c;
    // facts only from a cell drawn in the same state: a solo screen's class and level are not the empty play screen's to show
    const facts = add.filter((x) => x.state === c.state).flatMap((x) => x.facts);
    return { ...c, controls: [...new Set([...c.controls, ...add.flatMap((x) => x.controls)])].sort(), facts: [...new Set([...c.facts, ...facts])] };
  });
}

const cellId = (c: Pick<Cell, "iface" | "size">) => `${c.iface}/${c.size}`;

function diffPair(a: Cell, b: Cell, axis: Axis): Difference[] {
  const out: Difference[] = [];
  const base = { axis, screen: a.screen, state: a.state };
  if (a.absent !== b.absent) {
    const [has, lacks] = a.absent ? [b, a] : [a, b];
    out.push({ ...base, kind: "screen", name: a.screen, has: cellId(has), lacks: cellId(lacks) });
    return out;
  }
  if (a.absent) return out;
  for (const kind of ["control", "fact"] as const) {
    const key = kind === "control" ? "controls" : "facts";
    const A = new Set(a[key]);
    const B = new Set(b[key]);
    for (const n of A) if (!B.has(n)) out.push({ ...base, kind, name: n, has: cellId(a), lacks: cellId(b) });
    for (const n of B) if (!A.has(n)) out.push({ ...base, kind, name: n, has: cellId(b), lacks: cellId(a) });
  }
  return out;
}

/**
 * Every difference in a run: Original against Lazarus at each size (1a), and each size against the computer in each
 * interface (1b; the computer is the reference because it shows the most at once).
 */
export function compareCells(cells: Cell[]): Difference[] {
  const at = new Map(cells.map((c) => [`${c.screen}|${c.state}|${c.iface}|${c.size}`, c]));
  const get = (c: Cell, iface: Iface, size: Size) => at.get(`${c.screen}|${c.state}|${iface}|${size}`);
  const out: Difference[] = [];
  const seen = new Set<string>();
  for (const c of cells) {
    const k = `${c.screen}|${c.state}`;
    if (seen.has(k)) continue;
    seen.add(k);
    for (const size of Object.keys(SIZES) as Size[]) {
      const o = get(c, "original", size);
      const l = get(c, "lazarus", size);
      if (o && l) out.push(...diffPair(o, l, "interface"));
    }
    for (const iface of INTERFACES) {
      const ref = get(c, iface, "computer");
      for (const size of ["tablet", "phone"] as Size[]) {
        const other = get(c, iface, size);
        if (ref && other) out.push(...diffPair(ref, other, "device"));
      }
    }
  }
  return out;
}

const hit = (want: string | readonly string[] | RegExp | undefined, got: string): boolean =>
  want === undefined ||
  (typeof want === "string" ? got === want || got.split("/").includes(want) : want instanceof RegExp ? want.test(got) : want.some((w) => hit(w, got)));

export function exceptionFor(d: Difference, list: readonly ParityException[]): ParityException | undefined {
  return list.find(
    (e) =>
      (e.axis === undefined || e.axis === d.axis) &&
      hit(e.kind, d.kind) &&
      hit(e.screen, d.screen) &&
      hit(e.name, d.name) &&
      hit(e.has, d.has) &&
      hit(e.lacks, d.lacks),
  );
}

/** The differences left once the exceptions are applied: the matrix's failures. */
export function failures(diffs: readonly Difference[], list: readonly ParityException[]): Difference[] {
  return diffs.filter((d) => !exceptionFor(d, list));
}

/** Exceptions that no longer excuse anything in a whole run: the difference is gone, so the entry goes too (it could hide a new one). */
export function staleExceptions(diffs: readonly Difference[], list: readonly ParityException[]): ParityException[] {
  const used = new Set(diffs.map((d) => exceptionFor(d, list)));
  return list.filter((e) => !used.has(e));
}

/** A failure group: one control or fact missing in one direction, with the sizes (or interfaces) and screens it shows at. */
export interface FailureGroup { axis: Axis; kind: Difference["kind"]; name: string; direction: string; at: string[]; where: string[] }

/**
 * Groups failures for reading. Interface axis: one line per (name, which interface has it), listing the sizes. Device axis:
 * one line per (name, interface, which size has it, which lacks it). Each lists the screen:state cells it shows in.
 */
export function groupFailures(diffs: readonly Difference[]): FailureGroup[] {
  const groups = new Map<string, FailureGroup>();
  for (const d of diffs) {
    const [hi, hs] = d.has.split("/");
    const [li, ls] = d.lacks.split("/");
    const direction = d.axis === "interface" ? `${hi} has, ${li} lacks` : `${hi}: ${hs} has, ${ls} lacks`;
    const at = d.axis === "interface" ? hs : "";
    const key = `${d.axis}|${d.kind}|${direction}|${d.name}`;
    const g = groups.get(key) ?? { axis: d.axis, kind: d.kind, name: d.name, direction, at: [], where: [] };
    if (at && !g.at.includes(at)) g.at.push(at);
    const w = `${d.screen}:${d.state}`;
    if (!g.where.includes(w)) g.where.push(w);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => `${a.direction}|${a.name}`.localeCompare(`${b.direction}|${b.name}`));
}

/** One group in a line: what is missing, where, on which screens. */
export function groupLine(g: FailureGroup): string {
  const shown = g.where.length > 6 ? `${g.where.slice(0, 6).join(", ")} +${g.where.length - 6}` : g.where.join(", ");
  return `\`${g.name}\`${g.at.length ? ` at ${g.at.join(", ")}` : ""} (${shown})`;
}

/** The report as markdown: summary counts, then the failures grouped by axis and screen. */
export function renderReport(cells: readonly Cell[], diffs: readonly Difference[], list: readonly ParityException[], meta: { head: string; date: string }): string {
  const fails = failures(diffs, list);
  const excused = diffs.length - fails.length;
  const lines: string[] = [];
  lines.push(`# Client parity matrix report (SYS-platform-beta/client-parity-matrix)`);
  lines.push("");
  lines.push(`Generated by \`npx playwright test --project=parity-compare\`, then \`npx tsx src/parity/report.ts\`, at ${meta.head} on ${meta.date}.`);
  lines.push(`Fixture build only: what the fixture page wires in stands in for the live client. Hand triage of a run: \`parity-matrix-triage-s813.md\`.`);
  lines.push("");
  lines.push(`Cells: ${cells.length}. Raw differences: ${diffs.length}. Covered by an owner decision: ${excused}. Failures: ${fails.length}.`);
  const groups = groupFailures(fails);
  lines.push(`Failures grouped (one line per control or fact and direction): ${groups.length}.`);
  lines.push("");
  for (const axis of ["interface", "device"] as Axis[]) {
    const mine = groups.filter((g) => g.axis === axis);
    lines.push(axis === "interface" ? `## Original vs Lazarus at the same size (§2 1a): ${mine.length}` : `## Devices in the same interface, against the computer (§2 1b): ${mine.length}`);
    lines.push("");
    for (const kind of ["screen", "control", "fact"] as const) {
      const k = mine.filter((g) => g.kind === kind);
      if (!k.length) continue;
      lines.push(`### ${kind === "screen" ? "Whole screens" : kind === "control" ? "Controls" : "Information"} (${k.length})`);
      lines.push("");
      let dir = "";
      for (const g of k) {
        if (g.direction !== dir) lines.push(`${dir ? "\n" : ""}**${(dir = g.direction)}:**`, "");
        lines.push(`- ${groupLine(g)}`);
      }
      lines.push("");
    }
  }
  lines.push(`## Covered by an owner decision`);
  lines.push("");
  const used = new Map<string, number>();
  for (const d of diffs) {
    const e = exceptionFor(d, list);
    if (e) used.set(e.decision, (used.get(e.decision) ?? 0) + 1);
  }
  for (const [decision, n] of used) lines.push(`- ${n}: ${decision}`);
  if (!used.size) lines.push("- none");
  lines.push("");
  const whole = cells.filter((c) => c.unscoped);
  if (whole.length) lines.push("## Dialog screens read whole (no dialog role found)", "", ...whole.map((c) => `- ${c.screen} ${cellId(c)}`), "");
  return lines.join("\n");
}
