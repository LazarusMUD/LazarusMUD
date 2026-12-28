/**
 * SYS-platform-beta/web-client-embedded-play (editor-experience §17.3): the client as the editor sandbox's play page.
 *
 * Core serves the built client under `<mount>/play/` in an opaque origin (CSP `sandbox allow-scripts`, no
 * `allow-same-origin`) and writes one `<meta name="lazarus-play" content="{json}">` into the page:
 *   { "ws": "<the play socket, absolute or relative to the page>", "ticket": "<single-use resume token>", "name": "<sandbox character>", "label"?: "<marker text>", "data"?: "data/<key>/" }
 * The client resumes on that socket with the ticket as its token (the existing `resume` message; no new protocol), keeps every
 * setting in memory (an opaque origin has no storage: each access throws), and shows no account screens. A page with no such
 * meta is the ordinary game client: nothing here changes it.
 */

export const PLAY_META = "lazarus-play";

export interface EmbeddedPlay {
  /** The play socket (`<mount>/play/ws`), absolute: core may write it relative, and the reader resolves it (`playSocket`). */
  ws: string;
  /** Single use, short-lived (core's limits): spent by the first resume; the server's reply carries the next token. */
  ticket: string;
  /** The sandbox character's first name (core's sandbox gives it); the resume names it, core's bridge checks only the ticket. */
  name: string;
  /** The sandbox marker's text: the draft's name, which core leaves out when blank; absent = the default marker. */
  label?: string;
  /**
   * The folder of the draft's map files (`nav.json`, `rooms-layout.json`, `plates/`), absolute: core writes it relative to the
   * page (editor-sandbox-play-map-data). Absent while the sandbox is stopped: the page then has no map.
   */
  data?: string;
}

/** The play meta's `data` folder as an absolute http(s) URL ending in `/`, or null (absent, another scheme, no page URL). */
export function playData(data: unknown, pageUrl: string | undefined): string | null {
  if (typeof data !== "string" || data.length === 0 || !pageUrl) return null;
  try {
    const u = new URL(data, pageUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const href = u.toString();
    return href.endsWith("/") ? href : `${href}/`;
  } catch {
    return null;
  }
}

/**
 * The play socket as an absolute ws/wss URL. Core writes `ws` relative to the play page (editor-sandbox-play-meta) so it holds
 * behind any proxy; an absolute ws:/wss: address is taken as is. A relative one resolves against the page URL with the page's
 * scheme mapped (http -> ws, https -> wss). Anything else (another scheme, no page URL to resolve against) is null.
 */
export function playSocket(ws: string, pageUrl: string | undefined): string | null {
  if (/^wss?:\/\//i.test(ws)) return ws;
  if (/^[a-z][a-z0-9+.-]*:/i.test(ws) || !pageUrl) return null;
  try {
    const u = new URL(ws, pageUrl);
    if (u.protocol === "http:") u.protocol = "ws:";
    else if (u.protocol === "https:") u.protocol = "wss:";
    else return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** The play meta's fields, or null when the page has none or it is malformed (then the page is the ordinary client). */
export function readEmbedded(doc: Pick<Document, "querySelector"> | undefined, pageUrl?: string): EmbeddedPlay | null {
  try {
    const raw = doc?.querySelector(`meta[name="${PLAY_META}"]`)?.getAttribute("content");
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<EmbeddedPlay> | null;
    if (!v || typeof v.ws !== "string" || v.ws.length === 0) return null;
    const ws = playSocket(v.ws, pageUrl);
    if (!ws) return null;
    if (typeof v.ticket !== "string" || v.ticket.length === 0) return null;
    if (typeof v.name !== "string" || v.name.length === 0) return null;
    const data = playData(v.data, pageUrl);
    return { ws, ticket: v.ticket, name: v.name, ...(typeof v.label === "string" && v.label.trim() ? { label: v.label.trim() } : {}), ...(data ? { data } : {}) };
  } catch {
    return null;
  }
}

/** This page's play meta, read once at load (module scripts run after the document is parsed). */
export const EMBEDDED: EmbeddedPlay | null =
  typeof document === "undefined" ? null : readEmbedded(document, typeof location === "undefined" ? undefined : location.href);

/** A `Storage` that lives only in this page's memory: the play page's settings last until it closes. */
export class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(String(key), String(value));
  }
}

/**
 * Puts in-memory `localStorage` and `sessionStorage` on the window, so every reader in the client works unchanged (an opaque
 * origin's own throw a SecurityError on access). Returns whether both are in place.
 */
export function installMemoryStorage(win: Window): boolean {
  let ok = true;
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      Object.defineProperty(win, name, { value: new MemoryStorage(), configurable: true, writable: false });
    } catch {
      ok = false;
    }
  }
  return ok;
}

/** The stored token's expiry for a ticket: the client only needs it to outlast the first resume (the server's own expiry rules). */
// cap: source mmud/docs/ideas/editor-experience.md §17.3 core's ticket lives 60 s
export const TICKET_LIFE_MS = 60_000;

/** The tab state a ticket sign-in starts from: the ticket as the stored session token, and the account signed in. */
export function seedTicket(play: EmbeddedPlay, storage: Storage, now: number): void {
  storage.setItem("session", JSON.stringify({ token: play.ticket, expiresAt: now + TICKET_LIFE_MS }));
  storage.setItem("username", play.name);
  storage.setItem("authMode", "login");
}

/** The message the play page's Reload posts to the editor's Sandbox panel (editor-experience §17.3; editor `Sandbox.tsx` `isPlayReload`). */
export const PLAY_RELOAD = { type: "lazarus-play", ask: "reload" } as const;

/**
 * SYS-platform-beta/editor-sandbox-play-ended: Reload on the Play Ended card. Framed in the editor, the page cannot fetch itself
 * again (from an opaque origin the request is cross-site, so the editor's sign-in is not sent): it asks the panel, which mounts the
 * frame afresh with a new ticket. The message carries no secret, and `"*"` because the editor's origin is not the page's to know.
 * Opened in its own tab (not framed), the page reloads itself.
 */
export function playReload(win: Pick<Window, "parent" | "location">): void {
  if (win.parent && win.parent !== win) win.parent.postMessage(PLAY_RELOAD, "*");
  else win.location.reload();
}

/** Reload this page: through the editor's panel on the play page (`playReload`), else the browser's own reload. */
export function reloadPage(): void {
  if (EMBEDDED) playReload(window);
  else location.reload();
}
