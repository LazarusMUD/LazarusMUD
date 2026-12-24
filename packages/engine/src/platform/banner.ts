/**
 * SYS-platform-beta/sysop-banner (owner s344, mmud/docs/ideas/platform-audit.md "Sysop branding"): the sysop's banner image on the
 * sign-in and character-select screens, in place of the product wordmark. Client branding, not game content (ADR-0021).
 *
 * Storage: the bytes live in the player DB (`brand_assets`), so a backup carries them and the CLI (inside the engine's
 * container) can write them while the server reads them. The console uploads base64 on the CLI's stdin. The server answers
 * `GET /banner/<sha>.<ext>` with the bytes (immutable: a new upload is a new name); `serverFacts.banner` names the path.
 *
 * Uploads: PNG, JPEG, WebP or GIF, read from their magic bytes (never the file name). No SVG: it can carry scripts. At most
 * `BANNER_MAX_BYTES` and `BANNER_MAX_W` x `BANNER_MAX_H` pixels.
 */
import { createHash } from "node:crypto";
import type { SettingsStore } from "../data/db/stores/settings.js";
import { parseAnsi, renderAnsiPng } from "./ansiArt.js";
import { BANNER_ANIMATED_KEY, BANNER_EFFECT_KEY, checkAnimatedSettings, checkBannerEffect } from "./bannerAnimated.js";

export const BANNER_ASSET = "banner";
// cap: input banner upload size
export const BANNER_MAX_BYTES = 1024 * 1024;
// cap: input banner width
export const BANNER_MAX_W = 1440;
// cap: input banner height
export const BANNER_MAX_H = 480;
/** Setting: "1" = pixel art (the client may scale it up, sharp). */
export const BANNER_PIXEL_ART_KEY = "banner.pixelArt";
/** Setting: "0" = hide the powered-by line under the banner (shown by default). */
export const BANNER_POWERED_BY_KEY = "banner.poweredBy";

export type BannerMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
export const BANNER_EXT: Record<BannerMime, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

export interface ImageFacts {
  mime: BannerMime;
  width: number;
  height: number;
}

const u16be = (b: Uint8Array, i: number): number => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number): number => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number): number => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number): number => ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
const ascii = (b: Uint8Array, i: number, n: number): string => String.fromCharCode(...b.subarray(i, i + n));

/** The image's type and pixel size from its header; null = not a PNG, JPEG, WebP or GIF we can read. */
export function sniffImage(b: Uint8Array): ImageFacts | null {
  if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG" && ascii(b, 12, 4) === "IHDR") {
    return { mime: "image/png", width: u32be(b, 16), height: u32be(b, 20) };
  }
  if (b.length >= 10 && (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a")) {
    return { mime: "image/gif", width: u16le(b, 6), height: u16le(b, 8) };
  }
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const kind = ascii(b, 12, 4);
    if (kind === "VP8X") return { mime: "image/webp", width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
    if (kind === "VP8L" && b[20] === 0x2f) {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return { mime: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (kind === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      return { mime: "image/webp", width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
    }
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // JPEG: walk the segments to the first start-of-frame (SOF0..SOF15 bar DHT/JPG/DAC).
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = u16be(b, i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { mime: "image/jpeg", width: u16be(b, i + 7), height: u16be(b, i + 5) };
      }
      if (len < 2) return null;
      i += 2 + len;
    }
  }
  return null;
}

/** Checks an upload; the reason is the sysop's (plain words, one idea). */
export function checkBanner(bytes: Uint8Array): { ok: true; facts: ImageFacts } | { ok: false; reason: string } {
  if (bytes.length === 0) return { ok: false, reason: "The file is empty." };
  if (bytes.length > BANNER_MAX_BYTES) return { ok: false, reason: "The image can be at most 1 MB." };
  const facts = sniffImage(bytes);
  if (!facts) return { ok: false, reason: "Use a PNG, JPG, WebP or GIF image." };
  if (facts.width < 1 || facts.height < 1) return { ok: false, reason: "That image has no size." };
  if (facts.width > BANNER_MAX_W || facts.height > BANNER_MAX_H) {
    return { ok: false, reason: `The image can be at most ${BANNER_MAX_W} x ${BANNER_MAX_H} pixels (this one is ${facts.width} x ${facts.height}).` };
  }
  return { ok: true, facts };
}

/**
 * SYS-platform-beta/sysop-banner-ansi: a `.ANS` upload, drawn into a PNG (ansiArt.ts). The PNG is what is stored and served;
 * the `.ANS` file is not kept. Always shown as pixel art.
 */
export function checkAnsiBanner(bytes: Uint8Array): { ok: true; facts: ImageFacts; png: Buffer; cols: number; rows: number } | { ok: false; reason: string } {
  if (bytes.length === 0) return { ok: false, reason: "The file is empty." };
  if (bytes.length > BANNER_MAX_BYTES) return { ok: false, reason: "The ANSI file can be at most 1 MB." };
  if (sniffImage(bytes)) return { ok: false, reason: "That file is an image. Choose it as an image, not as ANSI art." };
  const parsed = parseAnsi(bytes);
  if (!parsed.ok) return parsed;
  const { png, width, height } = renderAnsiPng(parsed.grid);
  return { ok: true, facts: { mime: "image/png", width, height }, png, cols: parsed.grid.cols, rows: parsed.grid.rows };
}

export const bannerSha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/** What the client is told: where the image is and its pixel size. */
export interface BannerFacts {
  path: string;
  width: number;
  height: number;
  pixelArt: boolean;
  /**
   * SYS-platform-beta/sysop-banner-animated-console: the animated banner's settings string (bannerAnimated.ts), shown on the
   * sign-in and character screens; the image above is its still. Absent = a plain image.
   */
  animated?: string;
}

export const bannerPath = (sha: string, mime: string): string => `/banner/${sha}.${BANNER_EXT[mime as BannerMime] ?? "bin"}`;

type BannerDb = { settings: Pick<SettingsStore, "serverSettings" | "brandAsset"> };

export function bannerFacts(db: BannerDb): BannerFacts | null {
  const a = db.settings.brandAsset(BANNER_ASSET);
  if (!a) return null;
  const settings = db.settings.serverSettings();
  const facts: BannerFacts = { path: bannerPath(a.sha, a.mime), width: a.width, height: a.height, pixelArt: settings[BANNER_PIXEL_ART_KEY] === "1" };
  // Checked again on the way out: a hand-edited setting that no longer passes shows the still alone.
  const anim = settings[BANNER_ANIMATED_KEY] ? checkAnimatedSettings(settings[BANNER_ANIMATED_KEY]) : null;
  if (anim?.ok) facts.animated = anim.value;
  return facts;
}

/** The powered-by line under the banner: on unless the sysop hid it. */
export const bannerPoweredBy = (db: { settings: Pick<SettingsStore, "serverSettings"> }): boolean => db.settings.serverSettings()[BANNER_POWERED_BY_KEY] !== "0";

/** `GET /banner/<sha>.<ext>`: the sha of the asked-for file, or null for any other path. */
export function bannerRequestSha(pathname: string): string | null {
  const m = /^\/banner\/([0-9a-f]{16})\.(png|jpg|webp|gif)$/.exec(pathname);
  return m ? m[1] : null;
}

/**
 * SYS-platform-beta/sysop-banner-animated-effects: the effect played over the animated banner (bannerAnimated.ts BANNER_EFFECTS).
 * "none" when unset; a hand-edited value that no longer passes is also none. It applies to the built-in default banner too,
 * so it is told to the client on its own, not inside `banner`.
 */
export const bannerEffect = (db: { settings: Pick<SettingsStore, "serverSettings"> }): string => checkBannerEffect(db.settings.serverSettings()[BANNER_EFFECT_KEY]) ?? "none";
