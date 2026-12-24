/** Types for the vendored afterglyph renderer (afterglyph.js; MIT, see LICENSE-afterglyph.txt). */

/** Every setting and its default; `hud`, `caption` and `alpha` are forced off and cannot be changed. */
export interface GlyphSettings {
  density: number; glow: number; palette: string; bg: string; tol: number; invert: boolean; intro: boolean; camera: boolean;
  hud: false; format: string; res: number; three: boolean; spin: boolean; look: string; charset: string; custom: string;
  strokes: number; shimmer: number; outline: boolean; sat: number; contrast: number; scan: number; grain: number;
  fringe: number; paper: boolean; showMask: boolean; alpha: false; lift: boolean; hue: number; rainbow: number;
  drift: number; back: string; c1: string; c2: string; c3: string; curve: number; glitch: number; rain: number;
  mirror: string; speed: number; introStyle: string; caption: "";
}

export type GlyphSettingsInput = Partial<Omit<GlyphSettings, "hud" | "caption" | "alpha">> & { _x?: string; _t?: string };

export interface GlyphArtOptions {
  /** Draw this word (the text source). Wins over `template`. */
  text?: string;
  /** A built-in template key: iris, planet, jelly, helix, knot, heart, crystal, amphora, mushroom. */
  template?: string;
  /** Starting settings (a parseSettings result also works: `_x` is the text, `_t` the template). */
  settings?: Record<string, unknown>;
  /** The backdrop behind the glyphs: a CSS colour that computes to rgb(). */
  back?: string;
}

export interface GlyphArt {
  start(): void;
  stop(): void;
  setBack(cssColour: string): void;
  /** The page behind is light: edge each letter in a thin dark outline. */
  setLight(on: boolean): void;
  setParams(partial: Record<string, unknown>): void;
  setText(text: string): void;
  setImage(source: HTMLImageElement | ImageBitmap): void;
  setFile(blob: Blob): Promise<void>;
  setTemplate(key: string): boolean;
  renderAt(seconds: number): void;
  snapshot(): Promise<Blob>;
  destroy(): void;
}

/** Null when WebGL 2 is missing or a shader fails to compile or link. */
export function createGlyphArt(canvas: HTMLCanvasElement, options?: GlyphArtOptions): GlyphArt | null;
export function parseSettings(str: string): Record<string, unknown>;
export function encodeSettings(obj: Record<string, unknown>): string;
export const DEFAULTS: Readonly<GlyphSettings>;
/** The keys this file holds content for (each look's preset, each palette's colours, each mesh template's arguments). The
 *  names it accepts are @lazarus/protocol/glyphAllowList; brand/animatedSettings.test.tsx checks every name has its content. */
export const CONTENT_KEYS: Readonly<{ looks: readonly string[]; palettes: readonly string[]; meshes: readonly string[] }>;
