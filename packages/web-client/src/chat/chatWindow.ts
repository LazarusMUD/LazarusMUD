/**
 * The desktop Chat window's place and size (SYS-platform-beta/client-chat-pane, owner s431: a floating window the player
 * moves, resizes and hides; the default at most a quarter of the screen). Saved per account in this browser, like the
 * layout (layout/saved.ts); the Settings switch that shows the pane at all is saved the same way.
 */
export interface ChatGeo {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Hidden with its Hide button: the Chat chip over the game text's corner shows it again. */
  hidden: boolean;
  /**
   * The default place, never moved or resized by the player: it follows the browser's size and the game text's corner
   * (SYS-platform-beta/chat-pane-default-place, s434), so a default set while the browser was narrow does not stay put.
   */
  auto?: boolean;
}

export const CHAT_MIN = { w: 280, h: 170 } as const;
/** The default size: at most half the width and half the height, so at most a quarter of the screen. */
export const CHAT_DEFAULT = { w: 460, h: 300 } as const;
/** Kept this far inside the window's edges. */
const EDGE = 4;

export function defaultSize(vw: number, vh: number): { w: number; h: number } {
  return { w: Math.max(Math.min(CHAT_MIN.w, vw), Math.min(CHAT_DEFAULT.w, Math.floor(vw / 2))), h: Math.max(Math.min(CHAT_MIN.h, vh), Math.min(CHAT_DEFAULT.h, Math.floor(vh / 2))) };
}

/**
 * The default place: the lower right corner of `box` (the terminal's rectangle), inset a little; the window's bottom right
 * when there is no box.
 */
export function defaultGeo(vw: number, vh: number, box?: { right: number; bottom: number } | null): ChatGeo {
  const { w, h } = defaultSize(vw, vh);
  const right = box ? box.right - 18 : vw - 16;
  const bottom = box ? box.bottom - 12 : vh - 16;
  return clampGeo({ x: right - w, y: bottom - h, w, h, hidden: false }, vw, vh);
}

/** Inside the window: the size within the minimum and the window, the whole window on screen. */
export function clampGeo(g: ChatGeo, vw: number, vh: number): ChatGeo {
  const w = Math.round(Math.max(Math.min(CHAT_MIN.w, vw - 2 * EDGE), Math.min(g.w, vw - 2 * EDGE)));
  const h = Math.round(Math.max(Math.min(CHAT_MIN.h, vh - 2 * EDGE), Math.min(g.h, vh - 2 * EDGE)));
  const x = Math.round(Math.max(EDGE, Math.min(g.x, vw - w - EDGE)));
  const y = Math.round(Math.max(EDGE, Math.min(g.y, vh - h - EDGE)));
  return { x, y, w, h, hidden: g.hidden };
}

/**
 * Where the window shows in a viewport: the player's place (`geo`, the one saved), clamped on screen. A view, never a new
 * place: a smaller browser window pulls it in, and the player's own place returns when the window grows again (live pass
 * s432: a resize to phone width and back had left it in the lower left, over the side panels). An `auto` place (never moved)
 * is the default for this viewport and `box` (the game text's rectangle) every time.
 */
export function shownGeo(geo: ChatGeo, vw: number, vh: number, box?: { right: number; bottom: number } | null): ChatGeo {
  if (geo.auto) return { ...defaultGeo(vw, vh, box), hidden: geo.hidden };
  return clampGeo(geo, vw, vh);
}

export const chatGeoKey = (account: string) => `lazarusmud.chat-window.${account}`;
export const chatShownKey = (account: string) => `lazarusmud.chat-shown.${account}`;

export function loadGeo(account: string | null, storage: () => Storage = () => localStorage): ChatGeo | null {
  if (!account) return null;
  try {
    const v = JSON.parse(storage().getItem(chatGeoKey(account)) ?? "null") as Partial<ChatGeo> | null;
    if (!v || ![v.x, v.y, v.w, v.h].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
    return { x: v.x!, y: v.y!, w: v.w!, h: v.h!, hidden: v.hidden === true, ...(v.auto === true ? { auto: true } : {}) };
  } catch {
    return null;
  }
}

export function saveGeo(account: string | null, g: ChatGeo, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(chatGeoKey(account), JSON.stringify(g));
  } catch {
    // Private mode or blocked site data: the window keeps its place for this page.
  }
}

/** Settings → Show Chat: on unless the player turned it off. */
export function loadChatShown(account: string | null, storage: () => Storage = () => localStorage): boolean {
  if (!account) return true;
  try {
    return storage().getItem(chatShownKey(account)) !== "off";
  } catch {
    return true;
  }
}

export function saveChatShown(account: string | null, shown: boolean, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(chatShownKey(account), shown ? "on" : "off");
  } catch {
    // As above.
  }
}
