import { gearOf, type GearLook } from "./gear.js";

/** The avatar's look as the engine sends it (net/protocol.ts `AvatarLook`, SYS-platform-beta/avatar-compositor). */
export interface AvatarLook {
  race: string;
  className: string;
  hairLength: string;
  hairColor: string;
  eyeColor: string;
  /** SYS-platform-beta/avatar-gender-build; absent (older engines) draws the male build. */
  gender?: "male" | "female";
  /** A `BEARDS` word (SYS-platform-beta/avatar-facial-hair); absent = the race default. */
  beard?: Beard;
  /** Worn gear (SYS-platform-beta/avatar-gear-pieces); absent = underwear only. */
  gear?: GearLook[];
  /** Another player's full name, the avatar's seed (SYS-platform-beta/avatar-others-look); absent on the player's own look. */
  name?: string;
}

/** Facial-hair styles, as the engine stores them (player/avatarCosmetics.ts `BEARDS`). */
export const BEARDS = ["none", "stubble", "moustache", "short", "long"] as const;
export type Beard = (typeof BEARDS)[number];

/**
 * The cosmetic pick the player sets (avatar-cosmetics-format): "" = the race's default beard. The clothing colour picks were
 * dropped (owner s296, avatar-picker-revisit): worn gear and its item colours set the clothes.
 */
export interface AvatarPicks {
  beard: Beard | "";
}
/** A beard pick the avatar may use, else the race default. */
export const safeBeard = (v: unknown): Beard | undefined =>
  typeof v === "string" && (BEARDS as readonly string[]).includes(v) ? (v as Beard) : undefined;

/** The look's picks as the picks controls hold them. */
export const picksOf = (look: AvatarLook): AvatarPicks => ({ beard: look.beard ?? "" });

/** The non-empty picks, spread onto a look or a message. */
export const pickFields = (p: AvatarPicks) => ({
  ...(p.beard ? { beard: p.beard } : {}),
});

/** An `AvatarLook` from an untrusted message field; null when it isn't one. */
export function lookOf(v: unknown): AvatarLook | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
  if (!str("race") && !str("className")) return null;
  const beard = safeBeard(o.beard);
  const gender = o.gender === "female" ? "female" : o.gender === "male" ? "male" : undefined;
  const gear = gearOf(o.gear);
  return {
    race: str("race"), className: str("className"), hairLength: str("hairLength"), hairColor: str("hairColor"), eyeColor: str("eyeColor"),
    ...(gender ? { gender } : {}), ...(beard ? { beard } : {}),
    ...(gear.length ? { gear } : {}), ...(str("name") ? { name: str("name") } : {}),
  };
}
