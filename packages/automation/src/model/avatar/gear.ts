/**
 * Worn gear as the engine describes it (engine/src/player/avatarGear.ts `GearLook`, SYS-platform-beta/avatar-gear-pieces):
 * the client never sees an item's stats or text, only the piece, its material and its colours. Owner s294: the gear drives
 * the colour; a character wearing nothing shows underwear only.
 */
const HEX = /^#[0-9a-f]{6}$/i;

export type GearSlot = "head" | "hands" | "finger" | "feet" | "arms" | "back" | "neck" | "legs" | "waist" | "torso" | "offhand" | "wrist" | "ears" | "weapon";
export type Material = "cloth" | "silk" | "leather" | "studded" | "chain" | "scale" | "plate" | "fur" | "bone" | "wood" | "crystal" | "metal";

export interface GearLook {
  slot: GearSlot;
  piece: string;
  mat: Material;
  main: string;
  trim?: string;
  glow?: string;
  decal?: "spike" | "skull" | "rune";
  two?: boolean;
  v: number;
  /** SYS-platform-beta/avatar-gear-seed: the item's stable u32 seed (FNV-1a of "item:<number>"); absent from older engines. */
  seed?: number;
}

/** Every piece a look may name, per slot (the gear contract the v2 pack covers) (engine/src/player/avatarGear.ts produces only these; gear.test.ts holds both to it). */
export const PIECES: Record<GearSlot, readonly string[]> = {
  head: ["helm", "coif", "hood", "hat", "wizard", "mask", "crown", "circlet"],
  hands: ["gloves", "gauntlets"],
  finger: ["ring"],
  feet: ["boots", "shoes"],
  arms: ["bracers"],
  back: ["cloak", "wings", "quiver"],
  neck: ["amulet", "collar"],
  legs: ["pants", "greaves", "skirt"],
  waist: ["belt", "sash"],
  torso: ["robe", "tunic", "gi", "vest", "plate", "chain", "scale", "leather"],
  offhand: ["shield", "kite", "buckler", "blade", "instrument", "guard", "symbol"],
  wrist: ["bracelet"],
  ears: ["earring", "mask"],
  weapon: ["sword", "katana", "dagger", "claw", "axe", "mace", "flail", "polearm", "staff", "bow"],
};
export const MATERIALS: readonly Material[] = ["cloth", "silk", "leather", "studded", "chain", "scale", "plate", "fur", "bone", "wood", "crystal", "metal"];

const SLOTS = new Set<string>(["head", "hands", "finger", "feet", "arms", "back", "neck", "legs", "waist", "torso", "offhand", "wrist", "ears", "weapon"]);
const MATS = new Set<string>(["cloth", "silk", "leather", "studded", "chain", "scale", "plate", "fur", "bone", "wood", "crystal", "metal"]);
const DECALS = new Set<string>(["spike", "skull", "rune"]);
const PIECE = /^[a-z]{2,16}$/;

/** The gear list from an untrusted message field: well-formed entries only, at most one per slot (the first wins, so the
 * first ring of two is the one drawn). */
export function gearOf(v: unknown): GearLook[] {
  if (!Array.isArray(v)) return [];
  const out: GearLook[] = [];
  const seen = new Set<string>();
  for (const e of v.slice(0, 24)) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    if (typeof o.slot !== "string" || !SLOTS.has(o.slot) || seen.has(o.slot)) continue;
    if (typeof o.piece !== "string" || !PIECE.test(o.piece) || typeof o.mat !== "string" || !MATS.has(o.mat)) continue;
    if (typeof o.main !== "string" || !HEX.test(o.main)) continue;
    const look: GearLook = { slot: o.slot as GearSlot, piece: o.piece, mat: o.mat as Material, main: o.main.toLowerCase(), v: typeof o.v === "number" ? (o.v & 3) : 0 };
    if (typeof o.trim === "string" && HEX.test(o.trim)) look.trim = o.trim.toLowerCase();
    if (typeof o.glow === "string" && HEX.test(o.glow)) look.glow = o.glow.toLowerCase();
    if (typeof o.decal === "string" && DECALS.has(o.decal)) look.decal = o.decal as GearLook["decal"];
    if (o.two === true) look.two = true;
    // avatar-gear-seed: a seed that isn't an unsigned 32-bit integer is dropped; the look itself still counts.
    if (typeof o.seed === "number" && Number.isInteger(o.seed) && o.seed >= 0 && o.seed <= 0xffffffff) look.seed = o.seed;
    seen.add(o.slot);
    out.push(look);
  }
  return out;
}

/** A stable key for memoising a drawing on the gear. */
export const gearKey = (gear: readonly GearLook[] | undefined) =>
  (gear ?? []).map((l) => `${l.slot}:${l.piece}:${l.mat}:${l.main}:${l.trim ?? ""}:${l.glow ?? ""}:${l.decal ?? ""}:${l.two ? 1 : 0}:${l.v}:${l.seed ?? ""}`).join("|");
