/**
 * SYS-platform-beta/sysop-banner-animated-console (owner s370/s373, mmud/docs/ideas/platform-audit.md "sysop-banner-animated"):
 * the sysop's animated banner. One settings string in the `banner.animated` server setting: the glyph renderer's share-link
 * encoding (base64url JSON), with `_x` (a word to draw) or `_t` (a built-in template). Its still is the ordinary banner
 * image (`brand_assets`, banner.ts): the console renders a frame the sysop picks and stores it with the settings.
 * Client branding, not game content (ADR-0021).
 *
 * The engine cannot import the client's renderer (it touches `document` at load); both read one allow-list,
 * `@lazarus/protocol/glyphAllowList` (SYS-platform-beta/banner-allow-list-one-module). No Node imports: the client loads
 * this file in its browser build.
 */
import * as ALLOW from "@lazarus/protocol/glyphAllowList";

/** Setting: the animated banner's settings string; unset = the banner (if any) is a plain image. */
export const BANNER_ANIMATED_KEY = "banner.animated";
/**
 * SYS-platform-beta/sysop-banner-animated-effects (owner s630): an effect played over any animated banner, the sysop's or
 * the built-in default. A separate server setting (not part of the settings string, which mirrors the renderer's allow-list).
 * Unset = none. The client draws them (web-client brand/bannerEffects.ts) and has the same list.
 */
export const BANNER_EFFECT_KEY = "banner.effect";
export const BANNER_EFFECTS = Object.freeze(["none", "spotlight-soft", "spotlight-bold", "backlight-glow", "backlight-two", "flames-low", "flames-tall", "stars-glints", "stars-night"]);

/** The effect named by a setting value or typed name: a known name, `none` for unset or empty; null = not an effect. */
export function checkBannerEffect(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return "none";
  return typeof v === "string" && BANNER_EFFECTS.includes(v) ? v : null;
}

/** The longest word the renderer draws (afterglyph textSource keeps 40 characters). */
// cap: input animated banner word, afterglyph keeps 40 chars
export const ANIMATED_TEXT_MAX = 40;
/** The longest settings string accepted (a full settings object is about 1 KB). */
// cap: input animated banner settings string, full set is about 1 KB
export const ANIMATED_SETTINGS_MAX = 4096;

/** Every renderer setting with its default, which also fixes its type (the one allow-list: @lazarus/protocol/glyphAllowList). */
export const GLYPH_DEFAULTS = ALLOW.GLYPH_DEFAULTS;

/**
 * Keys never stored. `hud`, `caption`, `alpha` are forced by the renderer (no text on the art; transparent canvas). `format`
 * and `res` are fixed by the banner box (3:1, 1440 x 480, the largest banner image). `showMask` is the editor's debug view.
 */
export const GLYPH_NEVER: readonly string[] = Object.freeze([...ALLOW.GLYPH_FORCED, "format", "res", "showMask"]);

export const GLYPH_PALETTES = ALLOW.GLYPH_PALETTES;
export const GLYPH_LOOKS: readonly string[] = Object.freeze(ALLOW.GLYPH_LOOKS.map(([key]) => key));
export const GLYPH_TEMPLATES: readonly string[] = Object.freeze(ALLOW.GLYPH_TEMPLATES.map(([key]) => key));

const stored = <T,>(o: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k]) => !GLYPH_NEVER.includes(k)));
/** The renderer's word settings the engine stores, plus `look` (the renderer checks a look against its own table). */
export const GLYPH_ENUMS: Readonly<Record<string, readonly string[]>> = Object.freeze({ ...stored(ALLOW.GLYPH_ENUMS), look: GLYPH_LOOKS });
export const GLYPH_RANGES: Readonly<Record<string, readonly [number, number]>> = Object.freeze(stored(ALLOW.GLYPH_RANGES));
const HEX_KEYS = new Set(["back", "c1", "c2", "c3"]);
const HEX6 = /^#[0-9a-f]{6}$/i;
const hasControl = (s: string): boolean => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

export type AnimatedCheck = { ok: true; value: string; settings: Record<string, string | number | boolean> } | { ok: false; reason: string };

function fromB64url(s: string): string {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
function toB64url(s: string): string {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Checks a settings string and gives back its canonical form: known keys of the right type only, enum values and colours
 * checked, number ranges clamped, defaults left out. It must name a word (`_x`) or a template (`_t`), not both.
 * The reason is the sysop's (plain words, one idea).
 */
export function checkAnimatedSettings(raw: string): AnimatedCheck {
  const str = raw.trim();
  if (!str) return { ok: false, reason: "The animated banner has no settings." };
  if (str.length > ANIMATED_SETTINGS_MAX || !/^[A-Za-z0-9_-]+$/.test(str)) return { ok: false, reason: "The animated banner's settings are unreadable." };
  let o: unknown;
  try {
    o = JSON.parse(fromB64url(str));
  } catch {
    return { ok: false, reason: "The animated banner's settings are unreadable." };
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return { ok: false, reason: "The animated banner's settings are unreadable." };
  const given = o as Record<string, unknown>;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(given)) {
    if (k === "_x" || k === "_t" || GLYPH_NEVER.includes(k) || !Object.prototype.hasOwnProperty.call(GLYPH_DEFAULTS, k)) continue;
    const def = GLYPH_DEFAULTS[k];
    if (typeof v !== typeof def) continue;
    if (typeof v === "number") {
      if (!Number.isFinite(v)) continue;
      const r = GLYPH_RANGES[k];
      const n = r ? Math.min(r[1], Math.max(r[0], v)) : v;
      if (n !== def) out[k] = n;
      continue;
    }
    if (typeof v === "string") {
      if (GLYPH_ENUMS[k] && !GLYPH_ENUMS[k].includes(v)) continue;
      if (HEX_KEYS.has(k) && !HEX6.test(v)) continue;
      if (k === "custom" && (v.length < 2 || v.length > 32 || hasControl(v))) continue;
    }
    // A look sets many keys, so it is kept even at its default name ("signal"): the keys after it are applied on top.
    if (v !== def || k === "look") out[k] = v as string | boolean;
  }
  const hasText = typeof given._x === "string";
  const hasTemplate = typeof given._t === "string";
  if (hasText && hasTemplate) return { ok: false, reason: "Choose a word or a picture to draw, not both." };
  if (hasText) {
    const text = (given._x as string).replace(/\s+/g, " ").trim();
    if (!text) return { ok: false, reason: "Type the word to draw." };
    if (text.length > ANIMATED_TEXT_MAX) return { ok: false, reason: `The word to draw can be at most ${ANIMATED_TEXT_MAX} characters.` };
    if (hasControl(text)) return { ok: false, reason: "The word to draw has a character the banner cannot show." };
    out._x = text;
  } else if (hasTemplate) {
    if (!GLYPH_TEMPLATES.includes(given._t as string)) return { ok: false, reason: "That picture is not one of the built-in pictures." };
    out._t = given._t as string;
  } else {
    return { ok: false, reason: "Choose a word or a picture to draw." };
  }
  return { ok: true, value: toB64url(JSON.stringify(out)), settings: out };
}
