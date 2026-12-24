/**
 * SYS-platform-beta/sysop-banner (owner s344, platform-audit.md "Sysop branding"): the sysop's banner from the engine's public
 * `serverFacts`, shown on sign-in and the character list in place of the wordmark. null = none set (or not known yet): the
 * wordmark shows. Client branding, not game content (ADR-0021).
 */
import { useEffect, useSyncExternalStore } from "react";
import { resolveWsUrl } from "../wsUrl.js";
import type { BannerFacts } from "@lazarus/automation/model/brand/banner";

/** The banner facts and their parser live in `@lazarus/automation/model/brand/banner` (SYS-platform-beta/pkg-automation). */
export { parseBanner, type BannerFacts } from "@lazarus/automation/model/brand/banner";


export interface BrandState {
  banner: BannerFacts | null;
  /** The powered-by line under the banner. */
  poweredBy: boolean;
  /** SYS-platform-beta/sysop-banner-animated-effects: the effect over the animated banner (brand/bannerEffects.ts); absent = none. */
  effect?: string;
}


/**
 * The animated banner's settings as an object for the renderer, or null when the text is not base64url JSON of an object.
 * The renderer checks every key itself (afterglyph takeSettings), so this only decodes; it keeps the main bundle free of
 * the renderer's lazy chunk.
 */
export function decodeAnimated(s: string): Record<string, unknown> | null {
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    const o: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The image's URL: the path on the game server, whose origin is the WebSocket's (dev: ws://localhost:3400 -> http://...). */
export function bannerSrc(path: string, wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    return new URL(path, u.origin).toString();
  } catch {
    return path;
  }
}

/** The banner's URL on this page's game server; the bare path where there is no page (a node test). */
export function bannerUrl(path: string): string {
  return typeof location === "undefined" ? path : bannerSrc(path, resolveWsUrl(import.meta.env, location));
}

let current: BrandState = { banner: null, poweredBy: true, effect: "none" };
let asked = false;
const listeners = new Set<() => void>();
const same = (a: BrandState, b: BrandState) =>
  a.poweredBy === b.poweredBy && (a.effect ?? "none") === (b.effect ?? "none") && (a.banner === b.banner || (!!a.banner && !!b.banner && a.banner.path === b.banner.path && a.banner.pixelArt === b.banner.pixelArt && a.banner.animated === b.banner.animated));

let pinned = false;
/** The layout fixtures' stand-in banner (`/fixture?banner=1`): pinned, so no later server answer replaces it. */
export function fixtureBrand(next: BrandState): void {
  asked = true;
  pinned = false;
  setBrand(next);
  pinned = true;
}

/** A new answer from the server (every `serverFacts` the client reads lands here). */
export function setBrand(next: BrandState): void {
  if (pinned || same(current, next)) return;
  current = next;
  for (const fn of listeners) fn();
}

export const brandNow = (): BrandState => current;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** The banner for any page: asks the server once per page load, then follows later answers (a sign-in page's feed). */
export function useBrand(): BrandState {
  const state = useSyncExternalStore(subscribe, brandNow, brandNow);
  useEffect(() => {
    if (asked) return;
    asked = true;
    void import("../hooks/accountApi.js").then((m) => m.fetchServerFacts()).then((f) => {
      if (f) setBrand({ banner: f.banner, poweredBy: f.bannerPoweredBy, effect: f.bannerEffect });
    }).catch(() => { /* keep the wordmark */ });
  }, []);
  return state;
}

/**
 * SYS-platform-beta/sysop-banner-ansi-scale (owner s560 pick C, "snapped fit"): the scale for a pixel-art banner. It is the
 * largest that fits the box where every art pixel covers a whole number of screen pixels, so the pixels stay even: on a
 * 3x phone 2/3, on a 2x desktop sign-in card 1/2. Where no such step fits (a 1x screen and a box narrower than the art)
 * it fits the box instead, pixels uneven (owner s560, `sysop-banner-1x-screen-overhang`: "Fit on 1x only"), so it never
 * overhangs.
 */
export function snappedBannerScale(width: number, height: number, boxW: number, boxH: number, dpr: number): number {
  const ratio = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  const fit = Math.min(boxW / width, boxH / height);
  const steps = Math.floor(fit * ratio + 1e-6);
  return steps >= 1 ? steps / ratio : fit;
}
