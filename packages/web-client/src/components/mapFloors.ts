import { FLAT_VIEW, ISO_VIEW, type MapView } from "./mapProjection.js";

/**
 * The large map's view choice and floor stepper (`SYS-platform-beta/client-map-north-up`, `client-map-floor-stepper`, owner
 * s607). Pure logic, kept apart from the drawing so it is tested without a DOM.
 */

/** The two looks the large map offers: flat (the default, north up, one floor) and angled (isometric, the floors stacked). */
export type MapStyle = "flat" | "angled";

/** The browser-wide key the choice was first kept under (before it followed the account); read once as a fallback. */
export const MAP_STYLE_KEY = "lazarusmud.mapStyle";

/** The account's map look (SYS-platform-beta/client-map-style-server-sync, owner s627): `{v:1,style}` in the synced settings. */
export const mapStyleKey = (account: string) => `lazarusmud.mapStyle.${account}`;

const styleOf = (raw: unknown): MapStyle | null => (raw === "angled" || raw === "flat" ? raw : null);

/**
 * The style kept from the last visit: the account's copy, else the old browser-wide choice (so an existing choice carries
 * over and then syncs), else flat. Anything unknown or unreadable is flat. `read` takes a storage key.
 */
export function storedMapStyle(account: string | null = null, read: (key: string) => string | null = (k) => localStorage.getItem(k)): MapStyle {
  try {
    if (account) {
      const raw: unknown = JSON.parse(read(mapStyleKey(account)) ?? "null");
      const kept = raw && typeof raw === "object" ? styleOf((raw as { style?: unknown }).style) : null;
      if (kept) return kept;
    }
  } catch {
    // garbled account copy: fall through to the old key
  }
  try {
    return read(MAP_STYLE_KEY) === "angled" ? "angled" : "flat";
  } catch {
    return "flat";
  }
}

/** The value saved and synced for a style. */
export const mapStyleValue = (style: MapStyle) => ({ v: 1, style });

export function keepMapStyle(account: string | null, style: MapStyle, write: (key: string, value: string) => void = (k, v) => localStorage.setItem(k, v)): void {
  if (!account) return;
  try {
    write(mapStyleKey(account), JSON.stringify(mapStyleValue(style)));
  } catch {
    // A blocked store: the choice lasts this visit only.
  }
}

/** The view a style starts from. */
export const viewOf = (style: MapStyle): MapView => (style === "flat" ? FLAT_VIEW : ISO_VIEW);

/** The floor a flat map shows: the one stepped to by hand, else the player's own (the map follows the player). */
export const shownFloor = (picked: number | null, hereZ: number): number => picked ?? hereZ;

/** Whether "Back to Me" is offered: the map was stepped by hand onto a floor other than the player's. */
export const offersBack = (picked: number | null, hereZ: number): boolean => picked !== null && picked !== hereZ;

/**
 * The floor a step lands on: the next one up (+1) or down (-1) among `floors`, or undefined at the end. Landing on the
 * player's own floor goes back to following (null).
 */
export function stepFloor(floors: readonly number[], shown: number, dir: 1 | -1, hereZ: number): number | null | undefined {
  const next = dir === 1 ? Math.min(...floors.filter((z) => z > shown)) : Math.max(...floors.filter((z) => z < shown));
  if (!Number.isFinite(next)) return undefined;
  return next === hereZ ? null : next;
}

/**
 * A floor's name on the stepper, counted from the player's floor (owner s629, client-map-floor-names: the layout's z has no
 * true ground, so "Floor 0" could name a cellar): "Your Floor", "1 Up", "2 Down".
 */
export const floorLabel = (z: number, hereZ: number): string => {
  const d = z - hereZ;
  return d === 0 ? "Your Floor" : d > 0 ? `${d} Up` : `${-d} Down`;
};

/**
 * The floors the stepper may visit: those with a room the map may show, within `radius` cells of the view's centre, always
 * with the player's own. Never a floor of rooms the map hides (an unfound secret) or that lie far off.
 */
export function floorsAround(
  floors: ReadonlyMap<number, readonly { key: string; x: number; y: number }[]>,
  centre: { x: number; y: number },
  radius: number,
  hereZ: number,
  roomShown?: (key: string) => boolean,
): number[] {
  const out = new Set<number>([hereZ]);
  for (const [z, nodes] of floors) {
    if (nodes.some((n) => Math.abs(n.x - centre.x) <= radius && Math.abs(n.y - centre.y) <= radius && (!roomShown || roomShown(n.key)))) out.add(z);
  }
  return [...out].sort((a, b) => a - b);
}
