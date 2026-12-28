/**
 * SYS-platform-beta/sysop-banner: the sysop banner facts from the engine's public `serverFacts`, and their parser. The
 * banner's browser state and hook stay in web-client `brand/banner.ts` (SYS-platform-beta/pkg-automation).
 */
export interface BannerFacts {
  /** The image's path on the game server (`/banner/<sha>.<ext>`). */
  path: string;
  width: number;
  height: number;
  pixelArt: boolean;
  /**
   * SYS-platform-beta/sysop-banner-animated-console: the sysop's animated banner, the renderer's settings string (checked by
   * the engine, platform/bannerAnimated.ts). It plays on the sign-in and character screens; the image is its still.
   */
  animated?: string;
}

/** Null unless it is a well-formed banner on this server's banner path (never a foreign URL). */
export function parseBanner(raw: unknown): BannerFacts | null {
  if (typeof raw !== "object" || raw === null) return null;
  const b = raw as Record<string, unknown>;
  const dim = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 4096 ? v : null);
  const w = dim(b.width);
  const h = dim(b.height);
  if (typeof b.path !== "string" || !/^\/banner\/[0-9a-f]{16}\.(png|jpg|webp|gif)$/.test(b.path) || w === null || h === null) return null;
  const out: BannerFacts = { path: b.path, width: w, height: h, pixelArt: b.pixelArt === true };
  if (typeof b.animated === "string" && /^[A-Za-z0-9_-]{1,4096}$/.test(b.animated)) out.animated = b.animated;
  return out;
}
