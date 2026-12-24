/**
 * The player's saved layout (client-ui-spec §7.2) and the edits the layout editor makes to it (§7.1).
 * `zones` holds the placed modules in order; a hidden module is in `hidden` and no zone. The debug module
 * is never saved: `effectiveLayout` places it in debug mode.
 */
import { DEFAULT_LAYOUT, MODULES, MODULE_IDS, ZONES, type ModuleId, type Zone, type ZoneLayout } from "./registry.js";

export interface SavedLayout {
  version: 1;
  zones: ZoneLayout;
  collapsed: readonly ModuleId[];
  hidden: readonly ModuleId[];
}

export const DEFAULT_SAVED: SavedLayout = { version: 1, zones: DEFAULT_LAYOUT, collapsed: [], hidden: [] };

/** The modules a layout can hold: every registry module except the debug-only and phone-only ones. */
const EDITABLE = MODULE_IDS.filter((id) => !MODULES[id].debugOnly && !MODULES[id].phoneOnly);
const isEditable = (id: unknown): id is ModuleId => (EDITABLE as readonly unknown[]).includes(id);

/** The default layout before the Exits compass (s541). */
const OLD_DEFAULT: Readonly<Record<Zone, readonly string[]>> = {
  left: ["character", "target", "online", "session", "party"],
  right: ["map", "exits", "here", "ground"],
  bottom: ["pad", "actions", "pack"],
};

/**
 * ux-compass-merge (owner s541, option C): a layout saved before the Exits compass, with no `compass` in it, becomes the new
 * default if it is the untouched old default; an edited one gets the compass where Movement (`pad`) sat, collapsed if that was; Exits is dropped. With Movement hidden, the compass is hidden only if Exits
 * was hidden too; shown, it goes to the end of its default zone (rule 4: the bottom row's right end), as it does in a
 * layout that held neither. Version stays 1.
 */
function mergeCompass(zones: Record<string, unknown>, hidden: unknown[], collapsed: unknown[]) {
  const has = (x: unknown[], id: string) => x.includes(id);
  if (ZONES.some((z) => has(zones[z] as unknown[], "compass")) || has(hidden, "compass")) return { zones, hidden, collapsed };
  // The untouched old default (zones and order) becomes the new default whole (main s541): that player never chose a place.
  if (ZONES.every((z) => JSON.stringify(zones[z]) === JSON.stringify(OLD_DEFAULT[z]))) {
    const col = has(collapsed, "pad") ? [...collapsed, "compass"] : collapsed;
    return { zones: DEFAULT_LAYOUT as Record<string, unknown>, hidden, collapsed: col };
  }
  const padPlaced = ZONES.some((z) => has(zones[z] as unknown[], "pad"));
  const exitsPlaced = ZONES.some((z) => has(zones[z] as unknown[], "exits"));
  const out: Record<string, unknown> = { ...zones };
  for (const z of ZONES) out[z] = (zones[z] as unknown[]).flatMap((id) => (id === "pad" ? ["compass"] : id === "exits" ? [] : [id]));
  const wasHidden = !padPlaced && !exitsPlaced && (has(hidden, "pad") || has(hidden, "exits"));
  const hid = [...hidden.filter((id) => id !== "pad" && id !== "exits"), ...(wasHidden ? ["compass"] : [])];
  const col = padPlaced && has(collapsed, "pad") ? [...collapsed, "compass"] : collapsed;
  return { zones: out, hidden: hid, collapsed: col };
}

/**
 * Validates a stored value, in the §7.2 order: a shape that doesn't parse gives the default (rule 5); the compass merge
 * (`mergeCompass`) runs next; unknown ids
 * are dropped (1); an id in a zone it doesn't allow returns to its default zone (2); duplicates keep the first
 * occurrence, scanning left, right, bottom and then hidden (3); registry modules missing from the layout are
 * appended to their default zone (4). Modules moved by rule 2 or added by rule 4 go after the zone's own modules.
 */
export function validateLayout(raw: unknown): SavedLayout {
  if (!raw || typeof raw !== "object") return DEFAULT_SAVED;
  const v = raw as Record<string, unknown>;
  const zonesIn = v.zones as Record<string, unknown> | undefined;
  if (v.version !== 1 || !zonesIn || typeof zonesIn !== "object" || !ZONES.every((z) => Array.isArray(zonesIn[z]))) {
    return DEFAULT_SAVED;
  }
  const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
  const merged = mergeCompass(zonesIn, list(v.hidden), list(v.collapsed));
  const seen = new Set<ModuleId>();
  const zones: Record<Zone, ModuleId[]> = { left: [], right: [], bottom: [] };
  const moved: ModuleId[] = [];
  for (const z of ZONES) {
    for (const id of merged.zones[z] as unknown[]) {
      if (!isEditable(id) || seen.has(id)) continue;
      seen.add(id);
      if (MODULES[id].zones.includes(z)) zones[z].push(id);
      else moved.push(id);
    }
  }
  // A returned module goes after its default zone's own modules.
  for (const id of moved) zones[MODULES[id].defaultZone].push(id);
  const hidden: ModuleId[] = [];
  for (const id of merged.hidden) {
    if (!isEditable(id) || seen.has(id)) continue;
    seen.add(id);
    hidden.push(id);
  }
  for (const id of EDITABLE) if (!seen.has(id)) zones[MODULES[id].defaultZone].push(id);
  const collapsed = [...new Set(merged.collapsed.filter(isEditable))];
  return { version: 1, zones, collapsed, hidden };
}

/** Where a module sits: its zone and index, or null when it is hidden. */
export function placeOf(layout: SavedLayout, id: ModuleId): { zone: Zone; index: number } | null {
  for (const zone of ZONES) {
    const index = layout.zones[zone].indexOf(id);
    if (index >= 0) return { zone, index };
  }
  return null;
}

/**
 * Moves (or restores) `id` to `zone` at `index` in that zone's list once `id` is taken out. A zone the module
 * doesn't allow refuses the move and the layout comes back unchanged (§7.1).
 */
export function moveModule(layout: SavedLayout, id: ModuleId, zone: Zone, index: number): SavedLayout {
  if (!MODULES[id].zones.includes(zone)) return layout;
  const without = (ids: readonly ModuleId[]) => ids.filter((x) => x !== id);
  const zones = { left: without(layout.zones.left), right: without(layout.zones.right), bottom: without(layout.zones.bottom) };
  const target = zones[zone];
  const at = Math.max(0, Math.min(index, target.length));
  zones[zone] = [...target.slice(0, at), id, ...target.slice(at)];
  return { ...layout, zones, hidden: without(layout.hidden) };
}

export function toggleCollapsed(layout: SavedLayout, id: ModuleId): SavedLayout {
  const collapsed = layout.collapsed.includes(id) ? layout.collapsed.filter((x) => x !== id) : [...layout.collapsed, id];
  return { ...layout, collapsed };
}

export function hideModule(layout: SavedLayout, id: ModuleId): SavedLayout {
  if (!placeOf(layout, id)) return layout;
  const without = (ids: readonly ModuleId[]) => ids.filter((x) => x !== id);
  return {
    ...layout,
    zones: { left: without(layout.zones.left), right: without(layout.zones.right), bottom: without(layout.zones.bottom) },
    hidden: [...layout.hidden, id],
  };
}

/** Restores a hidden module to the end of its default zone. */
export function restoreModule(layout: SavedLayout, id: ModuleId): SavedLayout {
  const zone = MODULES[id].defaultZone;
  return moveModule(layout, id, zone, layout.zones[zone].length);
}

/* Browser storage (§7.3), guarded like the skin's (`skins/storage.ts`). */

export const layoutKey = (account: string) => `lazarusmud.layout.${account}`;

/** The saved layout for `account`, validated; the default when there is none or storage can't be read. */
export function loadLayout(account: string | null, storage: () => Storage = () => localStorage): SavedLayout {
  if (!account) return DEFAULT_SAVED;
  try {
    const raw = storage().getItem(layoutKey(account));
    return raw === null ? DEFAULT_SAVED : validateLayout(JSON.parse(raw));
  } catch {
    return DEFAULT_SAVED;
  }
}

/** Saves the layout; a storage failure is ignored (the layout still applies for this page). */
export function saveLayout(account: string | null, layout: SavedLayout, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(layoutKey(account), JSON.stringify(layout));
  } catch {
    // Private mode, blocked site data or a full quota: keep the in-memory layout only.
  }
}

/** Forgets the saved layout, so the default (and any module added later) applies. */
export function clearLayout(account: string | null, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().removeItem(layoutKey(account));
  } catch {
    // As above.
  }
}
