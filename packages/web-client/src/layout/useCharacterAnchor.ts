import { useEffect, type RefObject } from "react";

/**
 * P28 (owner s689): on the desktop the companion alerts and page notices (`.companion-alerts`, TerminalPage) sit under the
 * Character panel's head, where the character tabs are, instead of under the top bar. The panel's head publishes where it is
 * (`--char-head-bottom`, `--char-left`, `--char-width` and `data-char-anchor` on <html>); layout.css places the alerts there.
 * The head moves with its side stack's scroll and the window's size, so it is measured.
 */
export function useCharacterAnchor(ref: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const root = document.documentElement;
    const set = () => {
      const r = el.getBoundingClientRect();
      root.style.setProperty("--char-head-bottom", `${Math.round(r.bottom)}px`);
      root.style.setProperty("--char-left", `${Math.round(r.left)}px`);
      root.style.setProperty("--char-width", `${Math.round(r.width)}px`);
    };
    set();
    root.dataset.charAnchor = "";
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    ro?.observe(el);
    window.addEventListener("resize", set);
    window.addEventListener("scroll", set, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", set);
      window.removeEventListener("scroll", set, true);
      delete root.dataset.charAnchor;
      for (const v of ["--char-head-bottom", "--char-left", "--char-width"]) root.style.removeProperty(v);
    };
  }, [ref, on]);
}
