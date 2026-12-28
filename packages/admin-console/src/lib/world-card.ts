// Game › Game Options, World card (SYS-platform-beta/editor-world-card-console): the words for the installed world's anchors
// and map rule, from GET /api/world (engine admin/worldCard.ts). Read only: a world's author sets these in the world's data.
import { arrOf, either, isBool, isNum, isStr, lit, nul, opt, shape, type Guard } from "./reply";

export type AnchorKey = "startRoom" | "recallRoom" | "evilRecallRoom" | "deathDropRoom" | "tournamentStartRoom";
export interface WorldCardAnchor { key: AnchorKey; room: { map: number; room: number; name: string | null } | null; own: boolean }
export interface WorldCardData {
  configured: true;
  source: "store" | "folder";
  hasFile: boolean;
  anchors: WorldCardAnchor[];
  maps: { maxMap: number; disabled: number[]; ownRule: boolean };
  error?: string;
}
const isAnchorKey: Guard<AnchorKey> = lit("startRoom", "recallRoom", "evilRecallRoom", "deathDropRoom", "tournamentStartRoom");
const isWorldCardData: Guard<WorldCardData> = shape({
  configured: lit(true), source: lit("store", "folder"), hasFile: isBool,
  anchors: arrOf(shape({ key: isAnchorKey, room: nul(shape({ map: isNum, room: isNum, name: nul(isStr) })), own: isBool })),
  maps: shape({ ownRule: isBool, maxMap: isNum, disabled: arrOf(isNum) }), error: opt(isStr),
});
/** `/api/world`: the card, or `{configured: false}` when the server has no world to read. */
export const isWorldCardReply: Guard<WorldCardData | { configured: false }> = either(isWorldCardData, shape({ configured: lit(false) }));

export const ANCHOR_LABELS: Record<AnchorKey, string> = {
  startRoom: "New Characters Start in",
  recallRoom: "Good and Neutral Characters Return to",
  evilRecallRoom: "Evil Characters Return to",
  deathDropRoom: "Items Left After a Death Go to",
  tournamentStartRoom: "Tournament Play Starts in",
};

/** One fact line: the label, the words, and whether it needs the sysop's eye (a room the world lacks). */
export interface WorldFact { label: string; value: string; note?: string; warn?: boolean }

export function roomWords(a: WorldCardAnchor): Pick<WorldFact, "value" | "warn"> {
  if (!a.room) return { value: "No room set" };
  const where = `map ${a.room.map}, room ${a.room.room}`;
  return a.room.name ? { value: `${a.room.name} (${where})` } : { value: `No such room (${where})`, warn: true };
}

/** "1 to 18, except 4 and 13"; "Map 1 only". */
export function mapsWords(m: WorldCardData["maps"]): string {
  const range = m.maxMap === 1 ? "Map 1 only" : `Maps 1 to ${m.maxMap}`;
  const off = m.disabled.filter((n) => n >= 1 && n <= m.maxMap).sort((a, b) => a - b);
  if (!off.length) return range;
  const list = off.length === 1 ? String(off[0]) : `${off.slice(0, -1).join(", ")} and ${off[off.length - 1]}`;
  return `${range}, except ${list}`;
}

const DEFAULT_NOTE = "The default room: this world does not set one";

export function worldFacts(c: WorldCardData): WorldFact[] {
  const facts: WorldFact[] = c.anchors.map((a) => ({ label: ANCHOR_LABELS[a.key], ...roomWords(a), ...(c.hasFile && !a.own ? { note: DEFAULT_NOTE } : {}) }));
  facts.push({ label: "Maps Players Can Reach", value: mapsWords(c.maps), ...(c.hasFile && !c.maps.ownRule ? { note: "The default rule: this world does not set one" } : {}) });
  return facts;
}

/** The line under the facts: where they were read, and whether the world sets them at all. */
export function worldSourceLine(c: WorldCardData): string {
  const from = c.source === "store" ? "Read from the live world, the one the game server is running." : "Read from the game data folder.";
  return c.hasFile ? from : `${from} This world sets none of these, so it uses the game's default rooms.`;
}
