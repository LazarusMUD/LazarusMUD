import { createContext } from "react";
import { BEARDS, safeBeard, type AvatarLook, type AvatarPicks } from "@lazarus/automation/model/avatar/look";

export { lookOf, pickFields, picksOf, type AvatarLook, type AvatarPicks } from "@lazarus/automation/model/avatar/look";

/**
 * The avatar's size on screen: `large` in creation, the picker and the look card, `base` on the in-game panel (owner s291).
 * The v1 browser-drawn sprites are gone (owner s380); v2 comes from an installed avatar pack.
 */
export type AvatarSize = "base" | "large";

/**
 * v2 draws here: SYS-platform-beta/avatar-pack-installer. Until a pack exists these draw nothing, and callers only mount
 * them while the server has avatars (`useAvatarsOn`), so no empty box shows.
 */
export function Avatar(_props: { look: AvatarLook; name: string; size?: AvatarSize; scale?: number; className?: string }) {
  return null;
}

/** A player the game shows only as or a text block: v2 draws here (SYS-platform-beta/avatar-pack-installer). */
export function Silhouette(_props: { size?: AvatarSize; scale?: number; className?: string }) {
  return null;
}

/** Another player's avatar as `look` shows them (null = the silhouette): v2 draws here (SYS-platform-beta/avatar-pack-installer). */
export function OtherAvatar(_props: { look: AvatarLook | null; name: string; size?: AvatarSize; scale?: number; className?: string }) {
  return null;
}

/** In the game: store the avatar's cosmetic picks on the host (the `avatarCosmetics` message); null outside a game socket. */
export const AvatarCosmeticsContext = createContext<((picks: AvatarPicks) => void) | null>(null);

const BEARD_LABEL: Record<(typeof BEARDS)[number], string> = { none: "None", stubble: "Stubble", moustache: "Moustache", short: "Short Beard", long: "Long Beard" };

/**
 * The cosmetic pick (SYS-platform-beta/avatar-cosmetics-format), shared by the creation wizard and the in-game panel: facial
 * hair ("" = the race default; avatar-facial-hair). A client cosmetic. The clothing colour picks were dropped (owner s296,
 * avatar-picker-revisit).
 */
export function AvatarPicksControls({ picks, onChange }: {
  picks: AvatarPicks;
  onChange: (picks: AvatarPicks) => void;
}) {
  return (
    <div className="avatar-picks">
      <label>
        Facial Hair
        <select value={picks.beard} onChange={(e) => onChange({ ...picks, beard: safeBeard(e.target.value) ?? "" })}>
          <option value="">Race Default</option>
          {BEARDS.map((b) => (
            <option key={b} value={b}>{BEARD_LABEL[b]}</option>
          ))}
        </select>
      </label>
    </div>
  );
}
