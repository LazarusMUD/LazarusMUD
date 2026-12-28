/**
 * The word before a critical hit's verb (SYS-platform-beta/example-crit-word-pick, owner s729). A world may pick one from the
 * editor's list (`world.json` critWord, game-model CRIT_WORDS); without one the game text's line prints, so a
 * vanilla world is unchanged. Used for the player's, the victim's and the room's line, weapons and martial blows alike.
 */
import { worldAnchors, type WorldData } from "../data/worldData.js";
import { dllf } from "../originals/text.js";

type WorldSource = { world?: WorldData } | null | undefined;

/** A verb as a critical hit prints it. */
export function critVerb(data: WorldSource, verb: string): string {
  const w = worldAnchors(data).critWord;
  return w ? `${w} ${verb}` : dllf("1148:ab2", verb);
}

/** The world's own line for (the client's `critVerb` role), or undefined when the world uses the game text's. */
export function critLineOfWorld(data: WorldSource): string | undefined {
  const w = worldAnchors(data).critWord;
  return w ? `${w} %s` : undefined;
}
