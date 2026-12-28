/**
 * The module registry and zone geometry (client-ui-spec §4). Plain data: placement belongs to
 * the layout, appearance to the skin (§1.4), so every size a skin might be tempted to change
 * lives here and is applied as an inline style or a grid track.
 */

export const ZONES = ["left", "right", "bottom"] as const;
export type Zone = (typeof ZONES)[number];

export const MODULE_IDS = [
  "character",
  "target",
  "online",
  "session",
  "party",
  "map",
  "exits",
  "here",
  "ground",
  "pad",
  "actions",
  "pack",
  "compass", // after Pack, so rule 4 (saved.ts) appends it at the bottom row's right end, as the default has it
  "debug",
] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

export interface ModuleMeta {
  id: ModuleId;
  title: string;
  /** Allowed zones (§4.2). */
  zones: readonly Zone[];
  /** Where the default layout puts it. */
  defaultZone: Zone;
  /** Frame height in a stack zone (px). A layout constant, never the content's height (§4.3). */
  height: number;
  /** Frame width in the bottom zone (px), or "flex" to take the remaining row. */
  width?: number | "flex";
  /** Takes the stack's leftover height (Here, owner s320). Its `height` is then the minimum. */
  stretch?: boolean;
  /** Body is square at the column width (the map, owner s320): frame = column + header. On a short stack it gives way
   *  down to its `height` before the stack scrolls. */
  square?: boolean;
  /** Its content must fit without scrolling in every skin (owner, 2026-10-11: character, pad). */
  noScroll?: boolean;
  /** Never offered by the layout editor; shown only with debug mode (§2). */
  debugOnly?: boolean;
  /** A phone module only (its `PHONE_PLACEMENT` tab): never in a desktop layout or the editor (ux-compass-merge). */
  phoneOnly?: boolean;
  /**
   * Shown only while the player is in a party (the Party panel): a solo stack keeps its §4.3 fit. Last in its stack, so its
   * coming and going moves no other module.
   */
  partyOnly?: boolean;
}

/**
 * Sizes measured from mockup v2 at 1280×780 (spec §4.3): each fits the module's largest content
 * in the most space-hungry skin across characters and states. `character`, `session`, `exits`, `compass` and `pad` never scroll.
 */
export const MODULES: Readonly<Record<ModuleId, ModuleMeta>> = {
  character: { id: "character", title: "Character", zones: ["left", "right"], defaultZone: "left", height: 208, noScroll: true },
  target: { id: "target", title: "Target", zones: ["left", "right"], defaultZone: "left", height: 92 },
  party: { id: "party", title: "Party", zones: ["left", "right"], defaultZone: "left", height: 140, partyOnly: true },
  online: { id: "online", title: "Online", zones: ["left", "right"], defaultZone: "left", height: 76 },
  session: { id: "session", title: "Session", zones: ["left", "right"], defaultZone: "left", height: 140, noScroll: true },
  map: { id: "map", title: "Map", zones: ["left", "right"], defaultZone: "right", height: 256, square: true },
  exits: { id: "exits", title: "Exits", zones: ["left", "right", "bottom"], defaultZone: "right", height: 84, width: 200, noScroll: true, phoneOnly: true },
  compass: { id: "compass", title: "Exits", zones: ["left", "right", "bottom"], defaultZone: "bottom", height: 160, width: 196, noScroll: true },
  here: { id: "here", title: "Here", zones: ["left", "right"], defaultZone: "right", height: 98 },
  ground: { id: "ground", title: "On the Ground", zones: ["left", "right"], defaultZone: "right", height: 78 },
  pad: { id: "pad", title: "Movement", zones: ["left", "right", "bottom"], defaultZone: "bottom", height: 160, width: 196, noScroll: true, phoneOnly: true },
  actions: { id: "actions", title: "Actions", zones: ["bottom"], defaultZone: "bottom", height: 156, width: "flex" },
  pack: { id: "pack", title: "Pack", zones: ["left", "right", "bottom"], defaultZone: "bottom", height: 132, width: 220 },
  debug: { id: "debug", title: "Stream Tap", zones: ["left", "right"], defaultZone: "left", height: 240, debugOnly: true },
};

/**
 * Content-sized side panels (owner s320/s321, client-layout-panel-minmax). A frame is as tall as its content, clamped
 * between `min` and `max` ROWS (converted with the skin's `rowPitch`, `skins/ids.ts`; a Party row is a member:
 * `partyRowExtra` taller); past the max the body scrolls. `content` panels never scroll, so take exactly their content.
 * Panels not listed (the square map, the pad, the debug tap) keep their registry `height`. The layout editor keeps registry heights.
 */
export interface SizeRule {
  kind: "fit" | "content";
  /** Rows (fit only). */
  min?: number;
  max?: number;
}
export const SIZING: Readonly<Partial<Record<ModuleId, SizeRule>>> = {
  character: { kind: "content" },
  session: { kind: "content" },
  exits: { kind: "content" },
  compass: { kind: "content" },
  target: { kind: "fit", min: 2, max: 5 }, // P28: 2 rows of target + the auto-combat note and a buff wait at its foot
  online: { kind: "fit", min: 2, max: 16 }, // client-who-list-expand: a long list scrolls inside the panel, with a search field (WHO_SEARCH_MIN)
  ground: { kind: "fit", min: 2, max: 8 },
  party: { kind: "fit", min: 1, max: 6 },
  here: { kind: "fit", min: 3, max: 8 }, // 3 text rows hold one avatar row (51px) in every skin; capped like Ground (classic-ui-pass f, owner s726)
  pack: { kind: "fit", min: 4, max: 12 },
  actions: { kind: "fit", min: 4, max: 12 },
};
/** When a column is too short, shrink these to their minimum, in this order, before the map gives way. */
export const SHRINK_ORDER: readonly ModuleId[] = ["online", "ground", "here", "party", "target", "pack", "actions"];
/**
 * A Party member row (compact, s528: name row, then the HP and mana bars with H/M beside them) is taller than a text row by
 * this much, per skin (`ROW_PITCH`). Measured by `e2e/layout.spec.ts` ("a Party member row is as tall as the plan assumes").
 */
export const PARTY_ROW_EXTRA: Readonly<Record<"ironbound" | "hud" | "ansi", number>> = { ironbound: 15, hud: 18, ansi: 22.2 };
/** The Party | Online (| Session) tab strip inside the shared panel: strip plus its gap, per skin (measured, same spec). */
export const PANEL_TABS_HEIGHT: Readonly<Record<"ironbound" | "hud" | "ansi", number>> = { ironbound: 26, hud: 26, ansi: 27 };
/** Frame chrome around a body's content: header, two borders, body padding (8 + 10). */
export const FRAME_CHROME = 30 + 2 + 18;

/** A frame's height for `rows` text rows at `pitch` px a row (row + 3px gap, so n rows = n * pitch - 3). */
export function rowsToFrame(rows: number, pitch: number): number {
  return Math.ceil(FRAME_CHROME + rows * pitch - 3);
}

export type ZoneLayout = Readonly<Record<Zone, readonly ModuleId[]>>;

/** The default layout (§4.2). The `debug` module is appended to the left stack in debug mode. */
export const DEFAULT_LAYOUT: ZoneLayout = {
  left: ["character", "target", "online", "session", "party"],
  right: ["map", "here", "ground"],
  // The Exits compass at the bottom row's right end, under the Map's column (owner s541, ux-compass-merge option C).
  bottom: ["actions", "pack", "compass"],
};

/** Fixed regions and gaps (§4.1, §4.3). */
export const GEOMETRY = {
  pad: 10,
  gap: 10,
  stackGap: 8,
  topBar: 44,
  commandLine: 44,
  bottomRow: 156,
  frameHeader: 30,
  /** Minimum width of the flexible bottom module. */
  flexMin: 320,
} as const;

/** The narrowest side column: 260px at ≥1280px wide, else 220px (§4.1). */
export function columnWidth(viewportWidth: number): number {
  return viewportWidth >= 1280 ? 260 : 220;
}

/**
 * The terminal box and the side columns (owner s320, client-layout-terminal-fit). The box wants 80 columns of text plus
 * `TERMINAL.padCols` of padding a side; the width left over widens the side columns up to `TERMINAL.columnMax`, and past
 * that the whole screen is capped at `maxWidth` and centred. A box too narrow for that first loses padding (down to
 * `minPad`), then the font shrinks to fit 80 columns (`Terminal.tsx`).
 */
export const TERMINAL = {
  textCols: 80,
  padCols: 3,
  /** xterm's scrollbar gutter beside the text (measured s319, host minus screen at 80 columns). */
  gutter: 16,
  /** The widest skin border, both sides (ansi: 4px double). */
  border: 8,
  minPad: 14,
  columnMax: 400,
} as const;

export interface DesktopWidths {
  /** Each side column, px. */
  col: number;
  /** The terminal's left and right padding, px. */
  termPadX: number;
  /** The whole screen's width cap, px, or null when the window is not wider than the layout wants. */
  maxWidth: number | null;
}

/**
 * Side columns, terminal padding and the screen cap for a window `viewportWidth` wide and a terminal font `fontSize` px
 * whose cells are `cellEm` of the font size wide (the skin's `xtermFont`).
 */
export function desktopWidths(viewportWidth: number, fontSize: number, cellEm: number): DesktopWidths {
  const t = TERMINAL;
  const cell = cellEm * fontSize;
  const text = t.textCols * cell + t.gutter + t.border;
  const pad = Math.round(t.padCols * cell);
  const room = viewportWidth - 2 * GEOMETRY.pad - 2 * GEOMETRY.gap;
  const min = columnWidth(viewportWidth);
  const col = Math.min(t.columnMax, Math.max(min, Math.floor((room - text - 2 * pad) / 2)));
  const box = room - 2 * col;
  const termPadX = Math.max(t.minPad, Math.min(pad, Math.floor((box - text) / 2)));
  const want = 2 * GEOMETRY.pad + 2 * GEOMETRY.gap + 2 * t.columnMax + Math.ceil(text) + 2 * pad;
  return { col, termPadX, maxWidth: col === t.columnMax && viewportWidth > want ? want : null };
}

/** The views of the shared tabbed panel (owner s528): Party and Online while in a party, Session when the column is short. */
export type PanelView = "party" | "online" | "session";
export const PANEL_VIEW_TITLES: Readonly<Record<PanelView, string>> = { party: "Party", online: "Online", session: "Session" };

/**
 * The party fold (owner s528, SYS-platform-beta/party-panel-layout-space): in a party, the Party panel lives inside the
 * Online panel as a tab beside Online. `zones` is an `effectiveLayout` (Party is present only in a party). When both
 * panels are in the layout, `party` leaves its stack and `tabs` names the views of the one that remains (`online`'s frame,
 * wherever the layout put it); otherwise nothing changes and `tabs` is null. Saved layouts need no migration: `party`
 * keeps its own place, which the layout editor still shows and still lets a player move or hide (hiding it ends the tabs).
 * Session joins as a third tab later, in the sizing pass (`SizedZone`), only when its stack is too short.
 */
export function foldParty(zones: ZoneLayout): { zones: ZoneLayout; tabs: readonly PanelView[] | null } {
  const has = (id: ModuleId) => ZONES.some((z) => zones[z].includes(id));
  if (!has("party") || !has("online")) return { zones, tabs: null };
  const strip = (ids: readonly ModuleId[]) => ids.filter((id) => id !== "party");
  return { zones: { left: strip(zones.left), right: strip(zones.right), bottom: strip(zones.bottom) }, tabs: ["party", "online"] };
}

/**
 * The view a panel shows: the player's pick if that tab exists, else Party (the default on joining a party), else the
 * Online/Session tab last picked on this device (`remembered`, owner s629: a folded Session reopens where it was left).
 */
export function resolveView(views: readonly PanelView[], chosen: PanelView | null, remembered: PanelView | null = null): PanelView {
  if (chosen && views.includes(chosen)) return chosen;
  if (views.includes("party")) return "party";
  return remembered && views.includes(remembered) ? remembered : views[0];
}

/**
 * The layout actually rendered: the debug module shows only in debug mode, where the layout
 * puts it, or at the end of the left stack; the Party panel only while in a party (`party`); a phone-only module never.
 */
export function effectiveLayout(layout: ZoneLayout, debug: boolean, party = false): ZoneLayout {
  const keep = (ids: readonly ModuleId[]) => ids.filter((id) => (debug || !MODULES[id].debugOnly) && (party || !MODULES[id].partyOnly) && !MODULES[id].phoneOnly);
  const out = { left: keep(layout.left), right: keep(layout.right), bottom: keep(layout.bottom) };
  if (debug && !ZONES.some((z) => out[z].includes("debug"))) out.left = [...out.left, "debug"];
  return out;
}
