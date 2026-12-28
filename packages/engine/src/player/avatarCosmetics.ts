/**
 * The avatar's cosmetic picks (SYS-platform-beta/avatar-cosmetics-format): a client cosmetic (ADR-0021: presentation, never
 * content) stored with the character as one JSON record, `{"v":1,"beard":"short"}`, each key present only when picked (an
 * absent beard = the race default). One versioned record so a later pick needs no migration. Nothing in the game reads it: only
 * the clients draw it. The clothing colour picks (`primary` / `secondary`) were dropped (owner s296, avatar-picker-revisit:
 * worn gear and its item colours set the clothes); a record that still holds them reads as its beard alone.
 */

/** Facial-hair styles (SYS-platform-beta/avatar-facial-hair): any race, any gender; "none" overrides a race's default beard. */
export const BEARDS = ["none", "stubble", "moustache", "short", "long"] as const;
export type Beard = (typeof BEARDS)[number];

export interface AvatarCosmetics {
  beard?: Beard;
}

/** A beard pick as stored, or "" for anything that isn't one. */
export function cleanBeard(v: unknown): Beard | "" {
  return typeof v === "string" && (BEARDS as readonly string[]).includes(v) ? (v as Beard) : "";
}

/** The picks from an untrusted message, sanitised; bad values are left out. */
export function cleanCosmetics(msg: { beard?: unknown }): AvatarCosmetics {
  const beard = cleanBeard(msg.beard);
  return beard ? { beard } : {};
}

/** The stored column value: "" when nothing is picked. */
export function formatCosmetics(c: AvatarCosmetics): string {
  const clean = cleanCosmetics(c);
  return Object.keys(clean).length ? JSON.stringify({ v: 1, ...clean }) : "";
}

/** The picks a stored value holds; anything unreadable is no picks. */
export function parseCosmetics(stored: string | null | undefined): AvatarCosmetics {
  if (!stored) return {};
  try {
    const o = JSON.parse(stored) as unknown;
    return o && typeof o === "object" ? cleanCosmetics(o as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
