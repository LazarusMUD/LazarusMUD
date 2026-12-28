/**
 * The LazarusMUD brand stills (`SYS-platform-beta/client-brand-icons`; owner s374 picks, `sysop-banner-animated-picks`): PNGs
 * by width, not a live canvas. Both are one frame of the animated banner in its signal look (afterglyph `renderAt(10)`,
 * after the intro; 1440 x 480), on a transparent background so every skin shows through.
 * - `Wordmark`: the word cropped tight (about 6.9:1), for headings and the game top bar (`client-brand-ansi-look`).
 * - `PosterStill`: the whole 3:1 frame, the animated banner's still (reduced motion, no WebGL 2), so it fills the same box.
 * Client branding only: game text that says MajorMUD stays as the game wrote it (ADR-0021).
 */
import { useEffect, useRef, useState } from "react";
import { browserEnv } from "./glyphBanner.js";
import { PRODUCT_NAME } from "./systemName.js";
import { publicUrl } from "../publicUrl.js";

/** The cropped mark's shape (1311 x 191 px of the 1440 x 480 frame). */
const MARK_RATIO = 1311 / 191;

export function Wordmark({ className, width = 300 }: { className?: string; width?: number }) {
  return (
    <img
      className={className ?? "wordmark"}
      src={publicUrl("/brand/lazarusmud-mark-24.png")}
      srcSet={[`${publicUrl("/brand/lazarusmud-mark-24.png")} 165w`, `${publicUrl("/brand/lazarusmud-mark-48.png")} 329w`, `${publicUrl("/brand/lazarusmud-mark-96.png")} 659w`].join(", ")}
      sizes={`${width}px`}
      width={width}
      height={Math.round(width / MARK_RATIO)}
      alt={PRODUCT_NAME}
      draggable={false}
    />
  );
}

/** The still's files by look, each with its width. Owner s861 pick (banner-light-still-and-spotlight, "Light-page picture"): on a
 *  light look the still is the picture the moving banner draws there, frozen; the dark-page picture is pale on paper. */
export const POSTER_FILES: Readonly<Record<"dark" | "light", readonly (readonly [string, number])[]>> = {
  dark: [["/brand/lazarusmud-poster-300.png", 300], ["/brand/lazarusmud-poster-600.png", 600], ["/brand/lazarusmud-poster-1200.png", 1200]],
  light: [["/brand/lazarusmud-poster-light-300.png", 300], ["/brand/lazarusmud-poster-light-600.png", 600], ["/brand/lazarusmud-poster-light-1002.png", 1002]],
};

/** Whether the page is light, read the way the moving banner reads it (the skin's `color-scheme`); dark where there is no page. */
const pageIsLight = (): boolean => typeof document !== "undefined" && getComputedStyle(document.documentElement).colorScheme === "light";

export function PosterStill({ width = 300 }: { width?: number }) {
  const ref = useRef<HTMLImageElement>(null);
  const [light, setLight] = useState(pageIsLight);
  // The same signal as the moving banner (glyphBanner onLight), so the still follows a skin or Slate and Dark change live.
  useEffect(() => (ref.current ? browserEnv.onLight(ref.current, setLight) : undefined), []);
  const files = POSTER_FILES[light ? "light" : "dark"];
  return (
    <img
      ref={ref}
      className="wordmark"
      src={publicUrl(files[0]![0])}
      srcSet={files.map(([f, w]) => `${publicUrl(f)} ${w}w`).join(", ")}
      sizes="min(100vw, 720px)"
      width={width}
      height={Math.round(width / 3)}
      alt={PRODUCT_NAME}
      draggable={false}
    />
  );
}
