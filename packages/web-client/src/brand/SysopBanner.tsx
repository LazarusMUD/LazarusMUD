/**
 * SYS-platform-beta/sysop-banner (owner s344, platform-audit.md "Sysop branding"): the heading of the sign-in and character
 * list cards. The sysop's banner when one is set. Owner s373 (row `SYS-platform-beta/sysop-banner-animated`): out of the
 * box the banner is the animated text "LazarusMUD" (AnimatedBanner; the still wordmark where it cannot animate) and it
 * replaces the NodeMMUD wordmark here. The banner fits its box (`--banner-max-w` x `--banner-max-h`, screens.css), keeps its
 * shape and is never stretched, cropped or scaled past its own size; a pixel-art banner may scale up, sharp. Its alt text is
 * the system name. The powered-by line sits under the banner, never on the art: the default one too (owner s456,
 * `about-default-powered-by`); the sysop's console toggle hides it under either.
 * A sysop's animated banner (`sysop-banner-animated-console`) plays their settings here, with their banner image as its still.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { AnimatedBanner } from "./AnimatedBanner.js";
import { PosterStill } from "./Wordmark.js";
import { bannerUrl, decodeAnimated, snappedBannerScale, useBrand } from "./banner.js";
import type { BannerFacts } from "./banner.js";
import { PRODUCT } from "./product.js";
import { PRODUCT_NAME, useSystemName } from "./systemName.js";

/** Owner s374 (`sysop-banner-animated-picks`): the default banner plays its intro, then settles in the prism look. */
export const DEFAULT_BANNER_SETTINGS = Object.freeze({ look: "prism", intro: true });

/** The line under the banner; it links to the About page. */
function PoweredByLine() {
  return <p className="powered-by">Powered by <a href="/about">{PRODUCT.name}</a></p>;
}

export function SysopBanner({ wordmarkWidth = 240 }: { wordmarkWidth?: number }) {
  const { banner, poweredBy, effect } = useBrand();
  const name = useSystemName();
  const [broken, setBroken] = useState<string | null>(null);
  if (!banner || broken === banner.path) {
    return (
      <div className="sysop-banner">
        <h1>
          <AnimatedBanner text={PRODUCT_NAME} settings={DEFAULT_BANNER_SETTINGS} effect={effect} still={<PosterStill width={wordmarkWidth} />} />
        </h1>
        {poweredBy && <PoweredByLine />}
      </div>
    );
  }
  const animated = banner.animated ? decodeAnimated(banner.animated) : null;
  const alt = name || PRODUCT_NAME;
  const onError = () => setBroken(banner.path);
  const image = banner.pixelArt ? (
    <PixelBannerImage banner={banner} alt={alt} onError={onError} />
  ) : (
    <img src={bannerUrl(banner.path)} width={banner.width} height={banner.height} alt={alt} draggable={false} onError={onError} />
  );
  return (
    <div className="sysop-banner">
      <h1>{animated ? <AnimatedBanner settings={animated} effect={effect} still={image} /> : image}</h1>
      {poweredBy && <PoweredByLine />}
    </div>
  );
}

/** How far a snapped banner may reach into its card's side padding, per side: a box a few px short of the next whole
 *  step would otherwise halve the art (ANSI Revival's phone card is 318 px; 2/3 of a 480-px banner needs 320). */
const PADDING_REACH = 8;

/** The banner box's limits in px: its content width (`fitW`; `w` adds up to PADDING_REACH of the card's side padding,
 *  for whole steps only) and `--banner-max-w` x `--banner-max-h` (which may be in dvh). */
function bannerBox(box: HTMLElement): { w: number; fitW: number; h: number } {
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;width:var(--banner-max-w);height:var(--banner-max-h)";
  box.appendChild(probe);
  const max = probe.getBoundingClientRect();
  probe.remove();
  const cs = getComputedStyle(box);
  const card = box.parentElement ? getComputedStyle(box.parentElement) : null;
  const reach = card ? Math.min(PADDING_REACH, parseFloat(card.paddingLeft) || 0) + Math.min(PADDING_REACH, parseFloat(card.paddingRight) || 0) : 0;
  const inner = box.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0");
  const cap = (v: number) => Math.min(v, max.width || v);
  return { w: cap(inner + reach), fitW: cap(inner), h: max.height || Infinity };
}

/**
 * SYS-platform-beta/sysop-banner-ansi-scale (owner s560, pick C): a pixel-art banner (every .ANS upload) is drawn at the
 * largest size that fits its box where each art pixel is a whole number of screen pixels (snappedBannerScale), so the
 * pixels stay even. Re-snapped when the box resizes or the screen's pixel ratio changes (browser zoom, another monitor).
 * Before the first measure the CSS fit (img.pixel) shows.
 */
function PixelBannerImage({ banner, alt, onError }: { banner: BannerFacts; alt: string; onError: () => void }) {
  const ref = useRef<HTMLImageElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const img = ref.current;
    const box = img?.closest<HTMLElement>(".sysop-banner");
    if (!img || !box) return;
    const snap = () => {
      const { w, fitW, h } = bannerBox(box);
      if (w <= 0) return; // a hidden view: keep the last width
      const dpr = window.devicePixelRatio || 1;
      const scale = snappedBannerScale(banner.width, banner.height, w, h, dpr);
      // owner s560 (sysop-banner-1x-screen-overhang): no whole step fits, so a plain fit, inside the content box
      const whole = Math.abs(scale * dpr - Math.round(scale * dpr)) < 1e-6;
      setWidth(banner.width * (whole ? scale : snappedBannerScale(banner.width, banner.height, fitW, h, dpr)));
    };
    snap();
    const observer = new ResizeObserver(snap);
    observer.observe(box);
    let media: MediaQueryList | null = null;
    const watchRatio = () => {
      media?.removeEventListener("change", onRatio);
      media = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`) ?? null;
      media?.addEventListener("change", onRatio);
    };
    const onRatio = () => {
      watchRatio();
      snap();
    };
    watchRatio();
    return () => {
      observer.disconnect();
      media?.removeEventListener("change", onRatio);
    };
  }, [banner.width, banner.height]);
  return (
    <img
      ref={ref}
      className={width === null ? "pixel" : "pixel snapped"}
      src={bannerUrl(banner.path)}
      width={banner.width}
      height={banner.height}
      style={width === null ? { aspectRatio: `${banner.width} / ${banner.height}` } : { width: `${width}px`, aspectRatio: `${banner.width} / ${banner.height}` }}
      alt={alt}
      draggable={false}
      onError={onError}
    />
  );
}
