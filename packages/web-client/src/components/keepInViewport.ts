import { useLayoutEffect, type RefObject } from "react";

/**
 * SYS-platform-beta/notices-popover-left-clip (owner s643): a top-bar popover anchored to its button's right edge hangs
 * off the left of the frame when the button sits near the left. `inViewShift` is the horizontal nudge that brings a box
 * back inside the viewport, keeping `gutter` px clear of each edge; a box wider than the room left pins to the left gutter.
 */
export function inViewShift(left: number, width: number, viewportWidth: number, gutter = 8): number {
  const minLeft = gutter;
  const maxLeft = Math.max(minLeft, viewportWidth - gutter - width);
  if (left < minLeft) return minLeft - left;
  if (left > maxLeft) return maxLeft - left;
  return 0;
}

/** What `keepInView` needs of the page: tests pass their own. */
export interface ViewHost {
  width: () => number;
  isFixed: (el: HTMLElement) => boolean;
  onResize: (fn: () => void) => () => void;
  /** Calls `fn` when `el` changes size; undefined where the browser has no ResizeObserver. */
  onBoxChange?: (el: Element, fn: () => void) => () => void;
  /** Calls `fn` on the next frame; returns the cancel. Undefined: no following (tests that don't need it). */
  nextFrame?: (fn: () => void) => () => void;
}

// cap: standing reason (the head's own reflows after a place settle within a frame or two; ~0.5 s at 60 Hz is far past that)
const FOLLOW_FRAMES = 30;

const pageHost: ViewHost = {
  width: () => document.documentElement.clientWidth,
  isFixed: (el) => getComputedStyle(el).position === "fixed",
  onResize: (fn) => {
    window.addEventListener("resize", fn);
    return () => window.removeEventListener("resize", fn);
  },
  onBoxChange: (el, fn) => {
    if (typeof ResizeObserver === "undefined") return () => {};
    const watch = new ResizeObserver(fn);
    watch.observe(el);
    return () => watch.disconnect();
  },
  nextFrame: (fn) => {
    const id = requestAnimationFrame(fn);
    return () => cancelAnimationFrame(id);
  },
};

/**
 * Places `el` inside the frame now, again on a window resize, and again when its parent (the button it hangs from) changes
 * size: the Notices count leaves its button once read, which moves a popover hung from the button's edge after the first
 * measure (vellum-notices-popover-clip). After each place it follows the button for a few frames and places again if the
 * button moved without changing size: the book's head reflows once the count has gone (its brand gives way or comes back,
 * HeadName.tsx useBrandGivesWay), sliding the whole row. A fixed-position box (phone) is already placed by its CSS and is left
 * alone. Returns the cleanup.
 */
export function keepInView(el: HTMLElement, host: ViewHost = pageHost): () => void {
  const anchor = el.parentElement;
  let stopFollow: (() => void) | null = null;
  const follow = (from: number, left: number) => {
    stopFollow = host.nextFrame?.(() => {
      const now = anchor!.getBoundingClientRect().left;
      if (now !== from) place();
      else if (left > 1) follow(from, left - 1);
    }) ?? null;
  };
  const place = () => {
    stopFollow?.();
    el.style.transform = "";
    if (host.isFixed(el)) return;
    const r = el.getBoundingClientRect();
    const dx = inViewShift(r.left, r.width, host.width());
    if (dx) el.style.transform = `translateX(${Math.round(dx)}px)`;
    if (anchor) follow(anchor.getBoundingClientRect().left, FOLLOW_FRAMES);
  };
  place();
  const offResize = host.onResize(place);
  const offBox = anchor && host.onBoxChange ? host.onBoxChange(anchor, place) : null;
  return () => {
    stopFollow?.();
    offResize();
    offBox?.();
  };
}

/** Keeps `ref`'s element inside the frame (translateX) while `open`: see `keepInView`. */
export function useKeepInViewport(ref: RefObject<HTMLElement | null>, open: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    return keepInView(el);
  }, [ref, open]);
}
