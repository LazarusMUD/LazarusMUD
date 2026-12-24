// SYS-platform-beta/sysop-banner-effect-console-preview: the Banner card's preview plays the chosen Effect with the web
// client's own effect code (web-client/src/brand/bannerEffects.ts, a build-time import: one renderer, so the preview is
// the picture players see). Colours: the effect reads --fx1 / --fx2 from the page; the console shows the client's default
// skin's two (read from its skin.css, never copied here). Players see their own skin's.
import { parseEffect, runBannerEffect } from "@lazarus/web-client/brand/bannerEffects";
import type { BannerEnv } from "@lazarus/web-client/brand/glyphBanner";
import defaultSkinCss from "@lazarus/themes/ironbound.css?raw";

export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
export const reducedMotionNow = (): boolean => typeof matchMedia === "function" && matchMedia(REDUCED_MOTION).matches;

/** The effect layer shows for a real effect name, unless the sysop's browser asks to reduce motion. */
export const effectLayerOn = (effect: string | undefined, reduced: boolean): boolean => !reduced && !!effect && parseEffect(effect) !== null;

/** The default skin's effect colours, read from its stylesheet text. */
export function defaultSkinFx(css: string = defaultSkinCss): { fx1: string; fx2: string } {
  const get = (n: string) => new RegExp(`${n}:\\s*(#[0-9a-fA-F]{3,8})`).exec(css)?.[1] ?? "";
  return { fx1: get("--fx1"), fx2: get("--fx2") };
}

/** The page hooks the effect needs: it pauses while the tab is hidden or the preview is off screen. */
export const previewEnv: BannerEnv = {
  load: () => Promise.reject(new Error("the console loads the renderer itself")),
  docHidden: () => document.hidden,
  onVisibility(cb) {
    document.addEventListener("visibilitychange", cb);
    return () => document.removeEventListener("visibilitychange", cb);
  },
  onInView(canvas, cb) {
    if (typeof IntersectionObserver === "undefined") return () => {};
    const io = new IntersectionObserver((entries) => { const last = entries[entries.length - 1]; if (last) cb(last.isIntersecting); });
    io.observe(canvas);
    return () => io.disconnect();
  },
  // the console is dark, and the effect alone never asks
  onLight: () => () => {},
};

/** Start the effect on `front` over the `gl` canvas; returns the stop function. Nothing runs when the layer is off. */
export function startPreviewEffect(gl: HTMLCanvasElement, front: HTMLCanvasElement, effect: string | undefined, reduced = reducedMotionNow(), env: BannerEnv = previewEnv): () => void {
  if (!effectLayerOn(effect, reduced)) return () => {};
  const { fx1, fx2 } = defaultSkinFx();
  if (fx1) front.style.setProperty("--fx1", fx1);
  if (fx2) front.style.setProperty("--fx2", fx2);
  return runBannerEffect(gl, front, effect as string, env);
}
