/** SYS-platform-beta/sysop-banner-animated-effects: the effect names a server may send, and their check. The renderer stays in web-client `brand/bannerEffects.ts` (SYS-platform-beta/pkg-automation). */
export const EFFECT_NAMES = ["none", "spotlight-soft", "spotlight-bold", "backlight-glow", "backlight-two", "flames-low", "flames-tall", "stars-glints", "stars-night"] as const;
export type EffectName = (typeof EFFECT_NAMES)[number];

/** The effect name or "none"; used to read a server answer. */
export const checkEffectName = (v: unknown): EffectName => (EFFECT_NAMES as readonly unknown[]).includes(v) ? (v as EffectName) : "none";
