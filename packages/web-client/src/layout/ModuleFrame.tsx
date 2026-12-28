import { createContext, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { useSkin } from "../skins/index.js";
import { GEOMETRY, MODULES, type ModuleId, type Zone } from "./registry.js";
import { useSlots } from "./screenSlots.js";

/**
 * The frame head's free end (right of the title), for a module that keeps a control there: it portals into it
 * (v15-bars-core: the Action Bars' lock, as in the AB1 mock). Null in the layout editor, where the head holds its own tools.
 */
const ModuleHeadContext = createContext<HTMLElement | null>(null);
export const useModuleHead = () => useContext(ModuleHeadContext);
import { useCharacterAnchor } from "./useCharacterAnchor.js";

/** What edit mode adds to a frame (client-ui-spec §7.1): the drag handle, collapse and hide. */
export interface FrameEdit {
  frameRef: Ref<HTMLElement>;
  handleRef: Ref<HTMLButtonElement>;
  /** dnd-kit's attributes and listeners for the handle. */
  handleProps: HTMLAttributes<HTMLButtonElement>;
  /** The sortable shift while something is dragged. */
  style?: CSSProperties;
  dragging: boolean;
  onCollapse(): void;
  onHide(): void;
}

/**
 * The shared module frame (client-ui-spec §4.3): title bar and body. Its size comes from the
 * registry, never from content or the skin. Skins style `.mod`; modules style only their body.
 * A collapsed frame is its title bar alone. In edit mode the title bar carries the handle and controls.
 */
export function ModuleFrame({ id, zone, collapsed = false, edit, size, onContent, animate, title, children }: {
  id: ModuleId;
  zone: Zone;
  collapsed?: boolean;
  edit?: FrameEdit;
  /** Planned frame height (px) in a side stack (`SizedZone`); absent = the registry height (edit mode, the bottom row). */
  size?: number;
  /** Reports the frame height its content wants (px), whenever it changes. */
  onContent?: (id: ModuleId, frame: number) => void;
  /** Ease a size change over .3 s (reduced motion: the global rule in layout.css stops it). */
  animate?: boolean;
  /** Replaces the registry title (the shared Party | Online panel). */
  title?: string;
  children: ReactNode;
}) {
  const m = MODULES[id];
  const shownTitle = title ?? m.title;
  const skin = useSkin();
  // P28: the Character panel's head holds the character tabs (several characters) and anchors the companion alerts.
  const slots = useSlots();
  const headEl = useRef<HTMLDivElement | null>(null);
  const [headEnd, setHeadEnd] = useState<HTMLElement | null>(null);
  useCharacterAnchor(headEl, id === "character" && !!slots && !edit);
  const tabs = id === "character" && !edit ? slots?.characterTabs : undefined;
  const frameEl = useRef<HTMLElement | null>(null);
  const bodyEl = useRef<HTMLDivElement | null>(null);
  const contentEl = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const frame = frameEl.current, body = bodyEl.current, content = contentEl.current;
    if (!onContent || !frame || !body || !content) return;
    const measure = () => {
      const f = getComputedStyle(frame), b = getComputedStyle(body);
      const chrome = GEOMETRY.frameHeader + parseFloat(f.borderTopWidth) + parseFloat(f.borderBottomWidth) + parseFloat(b.paddingTop) + parseFloat(b.paddingBottom);
      onContent(id, Math.ceil(chrome + content.getBoundingClientRect().height));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(content);
    return () => ro.disconnect();
  }, [id, onContent, collapsed]);
  const setFrame = (el: HTMLElement | null) => {
    frameEl.current = el;
    const r = edit?.frameRef;
    if (typeof r === "function") r(el);
    else if (r) (r as { current: HTMLElement | null }).current = el;
  };
  let style: CSSProperties;
  if (zone === "bottom") {
    style = m.width === "flex" || m.width === undefined
      ? { flex: "1 1 auto", minWidth: GEOMETRY.flexMin, height: collapsed ? GEOMETRY.frameHeader : "100%" }
      : { flex: "none", width: m.width, height: collapsed ? GEOMETRY.frameHeader : "100%" };
  } else if (collapsed) {
    style = { flex: "none", height: GEOMETRY.frameHeader };
  } else {
    const h = size ?? m.height;
    const ease: CSSProperties = animate ? { transition: "height .3s ease, flex-basis .3s ease" } : {};
    style = size !== undefined && !edit ? { ...ease, ...(m.stretch ? { flex: `1 0 ${h}px` } : { flex: "none", height: h }) }
      : m.stretch ? { flex: `1 0 ${m.height}px` }
      : m.square ? { flex: `0 1 calc(var(--side-col, ${m.height - GEOMETRY.frameHeader}px) + ${GEOMETRY.frameHeader}px)`, minHeight: m.height }
      : { flex: "none", height: m.height };
  }
  const cls = ["mod", collapsed && "collapsed", edit?.dragging && "dragging"].filter(Boolean).join(" ");
  return (
    <section ref={setFrame} className={cls} data-module={id} data-zone={zone} aria-label={shownTitle} style={{ ...style, ...edit?.style }}>
      <div ref={headEl} className="mod-h" style={{ height: GEOMETRY.frameHeader }}>
        {edit && (
          <button
            ref={edit.handleRef}
            type="button"
            className="ctl-b grip"
            aria-label={`Move ${m.title}`}
            title="Drag to move. Keyboard: Space lifts, arrows move, Space drops."
            {...edit.handleProps}
          >
            {skin.icons.grip}
          </button>
        )}
        {tabs ?? <span className="t">{shownTitle}</span>}
        {!edit && <span ref={setHeadEnd} className="mod-hx" />}
        {edit && (
          <>
            <button
              type="button"
              className="ctl-b"
              aria-label={collapsed ? `Expand ${m.title}` : `Collapse ${m.title}`}
              aria-expanded={!collapsed}
              onClick={edit.onCollapse}
            >
              {collapsed ? skin.icons.expand : skin.icons.collapse}
            </button>
            <button type="button" className="ctl-b" aria-label={`Hide ${m.title}`} onClick={edit.onHide}>
              {skin.icons.close}
            </button>
          </>
        )}
      </div>
      {!collapsed && (
        <div ref={bodyEl} className="mod-b" data-noscroll={m.noScroll ? "" : undefined}>
          <div ref={contentEl} className={onContent ? "mod-c" : "mod-c fill"}><ModuleHeadContext.Provider value={headEnd}>{children}</ModuleHeadContext.Provider></div>
        </div>
      )}
    </section>
  );
}
