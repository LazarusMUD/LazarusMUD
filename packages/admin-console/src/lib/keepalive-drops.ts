// Server > Activity & logs > Dropped connections: the game server's "dead link" drops (the keepalive found the page silent
// and closed the socket), read from the log lines the console already loads (SYS-platform-beta/console-keepalive-drop-list).
// A drop is a `socket_close` line with side `server:keepalive`. When the same account's page then reports the drop
// (`client_drop`, sent with its reconnect), the row also says whether the page was frozen and how long it was gone.

/** One keepalive drop, with the page's own report when it came. */
export interface KeepaliveDrop {
  at: number;
  account: string;
  player: string | null;
  /** How long the game server had last heard nothing from the browser, in ms (null = never). */
  silentMs: number | null;
  /** How long since the last reply to a server check, in ms (null = never). */
  pongMs: number | null;
  /** How long the connection had been up, in ms. */
  upMs: number | null;
  /** Logged by the edge while no game server was linked (edge-unlinked-drop-log): the character is not known. */
  unlinked?: boolean;
  /** The page's report, when the same account's page came back after the drop. */
  page?: { at: number; goneMs: number; frozenMs: number | null };
}

/** A page whose own timer last ran this long ago saw itself stopped. Under it, the page was running. */
export const FROZEN_AFTER_MS = 15_000; // cap: engineering page timer gap that means the page was frozen
/** A page report counts for a drop only when it came this soon after it (a later one is another visit). */
export const REPORT_WITHIN_MS = 6 * 60 * 60_000; // cap: engineering how soon after a drop a page report still counts

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The keepalive drops in the log text, newest first, at most `cap`. Lines that are not JSON, or not these events, are skipped. */
export function keepaliveDrops(text: string, cap = 50): KeepaliveDrop[] {
  const drops: KeepaliveDrop[] = [];
  const reports: { at: number; account: string; timerAgoMs: number | null }[] = [];
  for (const line of text.split("\n")) {
    if (!line.includes("socket_close") && !line.includes("client_drop")) continue;
    let r: Record<string, unknown>;
    try { r = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    if (!r || typeof r !== "object" || typeof r.time !== "string" || typeof r.account !== "string") continue;
    const at = Date.parse(r.time);
    if (Number.isNaN(at)) continue;
    if (r.event === "socket_close" && r.side === "server:keepalive") {
      drops.push({ at, account: r.account, player: typeof r.player === "string" ? r.player : null, silentMs: num(r.lastInboundAgoMs), pongMs: num(r.lastPongAgoMs), upMs: num(r.ageMs), ...(r.unlinked === true ? { unlinked: true } : {}) });
    } else if (r.event === "client_drop") reports.push({ at, account: r.account, timerAgoMs: num(r.timerAgoMs) });
  }
  drops.sort((a, b) => a.at - b.at);
  // each report belongs to the latest earlier drop of its account, and each drop takes the first such report
  for (const rep of reports.sort((a, b) => a.at - b.at)) {
    let mine: KeepaliveDrop | undefined;
    for (const d of drops) if (d.account === rep.account && d.at <= rep.at) mine = d;
    if (mine && !mine.page && rep.at - mine.at <= REPORT_WITHIN_MS) mine.page = { at: rep.at, goneMs: rep.at - mine.at, frozenMs: rep.timerAgoMs };
  }
  return drops.reverse().slice(0, cap);
}

/** "45 s", "1 min 20 s", "2 h 5 min": a length of time in plain words (null = "never"). */
export function span(ms: number | null): string {
  if (ms === null) return "never";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 60)} h`;
}

/** What the page's report says about the drop, in words. */
export function pageWords(d: KeepaliveDrop): { text: string; frozen: boolean | null } {
  if (!d.page) return { text: "The player's browser sent no report", frozen: null };
  const t = d.page.frozenMs;
  if (t === null) return { text: "The browser's report did not say", frozen: null };
  return t >= FROZEN_AFTER_MS ? { text: `Frozen: the browser had stopped running the game page for ${span(t)}, so the page could not answer`, frozen: true } : { text: "Running: the browser kept running the game page", frozen: false };
}
