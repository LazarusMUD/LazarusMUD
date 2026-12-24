/**
 * SYS-platform-beta/vellum-art-plates: the WebP build step for the Vellum book's art (Playwright's Chromium does the
 * encoding, as in make-icons.ts: no image tooling is assumed on the machine).
 *
 * Run from packages/web-client:
 *   npx tsx scripts/vellum-art.ts --plates <folder> [--icons <folder>] [--kinds <file.json>] [--nav <nav.json>]
 *
 *   --plates  drawings as `kind-<kind>.jpg|png` and `area-<slug>.jpg|png` (1440x520).
 *             kind-*, special-<mark>.* -> public/vellum/plates/      (shipped with the client)
 *             area-*  -> public/data/plates/        (BYO: named after game areas, never committed) + plates.json
 *   --icons   a folder holding `pewter/` and `chalk/` (or `acc-pewter/`, `acc-chalk/`), each with `ab-tab_*.png`
 *             -> public/vellum/icons/<set>/tab-<leaf>.webp; and the drawn trim where the folder holds it:
 *             `frame-gold.png` -> frame.webp, `ab-<key>.png` -> key-<key>.webp, `tok-<kind>.png` -> tok-<kind>.webp
 *   --kinds   the sysop's own {"<area name>": "<kind>"} list for areas the common words do not place (BYO, untracked).
 *   --nav     the area names (default .nav-cache/nav.json, the dev server's cache). Without it no plates.json is written.
 *
 * Each plate is written at the sizes and weight caps of PLATE_SIZES; quality steps down until the file fits its cap.
 */
import { chromium, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { FRAME_CAP_KB, FRAME_PX, ICON_CAP_KB, KEY_ICONS, KEY_PX, TOKENS, TOKEN_SIZE } from "../src/interface/vellum/art/chrome.js";
import { TAB_ICON_LEAVES, ICON_PX } from "../src/interface/vellum/art/icons.js";
import { KINDS, PLATE_SIZES, SPECIALS, buildTable, slugOf } from "../src/interface/vellum/art/plates.js";

const root = path.resolve(import.meta.dirname, "..");
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : process.argv[i + 1];
};
const KIND_OUT = path.join(root, "public/vellum/plates");
const AREA_OUT = path.join(root, "public/data/plates");
const ICON_OUT = path.join(root, "public/vellum/icons");
// The stream's file names for the tab drawings (mockup names), by leaf.
const ICON_SRC: Record<(typeof TAB_ICON_LEAVES)[number], string> = {
  place: "tab_place", character: "tab_char", shop: "tab_wares", spells: "tab_spells", map: "tab_map", party: "tab_party", manual: "tab_help", settings: "tab_settings", chat: "tab_chat",
};
// cap: measured: quality 82 holds the pen lines; under 34 the washes band, so a plate that still does not fit is an error
const QUALITY = { from: 0.82, to: 0.34, step: 0.06 };

const mime = (f: string): string => (f.endsWith(".png") ? "image/png" : "image/jpeg");

async function encode(page: Page, file: string, width: number, height: number, capBytes: number | null): Promise<Buffer> {
  const src = `data:${mime(file)};base64,${fs.readFileSync(file).toString("base64")}`;
  for (let q = QUALITY.from; q >= QUALITY.to - 1e-9; q -= QUALITY.step) {
    const b64 = await page.evaluate(
      async ({ src, width, height, q }) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = width;
        c.height = height;
        const g = c.getContext("2d")!;
        g.imageSmoothingQuality = "high";
        g.drawImage(img, 0, 0, width, height);
        return c.toDataURL("image/webp", q).split(",")[1];
      },
      { src, width, height, q },
    );
    const buf = Buffer.from(b64, "base64");
    if (capBytes === null || buf.length <= capBytes) return buf;
  }
  throw new Error(`${path.basename(file)} at ${width} px does not fit ${capBytes} bytes at the lowest quality`);
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto("about:blank");
let wrote = 0;

const plates = arg("plates");
const drawn = new Set<string>();
if (plates) {
  for (const f of fs.readdirSync(plates).sort()) {
    const m = /^(kind|area|special)-([a-z0-9-]+)\.(jpg|png)$/.exec(f);
    if (!m || m[2].endsWith("-720")) continue;
    const [, type, stem] = m;
    if (type === "kind" && !(KINDS as readonly string[]).includes(stem)) continue;
    if (type === "special" && !(SPECIALS as readonly string[]).includes(stem)) continue;
    const out = type === "area" ? AREA_OUT : KIND_OUT;
    fs.mkdirSync(out, { recursive: true });
    for (const s of PLATE_SIZES) {
      fs.writeFileSync(path.join(out, `${type}-${stem}${s.suffix}.webp`), await encode(page, path.join(plates, f), s.width, s.height, s.capKb * 1024));
      wrote++;
    }
    if (type === "area") drawn.add(stem);
  }
  const nav = arg("nav") ?? path.join(root, ".nav-cache/nav.json");
  if (fs.existsSync(nav)) {
    const names: string[] = JSON.parse(fs.readFileSync(nav, "utf8")).roomAreas?.names ?? [];
    const kindsFile = arg("kinds");
    const table = buildTable(names, drawn, kindsFile ? JSON.parse(fs.readFileSync(kindsFile, "utf8")) : {});
    const unplaced = [...drawn].filter((s) => !names.some((n) => slugOf(n) === s));
    // A drawing whose file name is not slugOf(an area name) would never be shown: stop, so it is renamed at the source.
    if (unplaced.length) throw new Error(`${unplaced.length} area drawings match no area name (file name must be slugOf(name)): ${unplaced.join(", ")}`);
    fs.mkdirSync(AREA_OUT, { recursive: true });
    fs.writeFileSync(path.join(AREA_OUT, "plates.json"), JSON.stringify(table));
    console.log(`plates.json: ${Object.keys(table.areas).length} areas listed`);
  } else console.log(`no area names at ${nav}: plates.json not written`);
}

const icons = arg("icons");
if (icons) {
  for (const set of ["pewter", "chalk"]) {
    const dir = [set, `acc-${set}`].map((d) => path.join(icons, d)).find((d) => fs.existsSync(d));
    if (!dir) throw new Error(`no ${set}/ or acc-${set}/ folder in ${icons}`);
    fs.mkdirSync(path.join(ICON_OUT, set), { recursive: true });
    for (const leaf of TAB_ICON_LEAVES) {
      fs.writeFileSync(path.join(ICON_OUT, set, `tab-${leaf}.webp`), await encode(page, path.join(dir, `ab-${ICON_SRC[leaf]}.png`), ICON_PX, ICON_PX, null));
      wrote++;
    }
    // The trim keeps its transparency (WebP carries it): the frame's opening, a token's outline.
    const trim: [string, string, number, number, number][] = [
      ["frame-gold.png", "frame.webp", FRAME_PX, FRAME_PX, FRAME_CAP_KB],
      ...KEY_ICONS.map((k): [string, string, number, number, number] => [`ab-${k}.png`, `key-${k}.webp`, KEY_PX, KEY_PX, ICON_CAP_KB]),
      ...TOKENS.map((k): [string, string, number, number, number] => [`tok-${k}.png`, `tok-${k}.webp`, TOKEN_SIZE.width, TOKEN_SIZE.height, ICON_CAP_KB]),
    ];
    for (const [from, to, w, h, capKb] of trim) {
      if (!fs.existsSync(path.join(dir, from))) continue;
      fs.writeFileSync(path.join(ICON_OUT, set, to), await encode(page, path.join(dir, from), w, h, capKb * 1024));
      wrote++;
    }
  }
}
await browser.close();
console.log(`${wrote} files written`);
