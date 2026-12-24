// SYS-platform-beta/travel-first-open-door-check-wait: Travel's first draw asks of every loop near the character's level whether
// a door shuts it for good (`loopShut`), up to 0.5 s on a slow computer. The answers are kept for the character, so they are
// asked one by one in idle moments before the window opens.
import { useEffect } from "react";
import { huntWindow, windowOverFor } from "@lazarus/automation/nav/classWindow";
import { loopShut } from "@lazarus/automation/nav/families";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { bandOf, fitsLevel, inHuntWindow, loopLevel, suggestedLoops } from "@lazarus/automation/nav/overlay";
import type { Traveller } from "@lazarus/automation/nav/route";
import { lapOutgrown } from "@lazarus/automation/nav/route";
import { lapShutWho } from "@lazarus/automation/nav/routeLevers";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { FeedPage } from "../components/ServerRates.js";
import { travelDistance } from "./travelView.js";

/** What the first draw asks of a loop besides its doors: the steps there from here, and its worth to this character. */
export interface LoopAsks {
  distanceTo(rooms: readonly string[]): number | null;
  worth(loop: LoopEntry): number | undefined;
}

export class LoopWarmer {
  private who: object | null = null;
  private loops: readonly LoopEntry[] | null = null;
  private left: LoopEntry[] = [];
  private asked = new Set<LoopEntry>();
  private settled = false;

  /** Asks one loop the first draw will ask; true while one is left. Starts over only on a new loop list or when the kept answers no longer hold. */
  step(graph: RoomGraph, loops: readonly LoopEntry[], who: Traveller, asks: LoopAsks, classLower?: Readonly<Record<string, number>>): boolean {
    const kept = lapShutWho(graph, who);
    const level = who.level ?? 0;
    const lower = classLower?.[String(who.classId)] ?? 0;
    const { over, below } = huntWindow(who.fightOver ?? windowOverFor(undefined, who.classId), lower, level);
    if (kept !== this.who || loops !== this.loops) {
      this.who = kept;
      this.loops = loops;
      this.asked.clear();
      this.settled = level <= 0;
      // Suggested's window, and the area lists' "Fits my level"; an outgrown lap is never asked (`travelDistance`).
      this.left = level <= 0 ? [] : loops.filter((l) => (inHuntWindow(l, level, over, below) || fitsLevel(bandOf(loopLevel(l)), level)) && !lapOutgrown(graph, l.steps, who.level)).reverse();
    }
    const loop = this.left.pop();
    if (loop) {
      this.asked.add(loop);
      if (!loopShut(graph, loop, who)) asks.worth(loop);
    }
    if (!this.left.length && !this.settled) {
      // The window is answered, so Suggested itself now says whether the loops under it join: those it asks that were not asked yet.
      this.settled = true;
      const more: LoopEntry[] = [];
      const shut = (l: LoopEntry) => {
        if (this.asked.has(l)) return loopShut(graph, l, who);
        more.push(l);
        return "not asked yet";
      };
      const outgrown = (steps: LoopEntry["steps"]) => lapOutgrown(graph, steps, who.level);
      suggestedLoops(loops, level, (l) => travelDistance({ distanceTo: asks.distanceTo, outgrown, shut }, l), undefined, over, below, lower > 0, asks.worth);
      this.left = more.reverse();
    }
    return this.left.length > 0;
  }
}

/** Runs its function at the next idle moment; returns the cancel. */
export type Idle = (fn: () => void) => () => void;

// cap: engineering Safari has no idle callback: one short step ten times a second leaves the thread to the game
const NO_IDLE_GAP_MS = 100;
const browserIdle: Idle = (fn) => {
  if (typeof requestIdleCallback === "function") { const id = requestIdleCallback(fn); return () => cancelIdleCallback(id); }
  const id = setTimeout(fn, NO_IDLE_GAP_MS);
  return () => clearTimeout(id);
};

/** Takes `step` once per idle moment while it says one is left, and only on a visible page. Returns the stop function. */
export function startWarming(step: () => boolean, page: FeedPage, idle: Idle = browserIdle): () => void {
  let cancel: (() => void) | null = null;
  const next = () => {
    if (cancel || page.visibilityState === "hidden") return;
    cancel = idle(() => {
      cancel = null;
      if (page.visibilityState !== "hidden" && step()) next();
    });
  };
  const onVisible = () => next();
  page.addEventListener("visibilitychange", onVisible);
  next();
  return () => {
    page.removeEventListener("visibilitychange", onVisible);
    cancel?.();
    cancel = null;
  };
}

/** Warms while `free`: nothing else needs the thread. A new `step` (another character, level or loop list) starts it again. */
export function useWarmLoops(step: () => boolean, free: boolean): void {
  useEffect(() => (free ? startWarming(step, document) : undefined), [step, free]);
}
