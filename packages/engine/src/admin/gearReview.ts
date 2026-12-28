/**
 * The admin console's Avatar gear tab (SYS-platform-beta/avatar-gear-review): every worn item and weapon in the BYO data,
 * read by the same rules the engine sends (player/avatarGear.ts). Owner s380: the browser-drawn v1 sprite is gone, so each
 * look shows as words and colour swatches (`lookCardSvg`) until the v2 pack draws it (SYS-platform-beta/avatar-pack-installer).
 * The owner ticks each item right, or picks the piece/material/colour it should be; a fix is written straight to the
 * untracked `avatar-gear-overrides.json` beside the data (what the engine loads at boot), and the ticks to
 * `avatar-gear-review.json` beside it. Both are game content: they stay in the data folder, never in the repo.
 * SYS-platform-beta/editor-json-readers-from-store: the items come from the server's published world (content.db, read-only)
 * when there is one, so an item an editor publish added or changed is reviewed as it plays; the two sidecar files stay in
 * the data folder (`gearContentDb` says where content.db is).
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildGameData, loadGameData, loadGearOverrides } from "../data/loader.js";
import { contentDbPath } from "../content/serverLoad.js";
import { readStoreRaw, worldSource } from "../content/worldSource.js";
import { COLOUR_HEX, gearLook, setGearOverrides } from "../player/avatarGear.js";
import type { GearLook } from "@lazarus/protocol/gearLook";
import type { ItemTemplate } from "../types/templates.js";

const WEB_AVATAR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../automation/src/model/avatar");
const REPO_DATA = resolve(dirname(fileURLToPath(import.meta.url)), "../../data");
const DEFAULT_DATA = process.env.GAME_DATA_DIR ? resolve(process.env.GAME_DATA_DIR) : REPO_DATA;

/**
 * SYS-platform-beta/console-gear-data-dir (s384): the folder the console's gear review reads and writes. On an install
 * (`container`) it is `$LAZARUSMUD_DATA/game-data`, the host side of the engine's read-only GAME_DATA_DIR mount
 * (deploy/compose.yaml), so a fix lands where the engine loads it at boot. The console's own env is watchdog.env, so
 * LAZARUSMUD_DATA may be absent: the watchdog.env file sits in that folder. The dev console (`local`) keeps the engine's
 * default (GAME_DATA_DIR, else packages/engine/data). Before s421 it always read packages/engine/data, which is empty on an
 * install, and its fixes never reached the engine.
 */
export function gearDataDir(e: Record<string, string | undefined>, target: "local" | "container"): string {
  if (target === "container") {
    const root = e.LAZARUSMUD_DATA || (e.LAZARUSMUD_WATCHDOG_ENV_FILE ? dirname(resolve(e.LAZARUSMUD_WATCHDOG_ENV_FILE)) : "");
    if (root) return resolve(root, "game-data");
  }
  return e.GAME_DATA_DIR ? resolve(e.GAME_DATA_DIR) : REPO_DATA;
}

/**
 * The engine container's writable state mount, host folder (under $LAZARUSMUD_DATA) -> path inside the container, as
 * deploy/compose.yaml gives it (gearReview.test.ts pins the two against the file). The game-data mount is read-only, so a
 * content.db cannot live there.
 */
export const ENGINE_STATE_MOUNTS: readonly (readonly [host: string, inside: string])[] = [["db", "/var/lib/lazarusmud"]];

/**
 * The server's content.db as the console sees it. On an install (`container`) the engine's path is engine.env's
 * CONTENT_DB_PATH (`engineEnv`, SYS-platform-beta/gear-review-content-db-path-override), a path inside the container, mapped
 * through its state mount to the host side; without one, `$LAZARUSMUD_DATA/db/content.db`, beside players.db
 * (deploy/compose.yaml). A CONTENT_DB_PATH outside the state mount is a file in the container itself, which the console
 * cannot see: undefined then (the readers fall back to the game-data folder) rather than a guess at another world.
 * The console's own CONTENT_DB_PATH (watchdog.env) is never followed here. The dev console (`local`) keeps the engine's own
 * rule (`contentDbPath`: CONTENT_DB_PATH, else beside DB_PATH, else packages/engine/data). Undefined: no install folder known.
 */
export function gearContentDb(e: Record<string, string | undefined>, target: "local" | "container", engineEnv: Record<string, string | undefined> = {}): string | undefined {
  if (target === "container") {
    const root = e.LAZARUSMUD_DATA || (e.LAZARUSMUD_WATCHDOG_ENV_FILE ? dirname(resolve(e.LAZARUSMUD_WATCHDOG_ENV_FILE)) : "");
    if (root) {
      const inside = engineEnv.CONTENT_DB_PATH?.trim();
      if (!inside) return resolve(root, "db", "content.db");
      const p = posix.normalize(inside);
      for (const [host, mount] of ENGINE_STATE_MOUNTS) {
        if (p.startsWith(`${mount}/`)) return resolve(root, host, ...p.slice(mount.length + 1).split("/"));
      }
      return undefined;
    }
  }
  return contentDbPath(e as NodeJS.ProcessEnv, resolve(REPO_DATA, "players.db"));
}

/** True when the folder (or the published world) holds the game data the review reads (the item list). */
export const hasGearData = (dir: string, contentDb?: string): boolean =>
  worldSource({ dataDir: dir, contentDb }).kind === "store" || existsSync(resolve(dir, "items.json"));

export type GearVerdict = "ok" | "fixed";
export interface GearReviewItem {
  id: number;
  name: string;
  description: string;
  look: GearLook;
  /** The fields the owner replaced (absent = the rules' read). */
  override?: Partial<GearLook>;
  verdict?: GearVerdict;
}
export interface GearReview {
  /** False while the data folder has no game data yet: the page says what to do instead of failing. */
  ready(): boolean;
  /** Every drawable item, in slot order, with the catalogue the pickers offer. */
  list(): Promise<{ items: GearReviewItem[]; pieces: Record<string, readonly string[]>; materials: readonly string[]; colours: Record<string, string> }>;
  /** One item drawn on the review character (large size); null = unknown id. `bare` draws nothing worn. `preview` = a
   *  candidate override drawn without saving it. */
  svg(id: number | "bare", preview?: unknown): Promise<string | null>;
  /** Replace an item's override (null clears it) and mark it reviewed. */
  fix(id: number, override: Partial<GearLook> | null): Promise<GearReviewItem>;
  /** Mark an item right (or clear the mark). */
  mark(id: number, verdict: "ok" | null): Promise<GearReviewItem>;
  /** Mark several unmarked items right at once ("the rest look right"); items already fixed keep their mark. */
  markMany(ids: number[]): Promise<GearReviewItem[]>;
}

const SLOT_ORDER = ["torso", "head", "legs", "feet", "hands", "arms", "back", "waist", "neck", "offhand", "weapon", "wrist", "ears", "finger"];
const FIELDS = new Set(["piece", "mat", "main", "trim", "glow", "decal", "two"]);
const HEX = /^#[0-9a-f]{6}$/i;

/** Only the fields the engine's override loader accepts, each checked against the catalogue. */
export function cleanOverride(o: unknown, pieces: Record<string, readonly string[]>, materials: readonly string[], slot: string): Partial<GearLook> {
  if (!o || typeof o !== "object") throw new Error("The change was not understood. Reload Game › Avatar gear and try again.");
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (!FIELDS.has(k) || v === undefined || v === null || v === "") continue;
    if (k === "piece" && !(pieces[slot] ?? []).includes(String(v))) throw new Error(`The shape ${String(v)} cannot be used for the ${slot} slot. Pick a shape from the Shape list.`);
    if (k === "mat" && !materials.includes(String(v))) throw new Error(`${String(v)} is not a material the game draws. Pick one from the Material list.`);
    if ((k === "main" || k === "trim" || k === "glow") && !HEX.test(String(v))) throw new Error(`${k === "main" ? "The main colour" : k === "trim" ? "The trim colour" : "The glow"} must be a colour from the list, written like #c0c0c0.`);
    if (k === "decal" && !["spike", "skull", "rune"].includes(String(v))) throw new Error(`${String(v)} is not a mark the game draws. Pick spikes, skull, rune or as drawn.`);
    out[k] = k === "two" ? v === true : v;
  }
  return out as Partial<GearLook>;
}

function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, file);
}

/**
 * The review, loaded on first use (the game data takes a moment). `dir` = the data folder (default the engine's), where the
 * sidecar files live; `contentDb` = the server's published world, read instead of the folder's JSON when it exists.
 */
export function gearReview(dir: string = DEFAULT_DATA, contentDb?: string): GearReview {
  const overridesFile = resolve(dir, "avatar-gear-overrides.json");
  const marksFile = resolve(dir, "avatar-gear-review.json");
  let state: Promise<{
    items: ItemTemplate[];
    byId: Map<number, ItemTemplate>;
    pieces: Record<string, readonly string[]>;
    materials: readonly string[];
    svg: (gear: GearLook[]) => string;
  }> | null = null;

  const readMarks = (): Record<string, GearVerdict> =>
    existsSync(marksFile) ? (JSON.parse(readFileSync(marksFile, "utf8")) as Record<string, GearVerdict>) : {};
  const readOverrides = (): Record<string, Partial<GearLook>> =>
    existsSync(overridesFile) ? (JSON.parse(readFileSync(overridesFile, "utf8")) as Record<string, Partial<GearLook>>) : {};

  const load = () =>
    (state ??= (async () => {
      if (!hasGearData(dir, contentDb)) throw new Error("No game data found. Add your game data, then reload Game › Avatar gear.");
      const world = worldSource({ dataDir: dir, contentDb });
      const game = world.kind === "store" ? buildGameData(readStoreRaw(world.contentDb)) : loadGameData(dir);
      setGearOverrides(loadGearOverrides(dir));
      // The client's gear vocabulary, loaded from the web-client source (the console runs under tsx from the working tree).
      const gearMod = (await import(pathToFileURL(resolve(WEB_AVATAR, "gear.ts")).href)) as {
        PIECES: Record<string, readonly string[]>;
        MATERIALS: readonly string[];
      };
      const items = [...game.items.values()].filter((it) => it.type === 1 || (it.type === 0 && it.wornOn > 0));
      return {
        items,
        byId: new Map(items.map((it) => [it.id as unknown as number, it])),
        pieces: gearMod.PIECES,
        materials: gearMod.MATERIALS,
        svg: (gear: GearLook[]) => lookCardSvg(gear[0]),
      };
    })().catch((e: unknown) => { state = null; throw e; })); // a failed load (data added later) is tried again

  const entry = (it: ItemTemplate, overrides: Record<string, Partial<GearLook>>, marks: Record<string, GearVerdict>): GearReviewItem | null => {
    const look = gearLook(it, it.type === 1);
    if (!look) return null;
    const id = it.id as unknown as number;
    return { id, name: it.name, description: (it.description ?? []).join(" "), look, override: overrides[id], verdict: marks[id] };
  };

  const one = async (id: number): Promise<GearReviewItem> => {
    const s = await load();
    const it = s.byId.get(id);
    const e = it && entry(it, readOverrides(), readMarks());
    if (!e) throw new Error(`The game does not draw an item numbered ${id}. Reload Game › Avatar gear.`);
    return e;
  };

  return {
    ready: () => hasGearData(dir, contentDb),
    async list() {
      const s = await load();
      const overrides = readOverrides();
      const marks = readMarks();
      const items = s.items.map((it) => entry(it, overrides, marks)).filter((e): e is GearReviewItem => e !== null);
      items.sort((a, b) => SLOT_ORDER.indexOf(a.look.slot) - SLOT_ORDER.indexOf(b.look.slot) || a.id - b.id);
      return { items, pieces: s.pieces, materials: s.materials, colours: COLOUR_HEX };
    },
    async svg(id, preview) {
      const s = await load();
      if (id === "bare") return s.svg([]);
      const it = s.byId.get(id);
      const look = it && gearLook(it, it.type === 1);
      if (!look) return null;
      return s.svg([preview === undefined ? look : { ...look, ...cleanOverride(preview, s.pieces, s.materials, look.slot) }]);
    },
    async fix(id, override) {
      const s = await load();
      const it = s.byId.get(id);
      const before = it && gearLook(it, it.type === 1);
      if (!it || !before) throw new Error(`The game does not draw an item numbered ${id}. Reload Game › Avatar gear.`);
      const overrides = readOverrides();
      if (override === null) delete overrides[id];
      else {
        const clean = cleanOverride(override, s.pieces, s.materials, before.slot);
        if (Object.keys(clean).length) overrides[id] = clean;
        else delete overrides[id];
      }
      writeJson(overridesFile, overrides);
      setGearOverrides(loadGearOverrides(dir));
      const marks = readMarks();
      if (overrides[id]) marks[id] = "fixed";
      else delete marks[id];
      writeJson(marksFile, marks);
      return one(id);
    },
    async mark(id, verdict) {
      await one(id);
      const marks = readMarks();
      if (verdict) marks[id] = verdict;
      else delete marks[id];
      writeJson(marksFile, marks);
      return one(id);
    },
    async markMany(ids) {
      const s = await load();
      const known = ids.filter((id) => s.byId.has(id));
      const marks = readMarks();
      for (const id of known) marks[id] ??= "ok";
      writeJson(marksFile, marks);
      const overrides = readOverrides();
      return known.map((id) => entry(s.byId.get(id)!, overrides, marks)).filter((e): e is GearReviewItem => e !== null);
    },
  };
}

const esc = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/**
 * One look as a small card (owner s380: text only until v2): the piece, material and slot in words, then a swatch for each
 * colour it has (main, trim, glow), and the decal and two-handed marks. No look = "Nothing worn". Same 96x144 box as the old
 * large sprite at scale 2, so the tab's layout is unchanged.
 */
export function lookCardSvg(look: GearLook | undefined): string {
  const W = 96, H = 144;
  const lines: string[] = [];
  const text = (y: number, t: string, size = 11, weight = "normal", x = 6) =>
    lines.push(`<text x="${x}" y="${y}" font-family="sans-serif" font-size="${size}" font-weight="${weight}" fill="#ddd">${esc(t)}</text>`);
  if (!look) {
    text(20, "Nothing worn");
  } else {
    text(18, look.piece, 13, "bold");
    text(34, look.mat);
    text(48, look.slot);
    let y = 60;
    for (const [label, hex] of [["main", look.main], ["trim", look.trim], ["glow", look.glow]] as const) {
      if (!hex || !HEX.test(hex)) continue;
      lines.push(`<rect x="6" y="${y}" width="16" height="12" fill="${hex}" stroke="#888"/>`);
      text(y + 10, label, 10, "normal", 26);
      y += 16;
    }
    if (look.decal) { text(y + 10, `decal: ${look.decal}`, 10); y += 14; }
    if (look.two) text(y + 10, "two hands", 10);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#222"/>${lines.join("")}</svg>`;
}
