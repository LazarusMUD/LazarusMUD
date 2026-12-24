import { createContext, useContext, useEffect, useRef, type RefObject } from "react";

/**
 * U part 1 item 11 (owner s803): Esc closes the dialog, editor, sheet or popover on top, wherever focus is. Before, most dialogs
 * read Esc from their own React `onKeyDown`, which only fires while focus is inside them; WebKit (Safari, every iPad browser)
 * does not focus a button on click, so after a click on a slot (Edit Bars) focus stayed on the page and Esc did nothing until
 * the player clicked into a text field.
 *
 * One rule: an open layer registers here (`useEscapeLayer`); one document listener closes only the topmost layer: the newest,
 * or a layer drawn inside it when both opened together (React mounts a child's effect first). A layer given a `ref` also takes
 * focus when it opens, unless focus is already inside it, so keys go to it.
 *
 * Left out on purpose (Esc means something narrower there, and those handlers consume it first): a text field's own Esc
 * (command line action mode, Find, Chat's person field), a key being captured (Keyboard Shortcuts), an open dropdown that
 * holds focus (SettingsCards' menu), the verb ring and the Tour, which read Esc in the capture phase before any layer.
 *
 * Several characters are open in one page and a hidden one's dialogs stay open: its layers leave the list while it is hidden
 * (`ViewShownContext`), so Esc closes what the player sees, and come back, on top, when it shows again
 * (SYS-platform-beta/wrong-character-sweep).
 */

/** False inside a character's view while another character is the one shown (CharacterView provides it); true anywhere else. */
export const ViewShownContext = createContext(true);

export interface EscapeLayer {
  id: number;
  close(): void;
  el(): Element | null;
}

const layers: EscapeLayer[] = [];
let nextId = 1;

/** The layer Esc closes: the newest, or the deepest layer drawn inside it. */
export function topLayer(list: readonly EscapeLayer[]): EscapeLayer | null {
  let top = list[list.length - 1] ?? null;
  if (!top) return null;
  for (;;) {
    const outer: Element | null = top.el();
    const inner: EscapeLayer | undefined = outer ? list.find((l) => l !== top && !!l.el() && outer.contains(l.el()) && l.el() !== outer) : undefined;
    if (!inner) return top;
    top = inner;
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
  const top = topLayer(layers);
  if (!top) return;
  e.preventDefault();
  top.close();
}

function add(layer: EscapeLayer): () => void {
  if (layers.length === 0) document.addEventListener("keydown", onKey);
  layers.push(layer);
  return () => {
    const i = layers.indexOf(layer);
    if (i >= 0) layers.splice(i, 1);
    if (layers.length === 0) document.removeEventListener("keydown", onKey);
  };
}

/** The open layers (tests). */
export const openLayers = (): readonly EscapeLayer[] => layers;

/**
 * While `open`, Esc closes this layer when it is on top. With `ref`, the layer's element takes focus as it opens (it gets
 * tabIndex -1 when it has none), unless focus is already inside it.
 */
export function useEscapeLayer(close: () => void, opts: { open?: boolean; ref?: RefObject<HTMLElement | null>; focus?: boolean } = {}): void {
  const { open = true, ref, focus = true } = opts;
  const shown = useContext(ViewShownContext);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open || !shown) return;
    const el = ref?.current ?? null;
    if (el && focus && !el.contains(document.activeElement)) {
      if (!el.hasAttribute("tabindex")) {
        el.setAttribute("tabindex", "-1");
        el.setAttribute("data-esc-focus", ""); // page.css: no focus ring on the whole dialog
      }
      el.focus({ preventScroll: true });
    }
    return add({ id: nextId++, close: () => latest.current(), el: () => ref?.current ?? null });
  }, [open, shown, ref, focus]);
}
