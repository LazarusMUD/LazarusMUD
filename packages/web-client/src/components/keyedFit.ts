/**
 * SYS-platform-beta/vellum-head-fit-per-render: a fit that measures layout runs only when something it reads may have changed,
 * never on every render. `sync` is called after each React commit with the element, a key read without layout (text, class and
 * style attributes) and the elements whose size the fit depends on. Equal element, key and observed set: nothing runs, no
 * layout is forced and no observer is built. Otherwise the fit runs once and one long-lived ResizeObserver is pointed at the new
 * set, so size changes (a resize, a theme) still refit. A ResizeObserver never reports an inline box (the name's first word),
 * so a font arriving is refit by `refit` from the fonts' loadingdone event (useKeyedFitter).
 */
export interface FitObserver {
  observe(target: Element): void;
  disconnect(): void;
}

export interface KeyedFit<E> {
  sync(el: E | null, key: string, observed: readonly Element[]): void;
  /** Fits the current element again: a change no observer reports (a web font arriving changes an inline word's width). */
  refit(): void;
  stop(): void;
}

export function createKeyedFit<E>(fit: (el: E) => void, makeObserver: (onResize: () => void) => FitObserver): KeyedFit<E> {
  let cur: E | null = null;
  let curKey = "";
  let curObserved: readonly Element[] = [];
  let ro: FitObserver | null = null;
  const sameSet = (a: readonly Element[], b: readonly Element[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  return {
    sync(el, key, observed) {
      if (!el) {
        ro?.disconnect();
        cur = null;
        curKey = "";
        curObserved = [];
        return;
      }
      const moved = el !== cur || !sameSet(observed, curObserved);
      if (!moved && key === curKey) return;
      cur = el;
      curKey = key;
      fit(el);
      if (moved) {
        ro ??= makeObserver(() => { if (cur) fit(cur); });
        ro.disconnect();
        curObserved = [...observed];
        for (const o of curObserved) ro.observe(o);
      }
    },
    refit() {
      if (cur) fit(cur);
    },
    stop() {
      ro?.disconnect();
      ro = null;
      cur = null;
      curKey = "";
      curObserved = [];
    },
  };
}

/** What an element shows and how it is styled, read without layout: its text and every child's tag, class, style and hidden. */
export function layoutKey(el: Element, children = false): string {
  let k = el.textContent ?? "";
  if (!children) return k;
  for (const c of Array.from(el.children)) k += `\u0000${c.tagName}|${c.getAttribute("class") ?? ""}|${c.getAttribute("style") ?? ""}|${c.hasAttribute("hidden") ? 1 : 0}`;
  return k;
}
