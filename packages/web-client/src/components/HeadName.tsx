import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createKeyedFit, layoutKey, type KeyedFit } from "./keyedFit.js";

/**
 * SYS-platform-beta/vellum-head-narrow-names (main s823): a head's character or room name wins over the event chip and is never
 * cut below its first word. `FirstWord` marks the first word; `useFirstWordFloor` holds the name's box at least that wide, plus
 * the ellipsis when more follows, so the flex row takes the room from the chip instead.
 */
export function FirstWord({ text }: { text: string }) {
  const m = /^(\s*\S+)([\s\S]*)$/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      <span className="nm-first">{m[1]}</span>
      {m[2]}
    </>
  );
}

/**
 * Sets the element's inline min-width to its `.nm-first` word (and the ellipsis, when text follows); kept as fonts load.
 * `wrapLines` (lazarus-first-minute-fixes a, owner s858: the place's name is never cut): the name wraps instead, and past that
 * many lines at its own size (`--name-size`) it takes `data-long`, which the skin sets smaller. Judged from a hidden copy set at its
 * own size in the box's width, never from the lines it shows, so the smaller size cannot undo its own flag.
 */
export function useFirstWordFloor<T extends HTMLElement>(wrapLines?: number) {
  const ref = useRef<T>(null);
  const fitter = useKeyedFitter<T>((el) => {
    const first = el.querySelector<HTMLElement>(".nm-first");
    if (!first) { el.style.minWidth = ""; return; }
    const cs = getComputedStyle(el);
    const more = (el.textContent ?? "").trim().length > (first.textContent ?? "").trim().length;
    // the ellipsis is about one em wide in every head's font; the padding is the box's own
    const floor = first.getBoundingClientRect().width + (more ? parseFloat(cs.fontSize) : 0) + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    el.style.minWidth = `${Math.ceil(floor)}px`;
    if (wrapLines) {
      // A copy at the name's own size, in the box's width, wrapped as the name wraps (word breaks, balance, the tall first letter):
      // its rows decide, so a name whose words leave a short row is caught (lazarus-phone-head-three-lines, s864), and the smaller
      // size cannot undo its own flag.
      const box = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const own = parseFloat(cs.getPropertyValue("--name-size")) || parseFloat(cs.fontSize);
      const copy = el.cloneNode(true) as HTMLElement;
      copy.removeAttribute("data-long");
      copy.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;min-width:0;padding:0;font-size:${own}px;width:${box}px`;
      el.parentElement?.appendChild(copy);
      const range = document.createRange();
      range.selectNodeContents(copy);
      const half = (parseFloat(getComputedStyle(copy).lineHeight) || own * 1.2) / 2;
      const bottoms = Array.from(range.getClientRects(), (r) => r.bottom).sort((a, b) => a - b);
      const rows = bottoms.filter((b, i) => i === 0 || b - bottoms[i - 1]! > half).length;
      copy.remove();
      if (box > 0) setFlag(el, "long", rows > wrapLines);
    }
  });
  // after every commit, but it measures only when the name's text or its first word changed (vellum-head-fit-per-render)
  useLayoutEffect(() => {
    const el = ref.current;
    const first = el?.querySelector(".nm-first");
    // a name that wraps follows its row's width too
    const row = wrapLines ? el?.parentElement : null;
    fitter.sync(el, el ? layoutKey(el) : "", [...(first ? [first] : []), ...(row ? [row] : [])]);
  });
  return ref;
}

/**
 * The book's running head (vellum-head-narrow-names): when the buttons, the whole name and the whole event (lazarus-desktop-head-cut,
 * s860: never cut, so neither counts at a floor) leave no room for the brand, the brand goes (`data-tight`), every button on the page.
 * vellum-head-row-overflow-1024 (main s824): when even without the brand they leave no room (several characters on, so Characters
 * keeps its word, and an event, on a narrow book), the buttons take a line of their own under the name (`data-wrap`) and the brand
 * comes back on the first line; there the name and the event wrap their words (vellum.css). No button is hidden or shrunk and no
 * word is cut: `headMode` decides from the widths alone.
 */
export function useBrandGivesWay(head: RefObject<HTMLElement | null>) {
  const brandWidth = useRef(0);
  const fitter = useKeyedFitter<HTMLElement>((h) => {
    const gap = parseFloat(getComputedStyle(h).columnGap) || 0;
    let need = 0;
    let items = 0;
    for (const c of Array.from(h.children) as HTMLElement[]) {
      const cs = getComputedStyle(c);
      if (c.classList.contains("vl-brand")) {
        if (cs.display !== "none") brandWidth.current = c.getBoundingClientRect().width;
        continue;
      }
      if (cs.display === "none" || cs.position === "absolute" || cs.position === "fixed") continue;
      items++;
      // the spacer has no width of its own; in wrap mode it is a whole line wide only to break the row
      if (c.classList.contains("vl-sp")) continue;
      // lazarus-desktop-head-cut (s860): the name and the event count at their whole text, never at a floor, so the head lets the
      // brand go, then puts the buttons on their own line, then wraps the words; it never cuts them short
      if (c.classList.contains("vl-who") || c.classList.contains("server-badge")) need += naturalWidth(c);
      else if (cs.flexShrink === "0") need += c.getBoundingClientRect().width;
      else need += (parseFloat(cs.minWidth) || 0) + (cs.boxSizing === "border-box" ? 0 : parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth));
    }
    need += gap * Math.max(0, items - 1);
    const actions = h.querySelector<HTMLElement>(":scope > .vl-actions");
    const buttons = actions && getComputedStyle(actions).display !== "none" ? actions.getBoundingClientRect().width : 0;
    const pad = parseFloat(getComputedStyle(h).paddingLeft) + parseFloat(getComputedStyle(h).paddingRight);
    const mode = headMode({ width: h.clientWidth - pad, need, buttons, gap, brand: brandWidth.current });
    setFlag(h, "tight", mode.tight);
    setFlag(h, "wrap", mode.wrap);
  });
  // after every commit, but it measures only when a child, its class, style or text changed; sizes go to the observer
  useLayoutEffect(() => {
    const h = head.current;
    fitter.sync(h, h ? layoutKey(h, true) : "", h ? [h, ...Array.from(h.children)] : []);
  });
}

/** One KeyedFit for the component's life, its observer disconnected on unmount. */
function useKeyedFitter<E extends HTMLElement>(fit: (el: E) => void): KeyedFit<E> {
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const [fitter] = useState(() => createKeyedFit<E>((el) => fitRef.current(el), (cb) => new ResizeObserver(cb)));
  useEffect(() => {
    // a web font arriving changes the words' widths, which no ResizeObserver reports for an inline box
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    const onFonts = () => fitter.refit();
    fonts?.addEventListener("loadingdone", onFonts);
    void fonts?.ready.then(onFonts);
    return () => {
      fonts?.removeEventListener("loadingdone", onFonts);
      fitter.stop();
    };
  }, [fitter]);
  return fitter;
}

/** The element's width with its text on one line, whatever the head's mode: a hidden copy beside it, measured and taken away. */
function naturalWidth(c: HTMLElement): number {
  const probe = c.cloneNode(true) as HTMLElement;
  probe.removeAttribute("id");
  probe.setAttribute("aria-hidden", "true");
  if (probe.dataset.fit) probe.dataset.fit = "text";
  probe.style.cssText += ";position:absolute;visibility:hidden;pointer-events:none;flex:none;width:max-content;max-width:none;min-width:0;white-space:nowrap";
  for (const t of Array.from(probe.querySelectorAll<HTMLElement>("*"))) t.style.whiteSpace = "nowrap";
  c.parentElement?.appendChild(probe);
  const w = probe.getBoundingClientRect().width;
  probe.remove();
  return Math.ceil(w);
}

const setFlag = (h: HTMLElement, key: "tight" | "wrap" | "long", on: boolean) => {
  if ((h.dataset[key] === "1") === on) return;
  if (on) h.dataset[key] = "1";
  else delete h.dataset[key];
};

/**
 * How the book's head lays out (useBrandGivesWay). `need`: the row's width without the brand (the whole name, the whole event,
 * every button, the gaps between); `buttons`: the button group's own width; `brand`: the brand's width. The brand
 * comes back on the first line only when the whole name and event fit there beside it, so a long event wraps on fewer lines. One row with
 * the brand; one row without it; else the buttons on a line of their own, the brand back on the first line when it fits there.
 */
export function headMode(m: { width: number; need: number; buttons: number; gap: number; brand: number }): { tight: boolean; wrap: boolean } {
  if (m.width >= m.need + m.gap + m.brand) return { tight: false, wrap: false };
  if (m.width >= m.need) return { tight: true, wrap: false };
  const firstLine = m.need - m.buttons - m.gap;
  return { tight: m.width < firstLine + m.gap + m.brand, wrap: true };
}
