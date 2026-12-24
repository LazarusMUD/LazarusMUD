/**
 * SYS-platform-beta/banner-allow-list-one-module: what the animated banner's glyph renderer accepts, in one place. The
 * renderer (web-client brand/glyph/afterglyph.js) validates and draws by these names; the engine checks the sysop's stored
 * settings string against them (platform/bannerAnimated.ts); the console lists the styles from them (Banner.tsx). Each
 * look, palette and template's content (preset, colours, mesh) stays in the renderer, keyed by these names.
 * Plain data, no imports: the client, the console and the engine all load it.
 */

/** Every renderer setting with its default, which also fixes its type. */
export const GLYPH_DEFAULTS: Readonly<Record<string, string | number | boolean>> = Object.freeze({
  density: 146, glow: 1, palette: "source", bg: "auto", tol: 0.16, invert: false, intro: true, camera: false, hud: false,
  format: "3:1", res: 1, three: false, spin: true, look: "signal", charset: "signal", custom: " .oO0@#", strokes: 1,
  shimmer: 1, outline: true, sat: 1.5, contrast: 1, scan: 0, grain: 1, fringe: 1, paper: false, showMask: false, alpha: true,
  lift: true, hue: 0, rainbow: 0, drift: 0, back: "#020205", c1: "#3a1c8f", c2: "#ff5fd2", c3: "#fff3b0", curve: 0,
  glitch: 0, rain: 0, mirror: "off", speed: 1, introStyle: "grow", caption: "",
});

/** Keys a caller can never change: the readouts and the caption line stay off, the canvas stays transparent. */
export const GLYPH_FORCED: readonly string[] = Object.freeze(["hud", "caption", "alpha"]);

/** The styles, by key and the name a sysop sees. */
export const GLYPH_LOOKS: readonly (readonly [key: string, label: string])[] = Object.freeze([
  ["signal", "Signal"], ["terminal", "Terminal"], ["matrix", "Matrix"], ["amber", "Amber CRT"], ["blueprint", "Blueprint"],
  ["halftone", "Halftone"], ["blocks", "Blocks"], ["vapor", "Vapor"], ["glitch", "Glitch"], ["prism", "Prism"], ["thermal", "Thermal"],
  ["gold", "Gold"], ["kaleido", "Kaleido"], ["newsprint", "Newsprint"], ["typewriter", "Typewriter"],
] as const);

/** The named colour sets (besides `source`, the picture's own colours, and `custom`). */
export const GLYPH_PALETTES: readonly string[] = Object.freeze([
  "night", "phosphor", "amber", "rose", "mono", "cyber", "vapor", "sunset", "ice", "gold", "forest", "thermal", "blood",
]);

/** The built-in pictures, by key and label (iris is the one painted picture; the rest are meshes). */
export const GLYPH_TEMPLATES: readonly (readonly [key: string, label: string])[] = Object.freeze([
  ["iris", "Iris"], ["planet", "Planet"], ["jelly", "Jellyfish"], ["helix", "Helix"], ["knot", "Knot"], ["heart", "Heart"],
  ["crystal", "Crystal"], ["amphora", "Amphora"], ["mushroom", "Mushroom"],
] as const);

/** The settings that take one of a list of words. */
export const GLYPH_ENUMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  bg: ["auto", "none", "dark", "light"], mirror: ["off", "two", "four"], introStyle: ["grow", "scan", "type", "centre", "dissolve"],
  format: ["4:5", "1:1", "9:16", "16:9", "3:1"],
  charset: ["signal", "ascii", "dense", "dots", "blocks", "lines", "digits", "binary", "custom"],
  palette: ["source", "custom", ...GLYPH_PALETTES],
});

/** The number settings that are bounded, [least, most]. */
export const GLYPH_RANGES: Readonly<Record<string, readonly [number, number]>> = Object.freeze({ density: [60, 240], res: [1, 2], speed: [0.25, 2] });
