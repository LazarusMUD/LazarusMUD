/**
 * SYS-platform-beta/sysop-banner-animated (owner s373): the run loop behind `AnimatedBanner`, kept free of React and of
 * browser globals so a node test can drive it with fakes. It loads the renderer, starts it, pauses it while the tab is hidden
 * or the canvas is off screen, and calls `onFallback` (once) when the picture cannot be drawn: the import or the start
 * throws, WebGL 2 is missing, or the GL context is lost. The canvas is transparent, so the skin's own background (a
 * gradient on the sign-in page) is the backdrop. On a light skin the renderer edges each letter in a thin dark outline (`setLight`).
 */
import type { GlyphArt, GlyphArtOptions } from "./glyph/afterglyph.js";

export interface GlyphModule {
  createGlyphArt(canvas: HTMLCanvasElement, options?: GlyphArtOptions): GlyphArt | null;
}

/** What the banner needs from the page; `browserEnv` is the real one. */
export interface BannerEnv {
  load(): Promise<GlyphModule>;
  docHidden(): boolean;
  onVisibility(cb: () => void): () => void;
  onInView(canvas: HTMLCanvasElement, cb: (inView: boolean) => void): () => void;
  /** Calls back now, and again when a skin or Slate and Dark change flips it, with whether the page behind the canvas is light. */
  onLight(el: Element, cb: (light: boolean) => void): () => void;
}

export function runGlyphBanner(
  canvas: HTMLCanvasElement,
  opts: { text?: string; settings?: Record<string, unknown> },
  env: BannerEnv,
  onFallback: () => void,
): () => void {
  let disposed = false;
  let art: GlyphArt | null = null;
  let inView = true;
  let light = false;
  const offs: Array<() => void> = [];

  const teardown = () => {
    disposed = true;
    for (const off of offs.splice(0)) off();
    try { art?.destroy(); } catch { /* already gone */ }
    art = null;
  };
  const fail = () => {
    if (disposed) return;
    teardown();
    onFallback();
  };
  const sync = () => {
    if (!art) return;
    try {
      if (inView && !env.docHidden()) art.start();
      else art.stop();
    } catch {
      fail();
    }
  };

  offs.push(env.onVisibility(sync));
  offs.push(env.onInView(canvas, (v) => { inView = v; sync(); }));
  offs.push(env.onLight(canvas, (v) => { light = v; art?.setLight(v); }));
  const lost = (e: Event) => { e.preventDefault(); fail(); };
  canvas.addEventListener("webglcontextlost", lost);
  offs.push(() => canvas.removeEventListener("webglcontextlost", lost));

  env.load().then((mod) => {
    if (disposed) return;
    const made = mod.createGlyphArt(canvas, opts.text === undefined ? { settings: opts.settings } : { text: opts.text, settings: opts.settings });
    if (!made) { fail(); return; }
    art = made;
    art.setLight(light);
    sync();
  }).catch(fail);

  return () => { if (!disposed) teardown(); };
}

export const browserEnv: BannerEnv = {
  load: () => import("./glyph/afterglyph.js") as Promise<GlyphModule>,
  docHidden: () => document.hidden,
  onVisibility(cb) {
    document.addEventListener("visibilitychange", cb);
    return () => document.removeEventListener("visibilitychange", cb);
  },
  onInView(canvas, cb) {
    if (typeof IntersectionObserver === "undefined") return () => {};
    const io = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last) cb(last.isIntersecting);
    });
    io.observe(canvas);
    return () => io.disconnect();
  },
  // The skin names its side in CSS (`color-scheme`), and every skin or Slate and Dark change is an attribute on <html>.
  onLight(canvas, cb) {
    const tell = () => cb(getComputedStyle(canvas).colorScheme === "light");
    tell();
    const mo = new MutationObserver(tell);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin", "data-vellum"] });
    return () => mo.disconnect();
  },
};
