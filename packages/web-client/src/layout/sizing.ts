/**
 * The side stacks' sizing plan (owner s320/s321, client-layout-panel-minmax). Pure: the zone hook (`SizedZone.tsx`) feeds it
 * what the DOM measured and applies what it returns.
 *
 * A panel's wanted height is its content clamped to [min, max] (a `content` panel takes its content exactly). It grows at
 * once and shrinks only on a room change (`roomChanged`); a plan with no `current` starts from scratch (resize, layout
 * change). A stack too short for everything shrinks panels to their minimum in `order` before anything else gives way.
 */

export interface PlanItem {
  id: string;
  kind: "fit" | "content";
  /** Frame heights (px), fit only; `max` undefined = no cap. */
  min: number;
  max?: number;
  /** The least it can be squeezed to when the budget is short (px), below `min` (the height it asks for). Default `min`. */
  floor?: number;
  /** The frame height its content wants (px). */
  content: number;
  /** The height it has now, if the plan continues from it. */
  current?: number;
}

export interface PlanInput {
  /** Height the planned panels may share (px): the stack minus gaps and every unplanned panel. */
  budget: number;
  items: readonly PlanItem[];
  /** The player changed room since the last plan: panels may shrink. */
  roomChanged: boolean;
  /** Ids shrunk first, in order, when the budget is short. */
  order: readonly string[];
}

/** `content` clamped to [min, max]. */
export function clampHeight(content: number, min: number, max?: number): number {
  const hi = max === undefined ? Infinity : max;
  return Math.min(hi, Math.max(min, content));
}

/** The planned frame height of each item. */
export function planHeights({ budget, items, roomChanged, order }: PlanInput): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of items) {
    const want = it.kind === "content" ? it.content : clampHeight(it.content, it.min, it.max);
    if (it.current === undefined || roomChanged) {
      out[it.id] = want;
    } else {
      const keep = it.kind === "content" ? it.current : clampHeight(it.current, it.min, it.max);
      out[it.id] = Math.max(keep, want);
    }
  }
  let over = items.reduce((n, it) => n + out[it.id], 0) - budget;
  for (const id of order) {
    if (over <= 0) break;
    const it = items.find((i) => i.id === id);
    if (!it || it.kind !== "fit") continue;
    const cut = Math.min(over, out[id] - (it.floor ?? it.min));
    if (cut > 0) {
      out[id] -= cut;
      over -= cut;
    }
  }
  return out;
}

/**
 * How far the stack is over its budget with every panel at its smallest (a `fit` panel at its min, a `content` panel at its
 * content); above 0 it cannot show them all. Decides whether Session folds into the shared panel as a tab
 * (owner s528): decided here, in the sizing pass, never by a viewport breakpoint.
 */
export function shortfall(budget: number, items: readonly PlanItem[]): number {
  return items.reduce((n, it) => n + (it.kind === "content" ? it.content : it.min), 0) - budget;
}
