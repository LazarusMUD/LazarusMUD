/**
 * The death history (SYS-platform-beta/death-history; engine `net/protocol.ts` `deathsQuery` / `deaths`): the deaths this
 * character survived, newest first. Asked only when the Deaths section is opened.
 */
export interface DeathEntry {
  /** Epoch milliseconds. */
  at: number;
  /** What killed the character, as the terminal named it ("Unknown" when nothing did). */
  cause: string;
  /** The room's name; null when the terminal never showed it (dark room, blind). */
  roomName: string | null;
  level: number;
}

export interface DeathsQuery {
  type: "deathsQuery";
}

/** The deaths of a `deaths` message; a malformed entry is left out. */
export function parseDeaths(raw: unknown): DeathEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: DeathEntry[] = [];
  for (const r of raw) {
    if (typeof r?.at !== "number" || typeof r?.cause !== "string" || (typeof r?.roomName !== "string" && r?.roomName !== null)) continue;
    out.push({ at: r.at, cause: r.cause, roomName: r.roomName ?? null, level: typeof r.level === "number" ? r.level : 0 });
  }
  return out;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "just now", "5 min ago", "3 h ago", "2 d ago", then a short date ("12 Nov"). */
export function whenText(at: number, now: number): string {
  const age = Math.max(0, now - at);
  if (age < MINUTE) return "just now";
  if (age < HOUR) return `${Math.floor(age / MINUTE)} min ago`;
  if (age < DAY) return `${Math.floor(age / HOUR)} h ago`;
  if (age < 14 * DAY) return `${Math.floor(age / DAY)} d ago`;
  const d = new Date(at);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
