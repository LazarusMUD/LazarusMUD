import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { PanelAvatar } from "../../modules/character.js";
import { useAvatarsOn } from "../../avatar/shown.js";

/**
 * SYS-platform-beta/vellum-gap-avatar-look (P s806): the player's own avatar in the book, which opens Avatar Look as Original's
 * Character panel does (PanelAvatar). Where it sits is the owner's pick from candidates (`AvatarSpot`); until then no spot is
 * passed outside the fixture and nothing is drawn.
 */
export type AvatarSpot = "head" | "vitals" | "leaf";

export function BookAvatar({ state, account, spot }: { state: GameState; account: string; spot: AvatarSpot }) {
  const on = useAvatarsOn();
  if (!state.look || !on) return null;
  return (
    <div className={`vl-avatar vl-avatar-${spot}`}>
      <PanelAvatar look={state.look} name={state.characterName || account} scale={spot === "leaf" ? 2 : 1} />
    </div>
  );
}
