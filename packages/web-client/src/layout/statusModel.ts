import type { RunReason } from "@lazarus/automation/automation/reasons";
import type { TravelDanger, TravelStatus } from "@lazarus/automation/nav/travel";
import type { RunnerStatus } from "@lazarus/automation/automation/runner";
import type { AutoCombatStatus } from "@lazarus/automation/automation/autocombat";

/**
 * P28g (owner-reviewed mock 38U3x8WV2VW1C7aom27W2K, s691): ONE status line under the command line on the desktop, in place
 * of the terminal strips, the Target panel's foot and the top bar's run chips. It reads left to right, most important first;
 * whole items drop from the end into "+N more" (`fitItems`). It is status only while things go fine, with two exceptions:
 * a stopped run and a recording carry their buttons and tint the line (yellow, red), and a running trip, loop or path keeps a
 * quiet Stop, Step Back (owner s699) and Autopilot at its right end (owner pick A, s691: one click to stop is a safety control).
 */
export type LineTone = "idle" | "run" | "stopped" | "rec" | "note";
export type Dot = "ok" | "rest" | "wait" | "rec";

export interface LineItem {
  key: string;
  /** The bold lead ("Looping", a stop reason), shown before `text`. */
  lead?: string;
  text?: string;
  dot?: Dot;
  /** A danger warning (`dangerItem`): drawn in the danger colour, with this icon and this full sentence as its title. */
  alert?: { title: string };
  /** Never drops into "+N More" wherever it sits (lazarus-phone-run-line-autocombat-hidden, s860): Auto-Combat's on or off. */
  keep?: boolean;
  /** A warning the player acts on (resting, steps left, low healing, why it's waiting): goes into "+N More" after the plain
   *  items (lazarus-phone-run-line-warnings-hidden, s866; `fitLine`). */
  warn?: boolean;
  /** A trip's steps left: a warning that gives way to the others and to Auto-Combat's state. */
  steps?: boolean;
  /** Why a feature isn't acting: one at most, right after the pinned items; it shrinks with an ellipsis (`fitLine`). */
  reason?: boolean;
  /** The reason's full words, when `text` is its short form: its title, and what the opened line says in its place. */
  full?: string;
  /** An older reason, or the full words of a short one: only ever in "+N More". */
  more?: boolean;
}

/** The full sentence for a danger room ahead (the item's title, and the "+N More" list's words). */
export function dangerSentence(d: TravelDanger): string {
  return d.lethal ? `Passing ${d.room}, ${d.why}.` : `No way around ${d.room}, ${d.why}.`;
}

/**
 * The status line's item for a danger room ahead: placed second, after the trip's name, so it never drops into "+N More".
 * Owner s777 (via main), look A: a red lead word ("Deadly", "Knock-Out" when a monster there can only knock you out, "Died Here", "Danger") and the room; the full sentence is its title.
 */
export function dangerItem(d: TravelDanger): LineItem {
  const lead = d.lethal ? (/knock (you|one of you) out/.test(d.why) ? "Knock-Out" : "Deadly") : /where you died/.test(d.why) ? "Died Here" : "Danger";
  return { key: "travel-danger", lead, text: d.room, alert: { title: dangerSentence(d) } };
}

/** A button on the line; the screen wires each to its control (StatusLine). */
export type LineAction =
  | "travel-stop" | "travel-autopilot" | "travel-resume" | "travel-step-back" | "travel-close"
  | "path-stop" | "path-resume" | "path-close"
  | "rec-save" | "rec-cancel"
  | "combat-close";

export interface StatusLineModel {
  tone: LineTone;
  items: LineItem[];
  actions: LineAction[];
}

export interface StatusLineInput {
  travel: TravelStatus | null;
  /** Step Back can go somewhere (useTravel `canStepBack`). */
  canStepBack: boolean;
  /** The trip on the line is a Step Back (useTravel `steppedBack`). */
  steppedBack?: boolean;
  /** The server lets this run go on autopilot (the running line's Autopilot). */
  autopilot: boolean;
  path: RunnerStatus | null;
  recording: { steps: number } | null;
  autoCombat: AutoCombatStatus | null;
  /** The screen shows Auto-Combat as its own on/off button (the Lazarus book, owner s803 item 2): the line leaves out the plain
   *  "Auto-Combat on/off" words and keeps only what is happening (the fight's note, why it went off). */
  combatButton?: boolean;
}

/** A stopped run can be resumed; a finished one ("Done: ...") can't (`SYS-platform-beta/nav-resume`). */
export const resumable = (note: string) => !note.startsWith("Done:");

type RunNote = { running: boolean; note: string } | null | undefined;
/**
 * SYS-platform-beta/path-line-leads-with-old-done: Travel and a recorded path each keep their own last word, and neither start
 * cleared the other's. So a trip's "Done:" stayed while a path ran after it (and a path's while a trip ran), stood first on the
 * line, and on a phone, which pins the first item, was all the line said. A finished note beside the other kind going is the
 * last run's news: the line leaves it out (`statusLine`) and the screen closes it (`useCloseStaleDone`), so it never comes back
 * when the new run ends. A stopped run that can be resumed is not stale: it stays, with its Resume Run.
 */
export function staleDone(travel: RunNote, path: RunNote): "travel" | "path" | null {
  const finished = (r: RunNote) => !!r && !r.running && !resumable(r.note);
  if (finished(travel) && path?.running) return "travel";
  if (finished(path) && travel?.running) return "path";
  return null;
}

/** The dot beside a running lead: blue while resting, yellow while waiting, green otherwise. */
export function noteDot(note: string): Dot {
  if (/^rest/i.test(note)) return "rest";
  if (/wait/i.test(note)) return "wait";
  return "ok";
}

/**
 * A run's note is a warning the player acts on (lazarus-phone-run-line-warnings-hidden): it rests or waits (`noteDot`), heals,
 * runs, backs off or leaves, or can't do something. Plain progress ("walking", "heading to the bank", "fighting") is not.
 */
export const warnNote = (note: string): boolean => noteDot(note) !== "ok" || /\brest|heal|using |running|leaving|backing off|can't/i.test(note);

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * Why features aren't acting (automation-silent-feature-sweep), from everything running: the newest stands right after the pinned
 * items, the others, and its full words when the line has the short ones, go into "+N More" (`LineItem.more`). Said once even when two sources report it.
 */
function addReasons(items: LineItem[], lists: readonly (readonly RunReason[] | undefined)[]): void {
  const [newest, ...older] = [...new Map(lists.flatMap((l) => l ?? []).sort((a, b) => b.at - a.at).map((r) => [r.text, r])).values()];
  if (!newest) return;
  const first = items.findIndex((it) => !it.keep);
  const at = first < 0 ? items.length : first + (items[first + 1]?.alert ? 2 : 1);
  items.splice(at, 0, { key: "reason", text: newest.short ?? newest.text, reason: true, ...(newest.short ? { full: newest.text } : {}) });
  items.push(...[...(newest.short ? [newest] : []), ...older].map(({ text }) => ({ key: `reason:${text}`, text, more: true as const })));
}

/** What the line says, from what is running, stopped or recording. Pure: the screen renders it (StatusLine.tsx). */
export function statusLine(i: StatusLineInput): StatusLineModel {
  const items: LineItem[] = [];
  const actions: LineAction[] = [];
  let tone: LineTone = "idle";
  const raise = (t: LineTone) => {
    const rank: Record<LineTone, number> = { idle: 0, note: 1, run: 2, stopped: 3, rec: 4 };
    if (rank[t] > rank[tone]) tone = t;
  };

  // A recording first: red, with its two buttons.
  if (i.recording) {
    raise("rec");
    items.push({ key: "rec", dot: "rec", lead: "Recording", text: plural(i.recording.steps, "step") });
    actions.push("rec-save", "rec-cancel");
  }

  const stale = staleDone(i.travel, i.path);
  const p = stale === "path" ? null : i.path;
  // A run going owns the buttons, whatever else is stopped beside it: its Stop is always one click away.
  const going = !!i.travel?.running || !!p?.running;
  // path-status-step-back: a Step Back that has walked its one room leaves the path it stopped, with Resume Run, as a trip's
  // does (useTravel `shownStatus`): its own "Done" is left out.
  const backToPath = i.steppedBack && i.travel && !i.travel.running && !resumable(i.travel.note) && p && !p.running && resumable(p.note);
  const t = backToPath || stale === "travel" ? null : i.travel;
  // What is going leads the line (a phone pins the first item): a stopped run beside it follows the running one.
  const rested: LineItem[] = [];
  if (t && !t.running) {
    // A stopped trip or loop: the reason, then Resume Run (not after "Done:"), Step Back, and Close.
    const stopped = resumable(t.note);
    raise(stopped ? "stopped" : "note");
    rested.push({ key: "travel", dot: stopped ? "wait" : undefined, lead: t.note });
    if (!actions.length && !going) {
      if (stopped) actions.push("travel-resume");
      if (i.canStepBack) actions.push("travel-step-back");
      actions.push("travel-close");
    }
  }
  if (p && !p.running) {
    const stopped = resumable(p.note);
    raise(stopped ? "stopped" : "note");
    rested.push({ key: "path", dot: stopped ? "wait" : undefined, lead: p.note });
    if (!actions.length && !going) {
      if (stopped) actions.push("path-resume");
      if (i.canStepBack) actions.push("travel-step-back");
      actions.push("path-close");
    }
  }

  if (!going) items.push(...rested);

  if (t?.running) {
    raise("run");
    const loop = t.kind === "loop" && !t.trip;
    items.push({ key: "travel", dot: noteDot(t.note), lead: loop ? "Looping" : t.target, text: loop ? t.target : undefined });
    if (t.danger) items.push(dangerItem(t.danger));
    // A trip off the loop with no route ahead shows neither (party-trip-lost-on-retreat: "lap 1" read as the trip dropped).
    const where = t.stepsLeft > 0 || t.kind !== "loop" ? `${plural(t.stepsLeft, "step")} left` : t.trip ? null : `lap ${t.lap}`;
    if (where) items.push({ key: "travel-where", text: where, ...(t.stepsLeft > 0 ? { warn: true, steps: true } : {}) });
    if (t.note) items.push({ key: "travel-note", text: t.note, warn: warnNote(t.note) || undefined });
    if (t.notice) items.push({ key: "travel-notice", text: t.notice, warn: true });
    if (!actions.length) {
      actions.push("travel-stop");
      // client-running-line-step-back (owner s699): Step Back mid-run, as the manual says (mapAndTravel); it waits for a move on its way.
      if (i.canStepBack) actions.push("travel-step-back");
      if (i.autopilot) actions.push("travel-autopilot");
    }
  }
  if (p?.running) {
    raise("run");
    items.push({ key: "path", dot: noteDot(p.note), lead: p.path, text: `step ${p.step + 1} of ${p.steps}` });
    items.push({ key: "path-lap", text: `lap ${p.lap}` });
    if (p.note) items.push({ key: "path-note", text: p.note, warn: warnNote(p.note) || undefined });
    if (!actions.length) {
      actions.push("path-stop");
      if (i.canStepBack) actions.push("travel-step-back");
    }
  }

  if (going) items.push(...rested);

  const a = i.autoCombat;
  if (a?.on) {
    if (!i.combatButton) items.push({ key: "combat", text: "Auto-Combat on", keep: true });
    if (a.note && a.note !== "watching") items.push({ key: "combat-note", text: a.note, warn: warnNote(a.note) || undefined });
  } else if (a) {
    // Why it went off: a quiet note the player closes.
    raise("note");
    items.push({ key: "combat", lead: a.note });
    if (!actions.length) actions.push("combat-close");
  } else if (!i.combatButton) {
    items.push({ key: "combat", text: "Auto-Combat off", keep: true });
  }
  addReasons(items, [t?.running ? t.reasons : undefined, p?.running ? p.reasons : undefined, a?.on ? a.reasons : undefined]);
  if (tone === "idle") items.push({ key: "no-run", text: "No run" });
  return { tone, items, actions };
}

/** Nothing running, stopped, recording or to close: the phone leaves the line out (P28g phone B, owner s694). */
export const quietLine = (m: StatusLineModel): boolean => m.tone === "idle" && m.actions.length === 0;

/** The width a reason shrinks to (with its "…") before Auto-Combat's state or the place gives way to it: beside it on the
 *  300 px line of a phone held sideways the place keeps two lines ("Looping / Mossbank Loop"), not three. */
export const REASON_STUB = 104;

/**
 * Which items stay on the row (owner mock rules; lazarus-phone-run-line-warnings-hidden s866, main's pick B): all of them when they
 * fit; else "+N More" takes its room and the row fills by what matters most: the pinned items (`pinnedItems`), the warnings
 * (`LineItem.warn`), Auto-Combat's state (`LineItem.keep`), a trip's steps left (`LineItem.steps`), then the plain items (walking,
 * a lap) in order, and those only while no warning waits behind "+N More". So the state leaves the line only when a reason or a
 * warning needs its room, or the pinned items would shrink beside it (status-line-sweep-height-caps). The pinned items never go:
 * they shrink instead, but a reason beside a danger warning goes when even its stub doesn't fit (the danger comes first).
 * `LineItem.more` items are only ever in "+N More". `widths` are the items' widths, with the divider before each but the first;
 * `moreW` the "+N More" label's width; `room` the row's free width. Returns which items show.
 */
export function fitLine(items: readonly LineItem[], widths: readonly number[], room: number, moreW: number): boolean[] {
  const w = (i: number) => widths[i] ?? 0;
  if (!items.some((it) => it.more) && items.reduce((t, _, i) => t + w(i), 0) <= room) return items.map(() => true);
  const pinned = pinnedItems(items);
  const shown = items.map((_, i) => pinned.includes(i));
  let used = moreW + pinned.reduce((t, i) => t + w(i), 0);
  const reason = items.findIndex((it) => it.reason);
  if (reason >= 0 && items.some((it) => it.alert) && used - w(reason) + Math.min(w(reason), REASON_STUB) > room) {
    shown[reason] = false;
    used -= w(reason);
  }
  const rank = (it: LineItem) => (it.keep ? 1 : it.steps ? 2 : it.warn ? 0 : 3);
  let waiting = false;
  for (const i of items.map((_, n) => n).filter((n) => !pinned.includes(n) && !items[n]!.more).sort((a, b) => rank(items[a]!) - rank(items[b]!) || a - b)) {
    const plain = rank(items[i]!) === 3;
    if (plain && waiting) break;
    if (used + w(i) <= room) {
      shown[i] = true;
      used += w(i);
    } else if (!items[i]!.keep) waiting = true;
  }
  return shown;
}

/**
 * The items that never drop into "+N More", by index: the first (Auto-Combat's state aside), a danger warning right after it
 * (`dangerItem`), and the reason, which shrink instead.
 */
export function pinnedItems(items: readonly LineItem[]): number[] {
  const free = items.flatMap((it, i) => (it.keep || it.more ? [] : [i]));
  return free.filter((i, n) => n === 0 || (n === 1 && items[i]!.alert) || items[i]!.reason);
}

/**
 * Which buttons stay on the line (owner s699, option A): when they don't fit `room`, the lowest-priority one moves into the
 * line's "+N More" (opened, it shows them), one at a time until the rest fit. A Stop or a Close never moves (a one-click stop
 * is a safety control, owner pick A s691). Ranks: Save Path, Resume Run, Cancel Recording, Autopilot, then Step Back last.
 * `widths` match `actions`; `gap` is the space between two buttons. `kept` keeps the line's order; `moved` is by priority.
 */
const ACTION_RANK: Record<LineAction, number> = {
  "travel-stop": -1, "path-stop": -1, "travel-close": -1, "path-close": -1, "combat-close": -1,
  "rec-save": 0, "travel-resume": 1, "path-resume": 1, "rec-cancel": 2, "travel-autopilot": 3, "travel-step-back": 4,
};
export function fitActions(actions: readonly LineAction[], widths: readonly number[], room: number, gap: number): { kept: LineAction[]; moved: LineAction[] } {
  const keep = actions.map(() => true);
  const used = () => {
    const ws = widths.filter((_, i) => keep[i]);
    return ws.reduce((s, x) => s + x, 0) + gap * Math.max(0, ws.length - 1);
  };
  const moved: LineAction[] = [];
  while (used() > room) {
    let pick = -1;
    actions.forEach((a, i) => { if (keep[i] && ACTION_RANK[a] >= 0 && (pick < 0 || ACTION_RANK[a] >= ACTION_RANK[actions[pick]!])) pick = i; });
    if (pick < 0) break;
    keep[pick] = false;
    moved.unshift(actions[pick]!);
  }
  return { kept: actions.filter((_, i) => keep[i]), moved };
}
