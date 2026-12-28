/**
 * Worn gear on the avatar (SYS-platform-beta/avatar-gear-pieces, avatar-gear-materials; owner s294: "let the gear drive the
 * colour"). Rules over the item's own fields turn each worn item into a small look descriptor, `GearLook`, that the client
 * draws. Never a per-item table (BYO data): the piece comes from the slot, the name and `armourType`; the colours come from
 * the name first, then the description, then the material, then a stable earth tone seeded by the item number. A client
 * cosmetic (ADR-0021): it draws only what the player already sees (the item's name and description). It never uses the
 * item's armour class or other stats, which vanilla never shows. A misread is fixed in the untracked BYO overrides file
 * (`setGearOverrides`), never in code.
 *
 * `armourType` (DAT, read against the class armour limits in classes.json, s294): 1 cloth (Mage/Priest/Mystic limit),
 * 2 silk (Ninja), 3-6 the leathers (6 = studded; Bard/Thief limit), 7 chain (Warlock), 8 scale (Witchunter), 9 plate
 * (Warrior/Paladin/Cleric); 0 = none. Slots: `wornOn` per commands/inventory.ts SLOT_LABELS.
 */
import type { ItemTemplate } from "../types/templates.js";
import type { GearLook, GearSlot, Material } from "@lazarus/protocol/gearLook";

/** 32-bit FNV-1a over a string's UTF-16 code units (ASCII here), as an unsigned integer. */
export function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The look's seed for an item number (avatar-gear-seed). */
export const gearSeed = (itemNumber: number): number => fnv1a32(`item:${itemNumber}`);

const SLOT_OF: Record<number, GearSlot> = {
  2: "head", 3: "hands", 4: "finger", 5: "feet", 6: "arms", 7: "back", 8: "neck", 9: "legs", 10: "waist", 11: "torso",
  12: "offhand", 13: "finger", 14: "wrist", 15: "ears",
};

/** Colour words: the item's own words, mapped to a drawable tone. */
export const COLOUR_HEX: Record<string, string> = {
  white: "#e8e4d8", ivory: "#ece2c6", cream: "#e6d8b4", black: "#2c2a30", ebony: "#26222a", grey: "#8a8a90", gray: "#8a8a90",
  ashen: "#9a9690", red: "#a8332e", crimson: "#9a1e2e", scarlet: "#c0302a", blood: "#7e1820", ruby: "#a01830", maroon: "#6a1e24",
  blue: "#3a5ea8", azure: "#4a86c8", sapphire: "#2a4a9a", indigo: "#40388a", navy: "#26346a", sky: "#7aa8d8", cyan: "#4ab0b8",
  turquoise: "#3aa8a0", green: "#3e7a3a", emerald: "#1e8a54", jade: "#4a9a72", olive: "#6a6a34", forest: "#2e5a30",
  yellow: "#d0b040", gold: "#d4a83a", golden: "#d4a83a", amber: "#c8862a", orange: "#c8702a", copper: "#b06a3a",
  bronze: "#a07838", brass: "#b89a4a", brown: "#6e4a2c", tan: "#b08a5e", russet: "#8a4a2a", purple: "#6a3a8a",
  violet: "#7a4aa8", lavender: "#9a8ac0", magenta: "#a03a8a", pink: "#d08aa0", rose: "#c06a7a", silver: "#c2c8d2",
  silvery: "#c2c8d2", platinum: "#d8dce2", steel: "#9aa2ae", iron: "#7a7e86", rust: "#8a4a2a", rusty: "#8a4a2a",
  midnight: "#22264a", shadow: "#34303c", dark: "", pale: "", deep: "", light: "", bright: "",
};
const SHADE_WORDS = new Set(["dark", "deep", "midnight", "forest", "blood", "dusky", "shadowy"]);
const TINT_WORDS = new Set(["pale", "light", "bright", "faded", "bleached"]);

/** Material words in the name or description, with the tone they give when no colour is stated. */
const MATERIAL_WORDS: [RegExp, Material, string][] = [
  [/\bmithril\b/, "metal", "#b8cce0"], [/\badamantite\b/, "metal", "#4a5a5a"], [/\bobsidian\b/, "crystal", "#24202c"],
  [/\bcrystal(line)?\b/, "crystal", "#a8dce8"], [/\bglass\b/, "crystal", "#bce0e8"], [/\bstormmetal\b/, "metal", "#6a7a9a"],
  [/\bstarsteel\b/, "metal", "#a8b0d0"], [/\b(gold|golden|gilded|gilt)\b/, "metal", "#d4a83a"], [/\bsilver(ed)?\b/, "metal", "#c2c8d2"],
  [/\bplatinum\b/, "metal", "#d8dce2"], [/\bbronze\b/, "metal", "#a07838"], [/\bcopper\b/, "metal", "#b06a3a"],
  [/\bbrass\b/, "metal", "#b89a4a"], [/\b(iron|steel)\b/, "metal", "#9aa2ae"], [/\bchitin(ous)?\b/, "bone", "#4a3040"],
  [/\b(bone|bones|ivory|skull)\b/, "bone", "#ddd4bc"], [/\bdragon(scale|hide)?\b/, "scale", "#4a6a3a"],
  [/\b(fur|furs|pelt|fur-lined)\b/, "fur", "#8a6a4a"], [/\b(hide|wyvernhide|skin)\b/, "leather", "#7a5a3a"],
  [/\b(witchwood|ironwood|darkwood|wood|wooden|oak)\b/, "wood", "#7c5634"], [/\bsilk(en)?\b/, "silk", "#d8cdb8"],
  [/\bleather\b/, "leather", "#7c5434"], [/\bvelvet\b/, "cloth", "#5a2a4a"], [/\b(linen|cotton|wool|woollen|burlap)\b/, "cloth", "#b9a98a"],
];

const ARMOUR_MATERIAL = (t: number): Material | null =>
  t === 9 ? "plate" : t === 8 ? "scale" : t === 7 ? "chain" : t === 6 ? "studded" : t >= 3 ? "leather" : t === 2 ? "silk" : t === 1 ? "cloth" : null;
const MATERIAL_TONE: Record<Material, string> = {
  cloth: "#b9a98a", silk: "#d8cdb8", leather: "#7c5434", studded: "#6e4a2c", chain: "#9aa2ae", scale: "#8a929c", plate: "#b4bcc8",
  fur: "#8a6a4a", bone: "#ddd4bc", wood: "#7c5634", crystal: "#a8dce8", metal: "#9aa2ae",
};
/** Undyed cloth when nothing names a colour: muted dyes, picked by the item number so the same item always looks the same. */
const EARTH = ["#7a6a52", "#5a6a4a", "#6a4a3a", "#4a5a6a", "#7a5a6a", "#8a7a5a", "#5a4a3a", "#6a6a6a"];

const words = (s: string) => s.toLowerCase().match(/[a-z]+(?:-[a-z]+)*/g) ?? [];

function mixHex(a: string, b: string, f: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
  return "#" + [0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * f).toString(16).padStart(2, "0")).join("");
}

/** A colour word (or hyphenated compound like "forest-green", "blood-red") at a token, else null. */
function colourAt(token: string, prev?: string): string | null {
  const parts = token.split("-");
  const base = [...parts].reverse().find((p) => COLOUR_HEX[p]);
  if (!base) return null;
  let hex = COLOUR_HEX[base];
  const mods = [...parts.filter((p) => p !== base), ...(prev ? [prev] : [])];
  if (mods.some((m) => SHADE_WORDS.has(m))) hex = mixHex(hex, "#000000", 0.35);
  else if (mods.some((m) => TINT_WORDS.has(m))) hex = mixHex(hex, "#ffffff", 0.35);
  return hex;
}

const TRIM_CUE = /^(trim|trimmed|stitching|stitched|edged|edging|embroidered|embroidery|inlaid|inlay|lined|lining|accents?|piping|bands?|banded|studs|rivets|threads?|thread|hem|hems|fringe|fringed|patterns?|markings?|runes?|symbols?|designs?|buckles?|clasps?)$/;
const GLOW_CUE = /^(glow|glows|glowing|gleam|gleams|gleaming|shimmer|shimmers|shimmering|radiates?|radiating|pulses?|pulsing|aura|flicker|flickers|flickering|burns?|burning|blaze|blazing|sparkles?|sparkling|smoulders?)$/;

/** Main, trim and glow colours from free text: a colour near a trim word is trim, near a glow word is glow, else main. */
export function parseColours(text: string): { main?: string; trim?: string; glow?: string } {
  const t = words(text);
  const out: { main?: string; trim?: string; glow?: string } = {};
  for (let i = 0; i < t.length; i++) {
    const hex = colourAt(t[i], t[i - 1]);
    if (!hex) continue;
    const near = t.slice(Math.max(0, i - 3), i + 4);
    const glow = near.some((w) => GLOW_CUE.test(w));
    // a trim cue after the colour ("black stitching"), or "with ... X" before it once a main colour is set
    const trim = t.slice(i + 1, i + 4).some((w) => TRIM_CUE.test(w)) || (out.main !== undefined && t.slice(Math.max(0, i - 4), i).includes("with"));
    if (glow) out.glow ??= hex;
    else if (trim) out.trim ??= hex;
    else if (out.main === undefined) out.main = hex;
    else out.trim ??= hex;
  }
  return out;
}

/** The name's colours: the first is the item's own colour, a second is its trim; a glow only when the name says it glows. */
function nameColours(name: string): { main?: string; trim?: string; glow?: string } {
  const t = words(name);
  const found: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const hex = colourAt(t[i], t[i - 1]);
    if (hex) found.push(hex);
  }
  if (/\b(glowing|glows|burning|blazing)\b/.test(name) && found.length) return { glow: found[0], ...(found[1] ? { main: found[1] } : {}) };
  return { ...(found[0] ? { main: found[0] } : {}), ...(found[1] ? { trim: found[1] } : {}) };
}

const has = (s: string, re: RegExp) => re.test(s);

function headPiece(n: string, mat: Material | null): string {
  if (has(n, /\b(crown|tiara|diadem)\b/)) return "crown";
  if (has(n, /\b(circlet|band|headband|wreath)\b/)) return "circlet";
  if (has(n, /\b(hood|cowl)\b/)) return "hood";
  if (has(n, /\b(hat|cap|beret|turban|bandana)\b/) && !has(n, /\bskullcap\b/)) return has(n, /\b(wizard|pointed)\b/) ? "wizard" : "hat";
  if (has(n, /\b(mask|veil)\b/)) return "mask";
  if (has(n, /\b(coif)\b/) || mat === "chain") return "coif";
  if (has(n, /\b(helm|helmet|greathelm|skullcap|basinet|bascinet|sallet|horned)\b/) || (mat && mat !== "cloth" && mat !== "silk")) return "helm";
  return "hat";
}

function torsoPiece(n: string, mat: Material | null): string {
  if (has(n, /\b(robes?|gown|dress|shroud|vestments|cassock|habit|kimono)\b/)) return "robe";
  if (has(n, /\b(gi|karate|kung)\b/)) return "gi";
  if (mat === "plate") return "plate";
  if (mat === "scale") return "scale";
  if (mat === "chain") return "chain";
  if (has(n, /\b(vest|jerkin|choli|halter|brassiere|bodice)\b/)) return "vest";
  if (mat === "leather" || mat === "studded") return "leather";
  return "tunic";
}

function legsPiece(n: string, mat: Material | null): string {
  if (has(n, /\b(skirt|kilt|loincloth|sarong|tasset|tassets)\b/)) return "skirt";
  if (mat === "plate" || mat === "scale" || mat === "chain" || has(n, /\b(greaves|leggings|legplates|cuisses)\b/)) return "greaves";
  return "pants";
}

function offhandPiece(n: string, it: ItemTemplate): string {
  if (has(n, /\b(buckler)\b/)) return "buckler";
  if (has(n, /\b(tower|kite|heater|pavise)\b/)) return "kite";
  if (has(n, /\bshield\b/)) return "shield";
  if (has(n, /\b(lute|harp|lyre|flute|drum|horn|mandolin|pipes|fiddle|instrument)\b/)) return "instrument";
  if (has(n, /\b(dagger|main-gauche|knife|blade|dirk|sai|tanto|stiletto|kris|parrying)\b/)) return "blade";
  if (has(n, /\b(guard|bracer)\b/)) return "guard";
  if (it.armourType > 0) return "shield";
  return "symbol";
}

/** Weapon families; first match wins. Unnamed weapons fall back to the shape `weaponType` gives (1H/2H, blunt/sharp). */
const WEAPON_RULES: [RegExp, string][] = [
  [/\b(dagger|knife|dirk|stiletto|kris|tanto|sai|main-gauche|shiv)\b/, "dagger"],
  [/\b(bow|longbow|shortbow|crossbow|arbalest)\b/, "bow"],
  [/\b(katana|wakizashi|nodachi|no-dachi)\b/, "katana"],
  [/(axe|hatchet|cleaver|headcutter)\b/, "axe"],
  [/(spear|halberd|glaive|pike|lance|trident|polearm|naginata|partisan|scythe|voulge|bardiche|ranseur|kusari)\b/, "polearm"],
  [/(staff|stave|\brod|wand|sceptre|scepter|\bbo)\b/, "staff"],
  [/\b(flail|whip|morningstar|morning-star|chain|nunchaku|lash)\b/, "flail"],
  [/(hammer|maul|mace|club|cudgel|mallet|cosh|truncheon|tetsubo)\b/, "mace"],
  [/\b(claw|claws|fist|knuckles|cestus|gauntlet|katar)\b/, "claw"],
  [/(sword|blade|sabre|saber|scimitar|rapier|falchion|cutlass|claymore|flamberge|estoc|tulwar)\b/, "sword"],
];

let OVERRIDES: Map<number, Partial<GearLook>> = new Map();
/** The untracked BYO overrides (item number -> fields to replace), for the rules' misreads. Loaded at boot when present. */
export function setGearOverrides(map: Map<number, Partial<GearLook>>): void {
  OVERRIDES = map;
  CACHE = new WeakMap(); // a reload (the console's gear review) must redraw what it changed
}

let CACHE = new WeakMap<ItemTemplate, GearLook | null>();

/** The look of one item worn in its slot, or held as the weapon (`asWeapon`); null when nothing is drawn (a "Worn" trophy). */
export function gearLook(it: ItemTemplate, asWeapon = false): GearLook | null {
  if (!asWeapon) {
    const hit = CACHE.get(it);
    if (hit !== undefined) return hit;
  }
  const built = buildLook(it, asWeapon);
  const o = OVERRIDES.get(it.id as unknown as number);
  // The seed goes on last, so an override can never change it (avatar-gear-seed).
  const look = built ? { ...built, ...o, seed: gearSeed(Number(it.id) || 0) } : built;
  if (!asWeapon) CACHE.set(it, look);
  return look;
}

function buildLook(it: ItemTemplate, asWeapon: boolean): GearLook | null {
  const slot: GearSlot | undefined = asWeapon ? "weapon" : SLOT_OF[it.wornOn];
  if (!slot) return null;
  const n = it.name.toLowerCase();
  const desc = (it.description ?? []).join(" ").toLowerCase();
  const id = Number(it.id) || 0;
  const v = id % 4;

  // material: a named material word, else what armourType says, else the slot's natural stuff
  let mat: Material | null = null;
  let matTone: string | undefined;
  for (const [re, m, tone] of MATERIAL_WORDS) if (re.test(n)) { mat = m; matTone = tone; break; }
  const typed = ARMOUR_MATERIAL(it.armourType);
  if (typed && (mat === null || mat === "metal")) {
    // a precious metal word on chain/plate is the metal's tone on that weave ("mithril chainmail")
    if (mat === "metal" && (typed === "chain" || typed === "scale" || typed === "plate")) mat = typed;
    else if (mat === null) mat = typed;
  }
  if (has(n, /\bstudded\b/) && it.armourType > 0) mat = "studded";
  if (has(n, /\b(chain|chainmail|mail|hauberk|coif)\b/) && mat !== "plate") mat = mat === "metal" || mat === null || mat === "cloth" ? "chain" : mat;
  if (has(n, /\b(scale|scalemail)\b/)) mat = "scale";
  if (has(n, /\b(plate|platemail|breastplate|corselet|cuirass)\b/)) mat = "plate";
  const garment = slot !== "weapon" && slot !== "offhand" && slot !== "finger" && slot !== "neck" && slot !== "wrist" && slot !== "ears";
  if (mat === null && garment) {
    for (const [re, m, tone] of MATERIAL_WORDS) if (re.test(desc)) { mat = m; matTone = tone; break; }
  }

  let piece: string;
  switch (slot) {
    case "head": piece = headPiece(n, mat); break;
    case "hands": piece = mat === "plate" || mat === "chain" || mat === "scale" || has(n, /\bgauntlets?\b/) ? "gauntlets" : "gloves"; break;
    case "feet": piece = has(n, /\b(shoes|slippers|sandals|tabi|moccasins)\b/) ? "shoes" : "boots"; break;
    case "arms": piece = "bracers"; break;
    case "wrist": piece = "bracelet"; break;
    case "back": piece = has(n, /\b(wings?)\b/) ? "wings" : has(n, /\b(quiver)\b/) ? "quiver" : "cloak"; break;
    case "neck": piece = has(n, /\b(collar|gorget|torc|torque|noose|scarf)\b/) ? "collar" : "amulet"; break;
    case "legs": piece = legsPiece(n, mat); break;
    case "waist": piece = has(n, /\b(sash|cord|rope|obi)\b/) ? "sash" : "belt"; break;
    case "torso":
      piece = torsoPiece(n, mat);
      if ((piece === "robe" || piece === "gi" || piece === "tunic") && mat !== "silk" && it.armourType <= 2) mat = it.armourType === 2 ? "silk" : "cloth";
      break;
    case "offhand": piece = offhandPiece(n, it); break;
    case "ears": piece = has(n, /\b(mask|veil)\b/) ? "mask" : "earring"; break;
    case "finger": piece = "ring"; break;
    case "weapon": {
      piece = WEAPON_RULES.find(([re]) => re.test(n))?.[1] ?? "";
      if (!piece) piece = it.weaponType === 1 ? "mace" : it.weaponType === 3 ? "sword" : it.weaponType === 0 ? "mace" : "sword";
      if (mat === null || mat === "cloth" || mat === "silk") mat = piece === "staff" || piece === "bow" ? "wood" : "metal";
      break;
    }
  }
  if (slot === "offhand" && (mat === null || mat === "cloth" || mat === "silk")) mat = piece === "instrument" || piece === "shield" ? "wood" : "metal";
  mat ??= piece === "ring" || piece === "amulet" || piece === "bracelet" || piece === "earring" || piece === "crown" || piece === "circlet" ? "metal" : "cloth";

  // colours: the name first, then the description; then the material; cloth with nothing stated gets a stable dye
  const fromName = nameColours(n);
  const fromDesc = parseColours(desc);
  const metallic = mat === "plate" || mat === "chain" || mat === "scale" || mat === "metal";
  let main = fromName.main ?? (metallic ? matTone : undefined) ?? fromDesc.main ?? matTone;
  if (!main) main = mat === "cloth" || mat === "silk" ? EARTH[id % EARTH.length] : MATERIAL_TONE[mat];
  const trim = fromName.trim ?? fromDesc.trim ?? (fromName.main && fromDesc.main && fromDesc.main !== fromName.main ? fromDesc.main : undefined);
  let glow = fromName.glow ?? fromDesc.glow;
  const decal: GearLook["decal"] = has(n, /\bspik(ed|es|y)\b/) ? "spike" : has(n, /\bskulls?\b/) ? "skull" : has(n, /\brun(ed|es|ic)\b/) ? "rune" : undefined;
  if (decal === "rune" && !glow && has(desc, /\b(glow|glowing|shimmer|pulse|gleam)/)) glow = "#7aa8ff";

  const look: GearLook = { slot, piece, mat, main, v };
  if (trim && trim !== main) look.trim = trim;
  if (glow) look.glow = glow;
  if (decal) look.decal = decal;
  if (slot === "weapon" && (it.weaponType === 1 || it.weaponType === 3)) look.two = true;
  return look;
}

/** `{ gear }` when anything is worn, else nothing (an absent field = underwear only). */
export const gearField = (gear: GearLook[]): { gear?: GearLook[] } => (gear.length ? { gear } : {});

/** Everything the character wears and wields, as the avatar draws it. */
export function wornGear(
  player: { weapon: { templateId: unknown } | null; equipment: ({ templateId: unknown } | null)[] },
  items: { get(id: never): ItemTemplate | undefined },
): GearLook[] {
  const out: GearLook[] = [];
  const get = (id: unknown) => items.get(id as never);
  for (const inst of player.equipment) {
    const it = inst && get(inst.templateId);
    const look = it && gearLook(it);
    if (look) out.push(look);
  }
  const w = player.weapon && get(player.weapon.templateId);
  const wl = w && gearLook(w, true);
  if (wl) out.push(wl);
  return out;
}
