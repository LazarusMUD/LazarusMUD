import { useEffect, useReducer } from "react";
import { Icon } from "../components/Icon.js";
import type { AvatarLook } from "@lazarus/automation/model/avatar/look";
import { OtherAvatar } from "./Avatar.js";
import { useAvatarsOn } from "./shown.js";

/** How long the card stays up after a look (client detail, s296). */
// cap: engineering how long the card stays up
export const LOOK_CARD_MS = 20_000;

type Card = { name: string; look: AvatarLook | null; room: string | null; n: number; at: number };

/**
 * Cards closed with ×. Kept off the component, like the arrival time on the card, so a remount (the desktop / phone layout
 * switch) neither reopens a closed card nor restarts its timer (s296 live pass).
 */
const dismissed = new WeakSet<Card>();

/**
 * The card beside the terminal after `look <player>` (SYS-platform-beta/avatar-others-look): that player's large avatar as the
 * description just printed them (the silhouette for or a text block), with the header's name. It sits in the
 * terminal's corner, never over the input. Closes on ×, on a move, or LOOK_CARD_MS after the look; the next look reopens it.
 */
export function LookCard({ card, room, now = Date.now }: {
  card: Card | null | undefined;
  /** The player's room now (`currentRoomId`). */
  room: string | null;
  /** The clock (tests). */
  now?: () => number;
}) {
  const [, redraw] = useReducer((x: number) => x + 1, 0);
  const avatars = useAvatarsOn();
  const left = card ? card.at + LOOK_CARD_MS - now() : 0;
  const live = left > 0;
  useEffect(() => {
    if (!card || !live) return;
    const t = setTimeout(redraw, card.at + LOOK_CARD_MS - now());
    return () => clearTimeout(t);
  }, [card, live, now]);
  // Avatars off (the server, or Settings → Avatars): the terminal's text is the whole look, as in the game.
  if (!avatars || !card || !live || dismissed.has(card) || card.room !== room) return null;
  return (
    <aside className="look-card" aria-label={`${card.name}, as you see them`}>
      <button className="look-card-x" aria-label="Close" title="Close" onClick={() => (dismissed.add(card), redraw())}><Icon name="x" size={16} /></button>
      <OtherAvatar look={card.look} name={card.name} size="large" scale={2} />
      <span className="look-card-name">{card.name}</span>
    </aside>
  );
}
