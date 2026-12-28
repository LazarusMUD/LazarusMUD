/**
 * SYS-platform-beta/sysop-banner-animated (owner s373): a word drawn in animated glyphs on a canvas, in the banner's box
 * (`--banner-max-w` x `--banner-max-h`, screens.css; the 3:1 shape is kept, never stretched). The renderer is a separate
 * lazy chunk (afterglyph, MIT; brand/glyph/). `still` shows instead under reduced motion (live), without WebGL 2, when the
 * import or start fails and when the GL context is lost. It pauses while the tab is hidden or the banner is off screen. The
 * canvas is transparent: the skin's own background shows through as the backdrop. The canvas is hidden from assistive tech; the wrapper is the
 * image, named by the system name or the product name. Client branding, not game content (ADR-0021).
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { browserEnv, runGlyphBanner, type BannerEnv } from "./glyphBanner.js";
import { parseEffect, runBannerEffect } from "./bannerEffects.js";
import { PRODUCT_NAME, useSystemName } from "./systemName.js";

const REDUCED = "(prefers-reduced-motion: reduce)";
const reducedNow = (): boolean => typeof globalThis.matchMedia === "function" && globalThis.matchMedia(REDUCED).matches;
const subscribeReduced = (fn: () => void): (() => void) => {
  if (typeof globalThis.matchMedia !== "function") return () => {};
  const mq = globalThis.matchMedia(REDUCED);
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
};

export function AnimatedBanner({
  text,
  settings,
  still,
  effect,
  env = browserEnv,
}: {
  /** The word to draw; without it the settings name the source (`_x` a word, `_t` a template). */
  text?: string;
  settings?: Record<string, unknown>;
  still: ReactNode;
  /** Owner s630: the effect played over the letters (bannerEffects.ts); none or absent = today's banner, no second canvas. */
  effect?: string;
  /** The page hooks; a test passes fakes. */
  env?: BannerEnv;
}) {
  const label = useSystemName() || PRODUCT_NAME;
  const reduced = useSyncExternalStore(subscribeReduced, reducedNow, reducedNow);
  const settingsKey = JSON.stringify(settings ?? {});
  const [failed, setFailed] = useState<string | null>(null);
  const runKey = glyphRunKey(text, settingsKey, effect);
  const showStill = reduced || failed === runKey;
  return (
    <div className="glyph-banner" role="img" aria-label={label}>
      {showStill ? stillBox(text, still) : <GlyphCanvas key={runKey} text={text} settings={settings} effect={effect} env={env} onFail={() => setFailed(runKey)} />}
    </div>
  );
}

/** Owner s861: the still is the same size as the moving banner. The default word's still is the whole 3:1 frame, so it
 *  sits in the same middle-half box as the canvas (.glyph-banner-word); a sysop's own still keeps its own box. */
const stillBox = (text: string | undefined, still: ReactNode): ReactNode =>
  text === undefined ? still : <div className="glyph-banner-word">{still}</div>;

/** SYS-platform-beta/banner-effect-live-switch (s631): turning the effect on or off changes the markup (a bare canvas or
 * the stack of two), so React makes a new GL canvas; the renderer runs once per mount, so the key carries whether an
 * effect is on and the whole picture restarts. Switching between two effects keeps the canvas. */
export const glyphRunKey = (text: string | undefined, settingsKey: string, effect: string | undefined): string =>
  `${text ?? ""}|${settingsKey}|${parseEffect(effect) ? "fx" : ""}`;

function GlyphCanvas({ text, settings, effect, env, onFail }: { text?: string; settings?: Record<string, unknown>; effect?: string; env: BannerEnv; onFail: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const failRef = useRef(onFail);
  failRef.current = onFail;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    return runGlyphBanner(canvas, { text, settings }, env, () => failRef.current());
    // the parent remounts this component (key) when the text or settings change
  }, []);
  const fxRef = useRef<HTMLCanvasElement>(null);
  const fx = parseEffect(effect) ? effect : undefined;
  useEffect(() => {
    const gl = ref.current;
    const front = fxRef.current;
    if (!gl || !front || !fx) return;
    return runBannerEffect(gl, front, fx, env);
  }, [fx]);
  // The default word fills only the middle of its 3:1 stage: its box gives up the empty top and bottom (.glyph-banner-word).
  const boxed = (picture: ReactNode) => (text === undefined ? picture : <div className="glyph-banner-word">{picture}</div>);
  if (!fx) return boxed(<canvas ref={ref} className="glyph-banner-canvas" aria-hidden="true" />);
  // Owner s630: the effect's 2D canvas sits exactly over the GL canvas, in the same box.
  return boxed(
    <div className="glyph-banner-stack" data-effect={fx}>
      <canvas ref={ref} className="glyph-banner-canvas" aria-hidden="true" />
      <canvas ref={fxRef} className="glyph-banner-fx" aria-hidden="true" />
    </div>,
  );
}
