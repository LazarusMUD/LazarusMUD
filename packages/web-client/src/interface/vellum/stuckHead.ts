import { useLayoutEffect, type RefObject } from "react";

/**
 * A leaf whose head row stays while its list scrolls under it (the phone's Character, Shop and Party leaves) tells the leaf body
 * (the scroller) how tall that head is: `--vl-phead-h` and `data-stuck-head`. vellum.css then starts the "more above" fade
 * (page.css) under the head, so the head is never washed out and a row fades as it goes under it
 * (SYS-platform-beta/vellum-phone-leaf-jump-chips-cover, vellum-phone-leaf-sticky-head-fade).
 * Only a head that really sticks counts (`position: sticky`): the same markup on a computer, or outside the book, changes nothing.
 * `under` names what sticks right below the head (the Shop's column heads); its height is added.
 */
export function useStuckHead(head: RefObject<HTMLElement | null>, deps: readonly unknown[], under?: (body: HTMLElement) => HTMLElement | null): void {
  useLayoutEffect(() => {
    const el = head.current;
    const body = el?.closest<HTMLElement>(".vl-leaf");
    if (!el || !body || getComputedStyle(el).position !== "sticky") return;
    const below = under?.(body) ?? null;
    const tell = () => body.style.setProperty("--vl-phead-h", `${el.offsetHeight + (below?.offsetHeight ?? 0)}px`);
    tell();
    body.setAttribute("data-stuck-head", "");
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(tell);
    ro?.observe(el);
    if (below) ro?.observe(below);
    return () => {
      ro?.disconnect();
      body.removeAttribute("data-stuck-head");
      body.style.removeProperty("--vl-phead-h");
    };
  }, deps);
}
