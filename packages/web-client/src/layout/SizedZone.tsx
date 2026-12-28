import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useSkin } from "../skins/index.js";
import { ROW_PITCH, type SKIN_IDS } from "../skins/ids.js";
import { ModuleFrame } from "./ModuleFrame.js";
import type { ModuleProps } from "../modules/types.js";
import { GEOMETRY, MODULES, PANEL_TABS_HEIGHT, PANEL_VIEW_TITLES, PARTY_ROW_EXTRA, SHRINK_ORDER, SIZING, resolveView, rowsToFrame, type ModuleId, type PanelView, type Zone } from "./registry.js";
import { planHeights, shortfall, type PlanItem } from "./sizing.js";

/**
 * A side stack whose panels are as tall as their content, between the registry's min and max rows (`SIZING`; the plan is
 * `sizing.ts`). Frames report what their content wants; a plan grows a panel at once and shrinks it only on a room change
 * (`roomKey`), and starts again when the window, the layout, the skin or a collapse changes. While the pointer is over the
 * stack the shown sizes are held, and the latest plan applies on pointerleave. Size changes ease over .3 s (layout.css stops
 * that under reduced motion). The layout editor does not use this: it keeps registry heights.
 */
export function SizedZone({ zone, ids, collapsed, col, roomKey, tabs, partyRows, partyFollowing, chosen, remembered = null, onChoose, render }: {
  zone: Exclude<Zone, "bottom">;
  ids: readonly ModuleId[];
  collapsed: readonly ModuleId[];
  /** The side column width: the map's square is this wide. */
  col: number;
  /** Changes when the player changes room (the minimap's room key, else the room name). */
  roomKey: string;
  /** The Online frame holds the Party view as a tab (`foldParty`): in a party, with both panels in the layout. */
  tabs: boolean;
  /** Members the Party view shows a row for (capped at 6), and whether its "Following" line is up. */
  partyRows: number;
  partyFollowing: boolean;
  /** The tab the player picked by hand, if any. */
  chosen: PanelView | null;
  /** The Online/Session tab last picked on this device (`usePanelView`), where a folded Session opens outside a party. */
  remembered?: PanelView | null;
  onChoose: (v: PanelView) => void;
  render: (id: ModuleId, panel?: ModuleProps["panel"]) => ReactNode;
}) {
  const skinId = useSkin().id as (typeof SKIN_IDS)[number];
  const pitch = ROW_PITCH[skinId] ?? 20;
  const el = useRef<HTMLDivElement | null>(null);
  const [zoneH, setZoneH] = useState(0);
  const [content, setContent] = useState<Readonly<Record<string, number>>>({});
  const [shown, setShown] = useState<Readonly<Record<string, number>>>({});
  const [animate, setAnimate] = useState(false);
  // Session joins the Online frame as a tab, not as its own panel, when the stack cannot show every panel at its smallest
  // (decided below, from the plan's budget; never from the viewport): in a party beside Party and Online, else beside Online
  // alone (SYS-platform-beta/session-panel-short-desktop-clip, s628: Session never scrolls, so a short column must fold it).
  const [foldSession, setFoldSession] = useState(false);
  const canFold = ids.includes("session") && ids.includes("online");
  const folded = foldSession && canFold;
  const shownIds = folded ? ids.filter((id) => id !== "session") : ids;
  const views: readonly PanelView[] = tabs ? (folded ? ["party", "online", "session"] : ["party", "online"]) : folded ? ["online", "session"] : ["online"];
  const view = resolveView(views, chosen, remembered);
  const idsKey = shownIds.join(), collapsedKey = collapsed.join();
  const planned = useRef<Record<string, number>>({});
  const hover = useRef(false);
  const lastRoom = useRef(roomKey);
  const lastScratch = useRef("");
  const shrinkOk = useRef(false);

  const onContent = useCallback((id: ModuleId, frame: number) => {
    setContent((c) => (c[id] !== undefined && Math.abs(c[id] - frame) < 1 ? c : { ...c, [id]: frame }));
  }, []);

  useLayoutEffect(() => {
    const zoneEl = el.current;
    if (!zoneEl) return;
    const measure = () => setZoneH(zoneEl.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(zoneEl);
    return () => ro.disconnect();
  }, []);

  // Panels may shrink for the two frames after a room change, a first mount or a font load (a webfont arriving changes line
  // heights: the sizes measured before it must not stick), until the content that came with it has been measured.
  const shrinkFrames = useRef(0);
  const allowShrink = useCallback(() => {
    shrinkOk.current = true;
    cancelAnimationFrame(shrinkFrames.current);
    shrinkFrames.current = requestAnimationFrame(() => {
      shrinkFrames.current = requestAnimationFrame(() => {
        shrinkOk.current = false;
      });
    });
  }, []);
  useLayoutEffect(() => {
    if (roomKey === lastRoom.current) return;
    lastRoom.current = roomKey;
    allowShrink();
  }, [roomKey, allowShrink]);
  // A font event also re-plans (`fontPlan`): the content measured with the new font can land before the event, and with no
  // later measurement the plan would keep the height it planned from the fallback font (SYS-platform-beta/
  // layout-character-height-flake: Character 188 instead of 181 on Linux, s540).
  const [fontPlan, setFontPlan] = useState(0);
  useLayoutEffect(() => {
    allowShrink();
    const onFonts = () => {
      allowShrink();
      setFontPlan((n) => n + 1);
    };
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    fonts?.ready.then(onFonts).catch(() => undefined);
    fonts?.addEventListener?.("loadingdone", onFonts);
    return () => {
      cancelAnimationFrame(shrinkFrames.current);
      fonts?.removeEventListener?.("loadingdone", onFonts);
    };
  }, [allowShrink]);

  // The animation starts after the first plan, so a page load does not ease from the registry heights.
  useLayoutEffect(() => {
    const t = requestAnimationFrame(() => setAnimate(true));
    return () => cancelAnimationFrame(t);
  }, []);

  useLayoutEffect(() => {
    if (zoneH === 0) return;
    const scratchKey = [idsKey, collapsedKey, zoneH, col, skinId, tabs, partyRows, partyFollowing].join("|");
    const scratch = scratchKey !== lastScratch.current;
    lastScratch.current = scratchKey;
    const tabsH = PANEL_TABS_HEIGHT[skinId] ?? 36;
    const partyPitch = pitch + (PARTY_ROW_EXTRA[skinId] ?? 10);
    // Party view: a row per member (min), the 6-member cap (max). The shared panel never gets shorter than that, so changing
    // tab does not move the panels below it.
    const follow = partyFollowing ? pitch : 0; // the "Following" line above the members
    const partyMin = rowsToFrame(partyRows, partyPitch) + follow + (tabs ? tabsH : 0);
    const partyMax = rowsToFrame(6, partyPitch) + follow + (tabs ? tabsH : 0);
    // `strip`: the Online frame shows the tab strip in this stack (a party's tabs, or Session folded in).
    const build = (list: readonly ModuleId[], strip: boolean) => {
      const items: PlanItem[] = [];
      let fixed = 0;
      for (const id of list) {
        const rule = SIZING[id];
        const isCollapsed = collapsed.includes(id);
        if (isCollapsed) fixed += GEOMETRY.frameHeader;
        else if (!rule) fixed += MODULES[id].square ? Math.max(col + GEOMETRY.frameHeader, MODULES[id].height) : MODULES[id].height; // a square frame never renders under its registry height (ModuleFrame minHeight): 256 in a 220 column
        else if (content[id] !== undefined) {
          let min = rule.kind === "fit" ? rowsToFrame(rule.min ?? 1, pitch) : 0;
          let max = rule.max === undefined ? undefined : rowsToFrame(rule.max, pitch);
          let floor: number | undefined;
          if (id === "party") {
            // Asks for a row a member, but a short column may squeeze it to 2 (it then scrolls).
            floor = Math.min(partyMin, rowsToFrame(2, partyPitch) + follow);
            min = partyMin;
            max = partyMax;
          } else if (id === "online" && tabs) {
            floor = Math.min(partyMin, rowsToFrame(2, partyPitch) + follow + tabsH);
            min = Math.max(min + tabsH, partyMin);
            max = view === "party" ? partyMax : (max ?? 0) + tabsH;
          } else if (id === "online" && strip) {
            floor = rowsToFrame(2, pitch) + tabsH;
            min += tabsH;
            max = (max ?? 0) + tabsH;
          }
          // Session folded in: the shared frame keeps room for Session's view (its last measured frame plus the strip), so
          // changing tab moves nothing below it; a column too short even for that squeezes it to its floor (it then scrolls).
          if (id === "online" && strip && list !== ids && content.session !== undefined) {
            floor ??= min;
            min = Math.max(min, content.session + tabsH);
            max = Math.max(max ?? min, min);
          }
          items.push({
            id,
            kind: rule.kind,
            min,
            floor,
            max,
            content: content[id],
            current: scratch ? undefined : planned.current[id],
          });
        } else fixed += MODULES[id].height; // not measured yet: its registry height stands in
      }
      return { items, budget: zoneH - fixed - GEOMETRY.stackGap * (list.length - 1) };
    };
    // The decision always looks at the full stack (Session as its own panel; once folded, its last measured height stands in),
    // so it does not flip back and forth as the fold itself frees room.
    const all = build(ids, tabs);
    const short = canFold && shortfall(all.budget, all.items) > 0;
    if (short !== foldSession) setFoldSession(short);
    const { items, budget } = folded ? build(shownIds, true) : all;
    const next = planHeights({ budget, items, roomChanged: shrinkOk.current, order: SHRINK_ORDER });
    planned.current = next;
    if (scratch || !hover.current) setShown((prev) => (sameSizes(prev, next) ? prev : next));
  }, [idsKey, collapsedKey, zoneH, col, skinId, pitch, content, roomKey, tabs, partyRows, partyFollowing, view, foldSession, folded, canFold, fontPlan]);

  const release = () => {
    hover.current = false;
    setShown((prev) => (sameSizes(prev, planned.current) ? prev : planned.current));
  };
  return (
    <div
      ref={el}
      className="zone"
      data-zone={zone}
      style={{ gap: GEOMETRY.stackGap }}
      onPointerEnter={() => { hover.current = true; }}
      onPointerLeave={release}
    >
      {shownIds.map((id) => (
        <ModuleFrame
          key={id}
          title={id === "online" && views.length > 1 ? views.map((v) => (v === "session" ? "Session" : PANEL_VIEW_TITLES[v])).join(" | ") : undefined}
          id={id}
          zone={zone}
          collapsed={collapsed.includes(id)}
          size={SIZING[id] ? shown[id] : undefined}
          onContent={SIZING[id] ? onContent : undefined}
          animate={animate}
        >
          {render(id, id === "online" && views.length > 1 ? { views, view, setView: onChoose } : undefined)}
        </ModuleFrame>
      ))}
    </div>
  );
}

function sameSizes(a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): boolean {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
}
