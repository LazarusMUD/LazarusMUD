import { useLayoutEffect, useRef } from "react";

/** The gap to the strip above, and to the box's edge. */
const GAP = 8;
// cap: screen  the strip's least height beside a short card: one line of its top alert inside its padding and border
const FLOOR = 32;

/**
 * Keeps a card in the screen's overlay below the alert strip (`.companion-alerts`), which stands elsewhere in each layout and
 * grows with each alert: the card's `top` in its box is set as `--under-alerts` whenever the strip comes, goes, moves or changes size.
 * With too little room for both (a phone with its keyboard open), the card goes short (`data-short`, layout.css) and the strip
 * scrolls in what is left, so the card's buttons stay in reach and nothing leaves the box. Short of even that (a short phone
 * whose head wraps a long place name, s858), the strip keeps `FLOOR` and the card's text scrolls above its buttons, down to one
 * line (lost-ask-place-lazarus-phone-flaky). An Original phone whose open tab leaves the text less than the card's buttons need
 * (57 px at 320 x 640, original-small-phone-save-message): the card stands over the tab's panel instead (`data-over`), clear of
 * the text, the input line and the movement buttons; with the keyboard up (no panel) it grows up over the screen's head.
 */
export function useUnderAlerts<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const set = () => {
      const stripEl = box.querySelector<HTMLElement>(":scope > .companion-alerts");
      // Measured at full size first, whatever the last pass left.
      free(stripEl);
      el.removeAttribute("data-short");
      el.removeAttribute("data-over");
      for (const p of ["top", "left", "width"]) el.style.removeProperty(p);
      el.style.maxHeight = "none";
      const strip = stripEl?.getBoundingClientRect();
      const own = el.getBoundingClientRect();
      // Inside its border: `top` counts from there.
      const edge = box.getBoundingClientRect().top + box.clientTop;
      const outer = { top: edge, height: box.clientHeight, bottom: edge + box.clientHeight };
      const over = !!strip && strip.height > 0 && strip.right > own.left && strip.left < own.right && strip.bottom > outer.top && strip.top < outer.bottom;
      let top = over ? Math.max(GAP, strip.bottom - outer.top + GAP) : GAP;
      if (top + own.height + GAP > outer.height) {
        el.setAttribute("data-short", "");
        const short = el.getBoundingClientRect().height;
        const lowest = Math.max(GAP, outer.height - short - GAP);
        // the text (Lazarus's .vls-body, the Original card's paragraph) gives way to one line before the strip goes under FLOOR
        const body = el.querySelector<HTMLElement>(".vls-body, .leave-card > p");
        const text = body?.querySelector<HTMLElement>("p") ?? body;
        const bh = body?.getBoundingClientRect().height ?? 0;
        const ts = text ? getComputedStyle(text) : null;
        const line = ts ? parseFloat(ts.lineHeight) || parseFloat(ts.fontSize) * 1.3 : 0;
        const least = short - bh + Math.min(bh, line);
        const phone = el.closest(".ph");
        if (phone && least + 2 * GAP > outer.height) {
          const panel = (sheet() ?? box).getBoundingClientRect();
          el.setAttribute("data-over", "");
          el.style.left = `${Math.round(panel.left)}px`;
          el.style.width = `${Math.round(panel.width)}px`;
          // at the panel's top; a card taller than the panel starts higher, so its buttons stay on the screen
          const at = Math.max(GAP, Math.round(Math.min(panel.top, panel.bottom - el.getBoundingClientRect().height)));
          el.style.top = `${at}px`;
          el.style.maxHeight = `${Math.round(panel.bottom - at)}px`;
          return;
        }
        if (over && top > lowest) {
          const deepest = Math.max(GAP, outer.height - least - GAP);
          const floorTop = strip.top - outer.top + Math.min(strip.height, FLOOR) + GAP;
          top = Math.max(lowest, Math.min(floorTop, deepest));
          stripEl!.style.maxHeight = `${Math.max(0, Math.floor(outer.top + top - GAP - strip.top))}px`;
          stripEl!.style.overflowY = "auto";
        }
      }
      el.style.maxHeight = "";
      el.style.setProperty("--under-alerts", `${Math.round(top)}px`);
    };
    const free = (strip: HTMLElement | null) => {
      strip?.style.removeProperty("max-height");
      strip?.style.removeProperty("overflow-y");
    };
    // The open tab's panel, which `data-over` stands on: it comes back and grows after the box has its size, as the on-screen keyboard closes.
    const sheet = () => el.closest(".ph")?.querySelector(".ph-sheet") ?? null;
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    const watch = () => {
      ro?.disconnect();
      for (const e of [box, el, box.querySelector(":scope > .companion-alerts"), sheet()]) if (e) ro?.observe(e);
      set();
    };
    watch();
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(watch);
    mo?.observe(box, { childList: true });
    const phone = el.closest(".ph");
    let had = sheet();
    const tabs = !phone || typeof MutationObserver === "undefined" ? null : new MutationObserver(() => {
      if (sheet() === had) return;
      had = sheet();
      watch();
    });
    if (phone) tabs?.observe(phone, { childList: true }); // the panel is its direct child; the game text below it is not watched
    // The strip also moves without changing size: its `top` follows variables set on <html> (--topbar-bottom, --top-notices-h,
    // --char-head-bottom; useTopBarBottom and the others), which change a frame after the head grows (a place name wrapping, s858).
    const moved = typeof MutationObserver === "undefined" ? null : new MutationObserver(set);
    moved?.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => {
      ro?.disconnect();
      mo?.disconnect();
      tabs?.disconnect();
      moved?.disconnect();
      free(box.querySelector<HTMLElement>(":scope > .companion-alerts"));
    };
  }, []);
  return ref;
}
