/**
 * U part 1 item 10 (owner s803): every scroll area in the client shows when it has more. The edge with more content fades (the
 * next row shows through the fade), and the fade goes at the end: the top edge fades once scrolled down, the bottom edge while
 * more is below (left and right for a strip that scrolls sideways). Scrollbars are never relied on (iPadOS hides them).
 *
 * One mechanism for both interfaces and every device: this module finds the scroll areas itself, from the client's own style
 * sheets (every rule that sets `overflow`, `overflow-y` or `overflow-x` to auto or scroll), plus any element marked
 * `data-scroll` (an inline-style scroller). It sets `data-more-above` / `-below` / `-left` / `-right` on each, and page.css
 * fades the marked edges with a mask. Areas that must not fade are listed in SCROLL_EXEMPT with the reason
 * (scrollMore.test.ts pins both lists against the CSS).
 *
 * Why not CSS scroll-driven animations alone: WebKit (Safari, every iPad browser) has no `animation-timeline: scroll()`, and the
 * owner plays on an iPad, so the script would be the path that matters anyway; one path everywhere is one path to test.
 */

/** A scroll area that never fades, and why. Matched with `Element.closest`, so it covers the area and anything inside it. */
export interface ScrollExempt {
  selector: string;
  reason: string;
}

export const SCROLL_EXEMPT: readonly ScrollExempt[] = [
  { selector: ".xterm", reason: "the game text: xterm scrolls it, the newest line sits at the bottom, and a fade would hide game text" },
  { selector: "[data-no-fade]", reason: "an element that opts out by itself (none yet; the way out for a later case, with its reason)" },
];

/** The edges of an area that have more content beyond them. */
export interface MoreEdges {
  above: boolean;
  below: boolean;
  left: boolean;
  right: boolean;
}

/** What `moreEdges` reads from an element (a plain object in tests). */
export interface ScrollBox {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

// cap: engineering sub-pixel rounding: a zoomed or fractional-height area can sit 1 px short of its end
const SLACK = 2;

/** Which edges have more beyond them; an axis that does not scroll (`y` / `x` false) has none. */
export function moreEdges(box: ScrollBox, y: boolean, x: boolean): MoreEdges {
  const top = Math.abs(box.scrollTop);
  const leftPos = Math.abs(box.scrollLeft); // right-to-left scrollers count negative
  return {
    above: y && top > SLACK,
    below: y && box.scrollHeight - box.clientHeight - top > SLACK,
    left: x && leftPos > SLACK,
    right: x && box.scrollWidth - box.clientWidth - leftPos > SLACK,
  };
}

const SCROLLS = /^(auto|scroll)$/;

/** The overflow values in one rule's declarations: whether it makes an area scroll on either axis. */
export function scrollsIn(style: { overflow?: string; overflowX?: string; overflowY?: string }): boolean {
  const parts = [...(style.overflow ?? "").split(/\s+/), style.overflowX ?? "", style.overflowY ?? ""];
  return parts.some((v) => SCROLLS.test(v.trim()));
}

/** The minimal shape of a CSS rule list walked here (CSSRuleList in the browser, plain arrays in tests). */
export interface RuleLike {
  selectorText?: string;
  style?: { overflow?: string; overflowX?: string; overflowY?: string };
  cssRules?: ArrayLike<RuleLike>;
}

/** Every selector (one per comma part) of a rule that makes an area scroll, through @media, @supports and @layer blocks. */
export function scrollSelectors(rules: ArrayLike<RuleLike>, out: Set<string> = new Set()): Set<string> {
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i]!;
    if (r.selectorText && r.style && scrollsIn(r.style)) {
      for (const s of splitSelectors(r.selectorText)) if (!s.includes("::")) out.add(s);
    } else if (r.cssRules) scrollSelectors(r.cssRules, out);
  }
  return out;
}

/** A selector list split on its top-level commas (not those inside :is(...) or [attr="a,b"]). */
export function splitSelectors(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

const EDGES = ["above", "below", "left", "right"] as const;

/** Sets or clears the four `data-more-*` marks; touches the DOM only where one changes. */
function mark(el: Element, edges: MoreEdges | null): void {
  for (const e of EDGES) {
    const on = !!edges?.[e];
    const name = `data-more-${e}`;
    if (on !== el.hasAttribute(name)) {
      if (on) el.setAttribute(name, "");
      else el.removeAttribute(name);
    }
  }
}

const EXEMPT = SCROLL_EXEMPT.map((x) => x.selector).join(", ");

/**
 * Starts the watcher on a document: finds the areas on each animation frame that follows a change (DOM nodes added or
 * removed, text changed, a scroll, a resize), and marks their edges. Mutations inside the game text (xterm) are skipped, so a
 * stream of game lines costs nothing here. Returns the stop function.
 */
export function installScrollMore(doc: Document = document): () => void {
  const win = doc.defaultView;
  if (!win || typeof win.requestAnimationFrame !== "function") return () => {};
  let sheetCount = -1;
  let query = "";
  const known = new Set<Element>();
  const resize = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(() => schedule()) : null;
  let frame = 0;
  let full = true;
  const dirty = new Set<Element>();

  /** The selector list, rebuilt when a sheet is added (Vite loads a screen's CSS with it). */
  const refreshQuery = () => {
    if (doc.styleSheets.length === sheetCount) return;
    sheetCount = doc.styleSheets.length;
    const found = new Set<string>();
    for (const sheet of Array.from(doc.styleSheets)) {
      try {
        scrollSelectors(sheet.cssRules as unknown as ArrayLike<RuleLike>, found);
      } catch {
        // no-finding: a cross-origin sheet (fonts) cannot be read; the client's own sheets are same-origin
      }
    }
    found.add("[data-scroll]");
    const valid = [...found].filter((s) => {
      try {
        doc.querySelector(s);
        return true;
      } catch {
        return false;
      }
    });
    query = valid.join(", ");
  };

  const measure = (el: Element) => {
    if (!el.isConnected || el.closest(EXEMPT)) return mark(el, null);
    const cs = win.getComputedStyle(el);
    const y = SCROLLS.test(cs.overflowY);
    const x = SCROLLS.test(cs.overflowX);
    mark(el, y || x ? moreEdges(el as HTMLElement, y, x) : null);
  };

  const run = () => {
    frame = 0;
    if (full) {
      full = false;
      refreshQuery();
      const now = new Set(query ? Array.from(doc.querySelectorAll(query)) : []);
      for (const el of known) {
        if (!now.has(el)) {
          known.delete(el);
          resize?.unobserve(el);
          mark(el, null);
        }
      }
      for (const el of now) {
        if (!known.has(el)) {
          known.add(el);
          resize?.observe(el);
        }
        measure(el);
      }
    }
    for (const el of dirty) if (known.has(el)) measure(el);
    dirty.clear();
  };
  function schedule(all = true) {
    if (all) full = true;
    if (!frame) frame = win!.requestAnimationFrame(run);
  }

  const inGameText = (n: Node) => {
    const el = n.nodeType === 1 ? (n as Element) : n.parentElement;
    return !!el?.closest(".xterm");
  };
  const mo = new win.MutationObserver((records) => {
    if (records.some((r) => !inGameText(r.target))) schedule();
  });
  mo.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
  const onScroll = (e: Event) => {
    const t = e.target;
    if (t instanceof win.Element && known.has(t)) {
      dirty.add(t);
      schedule(false);
    }
  };
  const onResize = () => schedule();
  doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
  win.addEventListener("resize", onResize);
  schedule();
  return () => {
    mo.disconnect();
    resize?.disconnect();
    doc.removeEventListener("scroll", onScroll, { capture: true });
    win.removeEventListener("resize", onResize);
    if (frame) win.cancelAnimationFrame(frame);
    for (const el of known) mark(el, null);
    known.clear();
  };
}
