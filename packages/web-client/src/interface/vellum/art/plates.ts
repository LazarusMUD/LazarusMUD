/**
 * SYS-platform-beta/vellum-art-plates: which picture the Place leaf shows for the area the character stands in, as plain data.
 *
 * Order (owner s767, approved as proposed): the picture of a special place (a shop, a bank, a trainer's hall, a healer's
 * temple, a town square: the room's own map mark, the one the minimap already draws), else the area's own picture when the local table names one, else the picture of the
 * area's KIND of place (forest, town, cave...), else no picture. ADR-0021: the area is the one the current room belongs to
 * (the name the maps already show for it); the picture says no more than that name does.
 *
 * Two folders are read:
 *  - `/vellum/plates/`: the kind pictures, shipped with the client (drawn by our own routines; credits in public/vellum/CREDITS.md).
 *  - `/data/plates/`: the area pictures and their table `plates.json`. Their file names and the table's keys are area names
 *    from the game data, so they are BYO: `scripts/vellum-art.ts` fills the folder on the sysop's machine and nothing in it is
 *    committed. With the folder absent every area shows its kind's picture.
 *
 * The kind rules below hold common words only. An area a common word cannot place (a town known by its own name) gets its
 * kind from the local table.
 */
import { gameDataUrl } from "@lazarus/automation/model/gameData";
import { publicUrl } from "../../../publicUrl.js";

/** The kinds of place a picture exists for, plus the graveyard (the open-air crypt drawing). */
export const KINDS = [
  "sewer", "mine", "fire", "ice", "graveyard", "crypt", "water", "swamp", "jungle", "forest", "desert", "hills", "fields", "road",
  "town", "temple", "castle", "strange", "cave", "tunnel",
] as const;
export type PlateKind = (typeof KINDS)[number];

/** First match wins, so the order is part of the rule (a "mine tunnel" is a mine, a "forest road" a forest). */
const RULES: readonly (readonly [PlateKind | null, RegExp])[] = [
  [null, /blank|test room|placeholder|^-+$|intentionally|^\s*$/],
  ["sewer", /sewer|rubbish|filthy|disgusting|foul|rancid/],
  ["mine", /\bmines?\b/],
  ["fire", /volcano|lava|magma|scorch|flame|fiery|burning|fire/],
  ["ice", /\bice\b|frozen|glacial/],
  ["graveyard", /graveyard|cemetery/],
  ["crypt", /crypt|catacomb|mausoleum|tomb|bone/],
  ["water", /lake|river|lagoon|underwater|pond|beach|sandbar|galleon|stream|moat/],
  ["swamp", /swamp|bog\b|marsh/],
  ["jungle", /jungle|treetops/],
  ["forest", /forest|woods?\b|grove|orchard|hedge|garden|park|clearing/],
  ["desert", /desert|oasis|pyramid|sandstone|dusty|wasteland/],
  ["hills", /hills?\b|\bmountains?\b|plateau|ledge|cliff|rocky|trail|stair|sky|spire|citadel/],
  ["fields", /fields|farmstead|camp site|encampment|training grounds|arena/],
  ["road", /road|path|walkway/],
  ["town", /street|alley|village|city|rooftop|town|slum|carriage|shop|store|office|outfitters|inn\b|loft/],
  ["temple", /temple|sanctum|marble|palace|library|golden/],
  ["castle", /castle|fortress|keep|stronghold|barracks|quarters|guild|dungeon|tower|hallway|corridor|mansion|house|asylum|courtyard|jail|guard|training|\broom|chamber/],
  ["strange", /plane|organic|stomach|breeding|crystal|obsidian|crimson|ebony|portal|shadow|chaos|ornate/],
  ["cave", /cave|cavern|pit\b/],
  ["tunnel", /tunnel|passage|ruin/],
];

/** The kind of place an area name reads as, by common words; null when no word places it (or it is a blank or test area). */
export function kindOf(area: string): PlateKind | null {
  const n = area.toLowerCase();
  for (const [kind, rx] of RULES) if (rx.test(n)) return kind;
  return null;
}

/** An area name as a file name: lower case, runs of anything else to one hyphen. */
export const slugOf = (area: string): string => area.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * The special places a picture exists for: the map's room marks (`rooms-layout.ts` Landmark). A marked room shows this picture
 * whatever area it sits in. The data marks no inn, so there is none here.
 */
export const SPECIALS = ["shop", "bank", "trainer", "temple", "square"] as const;
export type SpecialPlace = (typeof SPECIALS)[number];
const isSpecial = (v: unknown): v is SpecialPlace => typeof v === "string" && (SPECIALS as readonly string[]).includes(v);

export const KIND_DIR = publicUrl("/vellum/plates");
export const AREA_DIR = "/data/plates";
export const TABLE_PATH = `${AREA_DIR}/plates.json`;

/** Picture sizes the build writes: the leaf's full width and the phone's. Weight caps measured on the 19 kinds (V s767). */
export const PLATE_SIZES = [
  // cap: measured: 34-51 KB at quality 82 on the 19 kinds; 60 leaves room for a busy picture
  { width: 1440, height: 520, suffix: "", capKb: 60 },
  // cap: measured: 15-22 KB on the 19 kinds
  { width: 720, height: 260, suffix: "-720", capKb: 25 },
] as const;

/**
 * The local table (`/data/plates/plates.json`), written by the build: for an area name, either `area` (it has its own picture,
 * file `area-<slug>`) or a kind (a town known by its own name).
 */
export interface PlateTable {
  areas: Record<string, "area" | PlateKind>;
}

export interface PlateRef {
  /** `special` = the room is a marked place; `area` = the area's own picture; else its kind's. */
  from: "special" | "area" | "kind";
  kind: PlateKind | null;
  /** The full-width file and the phone-width file. */
  src: string;
  small: string;
}

const kindRef = (kind: PlateKind): PlateRef => ({ from: "kind", kind, src: `${KIND_DIR}/kind-${kind}.webp`, small: `${KIND_DIR}/kind-${kind}-720.webp` });
const isKind = (v: unknown): v is PlateKind => typeof v === "string" && (KINDS as readonly string[]).includes(v);

/**
 * The pictures to try for a room, best first: the special place's (when the room carries a map mark), then the area's own
 * (when the table lists one), then its kind's. Empty = no picture (no area yet, a blank or test area, or a name nothing places).
 */
export function platesFor(area: string | null | undefined, table?: PlateTable | null, mark?: string | null): PlateRef[] {
  const special: PlateRef[] = isSpecial(mark)
    ? [{ from: "special", kind: null, src: `${KIND_DIR}/special-${mark}.webp`, small: `${KIND_DIR}/special-${mark}-720.webp` }]
    : [];
  if (!area) return special;
  const listed = table?.areas?.[area];
  const kind = isKind(listed) ? listed : kindOf(area);
  const out: PlateRef[] = special;
  if (listed === "area") {
    // editor-sandbox-play-map-fetch: on the sandbox play page, the draft's folder (`gameDataUrl`).
    const stem = gameDataUrl(`${AREA_DIR}/area-${slugOf(area)}`);
    out.push({ from: "area", kind, src: `${stem}.webp`, small: `${stem}-720.webp` });
  }
  if (kind) out.push(kindRef(kind));
  return out;
}

/** The picture for an area: the first of `platesFor`, or null. */
export const plateFor = (area: string | null | undefined, table?: PlateTable | null, mark?: string | null): PlateRef | null =>
  platesFor(area, table, mark)[0] ?? null;

/**
 * The build's table for a set of area names: `area` where a drawing exists for the slug, a kind where the sysop's own list
 * places an area the common words do not (or places it differently). Areas the common words already place are left out.
 */
export function buildTable(names: readonly string[], drawn: ReadonlySet<string>, localKinds: Readonly<Record<string, string>> = {}): PlateTable {
  const areas: PlateTable["areas"] = {};
  for (const name of names) {
    if (!name) continue;
    if (drawn.has(slugOf(name))) areas[name] = "area";
    else {
      const k = localKinds[name];
      if (isKind(k) && k !== kindOf(name)) areas[name] = k;
    }
  }
  return { areas };
}
