import { useEffect, useRef } from "react";

/**
 * P28 (SYS-platform-beta/client-phone-reconnect-notice-hides-run-chip): the game screen's top bar publishes its bottom edge
 * as `--topbar-bottom` on <html>, so the page's notice strip (`.companion-alerts`, layout.css) sits under the bar and its
 * run row instead of over them. The bar grows with a running trip's chip and moves with the top notices, so it is measured.
 */
export function useTopBarBottom(measureKey?: unknown) {
  // `measureKey`: the caller moves the ref to another element (the phone book: its tabs, or its head while the keyboard hides
  // them, SYS-platform-beta/vellum-alert-over-tabs), so the effect re-binds when it changes.
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--topbar-bottom", `${Math.round(el.getBoundingClientRect().bottom)}px`);
    set();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    ro?.observe(el);
    // The bar moves down when a top notice (TopNotices.tsx) shows: that box's size changes, the bar's does not.
    const notices = document.querySelector(".top-notices");
    if (notices) ro?.observe(notices);
    // Nor does it when a box above it in its own column grows (the phone book's head, a long place name on two lines).
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling) ro?.observe(s);
    window.addEventListener("resize", set);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", set);
      root.style.removeProperty("--topbar-bottom");
    };
  }, [measureKey]);
  return ref;
}
