import { parseServerMessage } from "@lazarus/protocol/serverMessage";
// SYS-platform-beta/ws-resume-replay-gap (engine net/session.ts `numbered`): the server numbers a character's game text in a
// stream. The page keeps the last number it showed and sends it back on a resume, and the server replays what the dead link lost.

/** The stream this page is in and the last numbered frame it showed (protocol `ReplayPoint`). */
export interface ReplayPoint {
  stream: string;
  seq: number;
}

const SEQ_LEAD = '{"seq":';
const STREAM_LEAD = '{"type":"stream"';

/**
 * Notes one raw frame. A numbered frame (it leads with `{"seq":N,`, read without parsing the rest) moves the count on. A
 * `stream` frame for another stream starts counting there, at its `seq`; one for this page's stream leaves the count as it is,
 * since any replay follows it. Returns the point to keep.
 */
export function trackReplayPoint(point: ReplayPoint | null, text: string): ReplayPoint | null {
  if (text.startsWith(SEQ_LEAD)) {
    const n = parseInt(text.slice(SEQ_LEAD.length), 10);
    if (point && Number.isSafeInteger(n) && n > point.seq) point.seq = n;
    return point;
  }
  if (!text.startsWith(STREAM_LEAD)) return point;
  const msg = parseServerMessage(text);
  if (msg?.type !== "stream" || typeof msg.id !== "string" || typeof msg.seq !== "number") return point;
  return point?.stream === msg.id ? point : { stream: msg.id, seq: msg.seq };
}

// SYS-platform-beta/client-enter-after-silent-cut-refused (main s697): Leave the Realm off a link that died silently (no close
// reached the server, so it still holds that session as live) keeps the link's point for this tab. The next Enter sends it, as
// the drop's resume would: the server sees its own stream and takes the session over (the same character, room and fight).
export const LEFT_POINT_KEY = "mmud.leftPoint";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function tabStore(): Store | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

type Slot = number | undefined;
const slotKey = (slot: Slot): string => (slot === undefined ? "new" : String(slot));
const isPoint = (p: Partial<ReplayPoint> | null | undefined): p is ReplayPoint => !!p && typeof p.stream === "string" && typeof p.seq === "number";

/** The kept points, by the slot each link was playing (an older page's single point, or a damaged entry, reads as none). */
function readLeft(s: Store): Record<string, ReplayPoint> {
  const out: Record<string, ReplayPoint> = {};
  const raw = s.getItem(LEFT_POINT_KEY);
  const all = raw ? (JSON.parse(raw) as Record<string, Partial<ReplayPoint>>) : null;
  if (all && typeof all === "object") for (const [k, p] of Object.entries(all)) if (isPoint(p)) out[k] = { stream: p.stream, seq: p.seq };
  return out;
}

/**
 * The page leaves the game link of the character in `slot`: kept only when it was not signed in (dead) at the leave. A
 * signed-in link closes cleanly. One point per slot: several characters are open in one tab, and one point for the tab was
 * taken by whichever character entered next (SYS-platform-beta/wrong-character-sweep).
 */
export function keepLeftPoint(point: ReplayPoint | null, signedIn: boolean, slot: Slot, s: Store | null = tabStore()): void {
  if (!point || signedIn || !s) return;
  try {
    let all: Record<string, ReplayPoint> = {};
    try { all = readLeft(s); } catch { /* a damaged entry is replaced */ }
    s.setItem(LEFT_POINT_KEY, JSON.stringify({ ...all, [slotKey(slot)]: point }));
  } catch { /* storage off: the Enter waits the server's probe instead */ }
}

/** An Enter of `slot` with no point of its own: that slot's left link's point, once. */
export function takeLeftPoint(slot: Slot, s: Store | null = tabStore()): ReplayPoint | null {
  if (!s) return null;
  try {
    const all = readLeft(s);
    const point = all[slotKey(slot)] ?? null;
    delete all[slotKey(slot)];
    if (Object.keys(all).length > 0) s.setItem(LEFT_POINT_KEY, JSON.stringify(all));
    else s.removeItem(LEFT_POINT_KEY);
    return point;
  } catch {
    try { s.removeItem(LEFT_POINT_KEY); } catch { /* storage off */ }
    return null;
  }
}
