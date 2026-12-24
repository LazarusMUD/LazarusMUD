/**
 * SYS-platform-beta/v15-verb-ring (W1, owner s699 AB6): the verbs a name's ring offers. Every verb is a line the player could
 * type, sent as typed, so whatever the game answers (the result, a refusal, the "which one" list) is the game's own text in the
 * terminal; the ring never decides for the game. Lines (engine commands, each the DLL's own verb):
 * - Look: `look <name>` (the Here panel's A8 line, room.tsx `lookLine`).
 * - Attack: `a <name>` (the Here panel's monster button line; on a player the game's own PvP rules answer).
 * - Give: `give <item> to <name>` (give.ts: the word after the item starts "to"); the ring lists carried items, as the Pack's Give.
 * - Invite to Party: `invite <name>` (party.ts INVITE, the party branch).
 * - Invite to Gang: the gang branch of INVITE (gang.ts `inviteMember`), offered only while `who` shows the player a gang.
 * Invites are for players only (INVITE's mask 0x82 finds players only).
 *
 * SYS-platform-beta/v15-verb-ring-map-room (owner s727 option a, narrowed by main): a room on the full map gets client actions,
 * no game line (no verb fakes "look" at a far room): Travel Here on every room but the player's own (the map's Go), and Pin only
 * where the room is a Travel catalogue place (the Travel list's pin). Add to a loop is parked until a loop can take a place.
 *
 * SYS-platform-beta/mudplay-name-verbs-ring (owner s772 pick 2, "reuse the ring"): an item the room's "You notice" line showed
 * gets Look (`look <name>`, the On the Ground button's line) and Get (`get <name>`, the line Pick Up All sends per item).
 */
import { clientLine } from "@lazarus/automation/automation/worldCommand";

export type RingTargetKind = "player" | "monster" | "item" | "room";

/** A Travel catalogue place a map room belongs to (the one its Pin pins). */
export interface RingPlace {
  id: string;
  name: string;
  pinned: boolean;
}

export type RingTarget =
  | {
    kind: "player" | "monster" | "item";
    /** The name as the game takes it after a verb (a player's first name, a monster's or ground item's whole name). */
    name: string;
  }
  | {
    kind: "room";
    /** The room's name, as the map shows it. */
    name: string;
    /** The map's room key. */
    key: string;
    /** The player stands in it: nothing to travel to. */
    here: boolean;
    /** The catalogue place it belongs to, if any (null: a plain room, no Pin). */
    place: RingPlace | null;
    /** Why Travel Here can't start now (no route, travel busy); undefined when it can. */
    travelBlocked?: string;
    /** Save This Place: true, or why the room can't be saved; absent where nothing can be saved. */
    save?: true | string;
  };

export type RingVerbId = "help" | "helpclear" | "look" | "telepath" | "attack" | "give" | "get" | "party" | "gang" | "travel" | "save" | "pin";

/** One verb: a line it sends, (Give) a step that lists carried items, or (a map room) a client action the opener runs. */
export interface RingVerb {
  id: RingVerbId;
  label: string;
  /** The typed line; absent for Give, whose line needs the item first (`giveLine`), and for a room's actions. */
  line?: string;
  /** Put on the command line unsent (Telepath's `/Name `), so the player finishes the line and sends it. */
  write?: string;
  /** A client action (a map room's): the opener's `act` runs it. */
  action?: true;
  /** Shown but not pressable, with this reason as its title. */
  disabled?: string;
}

export const ringLookLine = (name: string): string => `look ${name}`;
export const ringAttackLine = (name: string): string => clientLine(`a ${name}`);
export const ringGiveLine = (item: string, name: string): string => `give ${item} to ${name}`;
export const ringGetLine = (name: string): string => `get ${name}`;
export const ringPartyLine = (name: string): string => `invite ${name}`;
export const ringGangLine = (name: string): string => `invite member ${name}`;
/** Telepath (vellum-party-card-ring, owner s820): the `/<name> ` start of a telepath line, written unsent (the Party cards' CardDo). */
export const ringTelepathLine = (name: string): string => `/${name} `;

/**
 * The ring's verbs for a target, in ring order (clockwise from the top). `inGang`: the player's own `who` shows a gang.
 * `help` (v15-help-target, owner s732): the player is a party member who can be the Help Target ("set"), or already is
 * ("clear"); absent: not in the party, no Help Target verb. A client action: no line is sent.
 * `member` (vellum-party-card-ring, owner s820 via main): the player is in your party, so no Attack and no invites.
 * Telepath (`/Name ` written unsent) is on every player's ring.
 */
export function ringVerbs(target: RingTarget, opts: { inGang: boolean; help?: "set" | "clear"; member?: boolean }): RingVerb[] {
  if (target.kind === "room") return roomVerbs(target);
  const n = target.name;
  if (target.kind === "item") return [{ id: "look", label: "Look", line: ringLookLine(n) }, { id: "get", label: "Get", line: ringGetLine(n) }];
  const player = target.kind === "player";
  const verbs: RingVerb[] = [{ id: "look", label: "Look", line: ringLookLine(n) }];
  if (player) verbs.push({ id: "telepath", label: "Telepath", write: ringTelepathLine(n) });
  if (!(player && opts.member)) verbs.push({ id: "attack", label: "Attack", line: ringAttackLine(n) });
  verbs.push({ id: "give", label: "Give" });
  if (player) {
    if (opts.help === "set") verbs.push({ id: "help", label: "Help Target", action: true });
    if (opts.help === "clear") verbs.push({ id: "helpclear", label: "Clear Help Target", action: true });
    if (!opts.member) {
      verbs.push({ id: "party", label: "Invite to Party", line: ringPartyLine(n) });
      if (opts.inGang) verbs.push({ id: "gang", label: "Invite to Gang", line: ringGangLine(n) });
    }
  }
  return verbs;
}

/** A map room's ring: Travel Here (not on the player's own room), Save This Place, then Pin / Unpin on a catalogue place. */
function roomVerbs(t: Extract<RingTarget, { kind: "room" }>): RingVerb[] {
  const verbs: RingVerb[] = [];
  if (!t.here) verbs.push({ id: "travel", label: "Travel Here", action: true, ...(t.travelBlocked ? { disabled: t.travelBlocked } : {}) });
  if (t.save) verbs.push({ id: "save", label: "Save This Place", action: true, ...(t.save === true ? {} : { disabled: t.save }) });
  if (t.place) verbs.push({ id: "pin", label: t.place.pinned ? "Unpin" : "Pin", action: true });
  return verbs;
}

/**
 * Where each of `count` verbs sits around the ring's centre, as an offset in px: evenly spaced, the first straight up,
 * clockwise. `radius` grows on the phone so 44 px targets don't touch.
 */
export function ringOffsets(count: number, radius: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / count;
    out.push({ x: Math.round(Math.cos(a) * radius), y: Math.round(Math.sin(a) * radius) });
  }
  return out;
}

/**
 * The ring's centre, moved in so the whole ring stays `gutter` px inside the viewport. `reach` = how far it spreads from the
 * centre each way (side pills grow outward, so it is wider than it is tall).
 */
export function ringCentre(
  x: number, y: number, reach: { x: number; y: number }, vw: number, vh: number, gutter = 8,
): { x: number; y: number } {
  const clamp = (v: number, r: number, size: number) => Math.min(Math.max(v, r + gutter), Math.max(r + gutter, size - r - gutter));
  return { x: Math.round(clamp(x, reach.x, vw)), y: Math.round(clamp(y, reach.y, vh)) };
}

/** Which way a pill grows from its point: right of centre grows right, left grows left, top and bottom stay centred. */
export const pillSide = (dx: number): "left" | "right" | "mid" => (Math.abs(dx) < 4 ? "mid" : dx > 0 ? "right" : "left");

/**
 * How the verbs are laid out round a name (owner s720: "a different shape/arrangement might be better... a wheel"; owner picked the
 * fan, s720 B, edge look approved s721 "Approve as built"; phone keeps the sheet, s721).
 * ring: today's, evenly round the name. arc: fanned on a half circle on the roomier side of the name (the idea of a fan-out
 * wheel, as in the owner's other project), extra verbs folded behind one spoke that opens a tray. stack: a column of keys
 * beside the name, like a menu.
 */
export type RingShape = "ring" | "arc" | "stack";

/** The shape players get on wider screens (owner s720 pick B; phone keeps the sheet). Fixture `ringshape=` draws the others. */
export const RING_SHAPE: RingShape = "arc";

/** Verbs folded behind one spoke on the arc: the two invites, under "Invite", which opens them as a tray. */
export const ARC_FOLDED: readonly RingVerbId[] = ["party", "gang"];

export type ArcSide = "left" | "right" | "up" | "down";

/**
 * Where each of `count` spokes sits on a half circle round the name, fanned toward `side` (left: from up round to down; right:
 * the mirror; down: from left round to right below the name; up: the same above it), each in the middle of its share.
 */
export function arcOffsets(count: number, radius: number, side: ArcSide): { x: number; y: number }[] {
  const from = side === "down" ? 180 : side === "up" ? 0 : 90;
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const deg = from + (180 * (i + 0.5)) / count;
    const a = (deg * Math.PI) / 180;
    const x = Math.cos(a) * radius;
    // Up runs right to left from 0 degrees; flip it so every fan reads left to right / top to bottom.
    out.push({ x: Math.round(side === "right" ? -x : side === "up" ? -x : x), y: Math.round(-Math.sin(a) * radius) });
  }
  return out;
}

/**
 * The fan's radius for a name: the default, or wider when the name pill would run under the spokes (a map room's name, such as
 * a long street, is much longer than a player's). Side spokes start 12 px inside their point (verbRing.css side-left/right), so
 * the point sits past half the name's width (about 8 px a character at the name's weight) plus a gap.
 */
export function arcRadius(name: string, base: number): number {
  return Math.max(base, Math.ceil(name.length * 4) + 24);
}

/**
 * The fan opens where there is room: below the name near the top of the screen, above it near the bottom, otherwise
 * toward the wider side. `reach` = how far the fan spreads from the name.
 */
export function arcSide(x: number, y: number, vw: number, vh: number, reach: number): ArcSide {
  if (y < reach) return "down";
  if (y > vh - reach) return "up";
  return x > vw / 2 ? "left" : "right";
}

/**
 * The ring target for a tapped map room (v15-verb-ring-map-room). `place`: the first Travel catalogue place whose rooms hold the
 * key (the Travel list's own rows, so Pin pins what Travel lists); none when pins can't be kept yet (no character name).
 */
export function mapRoomTarget(room: { key: string; name: string; here: boolean; travelBlocked?: string; save?: true | string }, travel: {
  destinations: readonly { id: string; name: string; rooms: readonly string[] }[];
  pins: readonly { kind: string; id: string }[];
  canPin: boolean;
} | null): Extract<RingTarget, { kind: "room" }> {
  const d = travel?.canPin ? travel.destinations.find((x) => x.rooms.includes(room.key)) : undefined;
  const place = d ? { id: d.id, name: d.name, pinned: travel!.pins.some((p) => p.kind === "destination" && p.id === d.id) } : null;
  return { kind: "room", name: room.name, key: room.key, here: room.here, place, ...(room.travelBlocked ? { travelBlocked: room.travelBlocked } : {}), ...(room.save ? { save: room.save } : {}) };
}
