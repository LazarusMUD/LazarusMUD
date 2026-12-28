import { TypedLines } from "./typedLines.js";
import type { LightRuleState } from "./buffs.js";

/**
 * SYS-platform-beta/automation-carried-light (owner s870, "a pretty major oversight"): in a room too dark to see in, with no light
 * spell ready (no light rule, or one that is down and short of mana), automation lights a carried light once, with Auto-Combat
 * alone as well as in a run. The order is the light spell first (`BuffKeeper.lightNow`), then a carried light, then the party ask
 * (`BuffKeeper.askLight`), then the runner's dark hold (`darkHold.ts`: rest by the marks, or stop).
 *
 * The light is the brightest one carried (`CatalogItem.light`, item ability 54: web-client `lampOf`); a burnt-out one has left the
 * pack (`nav/lightOut.ts`), so it is never picked. One `light <item>` per dark room: a light the stream saw lit and still carried
 * (`GameState.litLight`) is never lit again, since the engine refuses a second (`commands/light.ts`: one lit source at a
 * time). Still too dark with it lit: it is not enough, and the party ask or the runner's dark hold takes over.
 */

/** The light the stream saw lit (`GameState.litLight`), when it is still carried: lighting it (or another) again is refused. */
export function lampLitOf(litLight: string | null | undefined, carried: readonly { name: string }[]): boolean {
  if (!litLight) return false;
  const lit = litLight.toLowerCase();
  return carried.some((it) => it.name.toLowerCase() === lit);
}

export interface CarriedLightView {
  /** The room you stand in printed the too-dark line and no named room since (`GameState.roomDark`). */
  roomDark?: boolean;
  /** `BuffKeeper.lightRule`: null = no light rule this character can cast. */
  rule: LightRuleState | null;
  /** What `BuffKeeper.lightNow` answered this round (a cast, or a note while the cast waits): the spell answers, not the light. */
  cast: { command: string | null; note: string } | null;
  /** The brightest light carried, by the catalogue; null = none (or a catalogue too old to say). */
  lamp: string | null;
  /** A carried light is already lit (`lampLitOf`). */
  lampLit: boolean;
}

/**
 * Whether a carried light is this dark room's answer: the room is too dark, a light is carried and none is lit, and no light spell
 * is ready (no rule, or a rule that is down and short of mana; a spell that is up, or one still to be cast, answers for itself).
 */
export function lampDue(v: CarriedLightView): boolean {
  if (v.roomDark !== true || !v.lamp || v.lampLit || v.cast) return false;
  return !v.rule || (!v.rule.up && v.rule.manaShort);
}

export type LampStep = { command: string; note: string };

/**
 * Auto-Combat's carried light (it never moves, so it looks once the light is lit): in a dark room, `light <item>` once, then one
 * `look` so the room is shown with what is in it (a lit room clears `roomDark`; a still-dark one prints the too-dark line again,
 * which the party ask answers). A new room, or a room seen, starts a fresh episode.
 */
export class CarriedLight {
  /** `typed`: shared with the runner's `CombatLayer`. */
  constructor(private readonly typed: TypedLines = new TypedLines()) {}

  private episode: { room: string | null; looked: boolean } | null = null;

  step(v: CarriedLightView & { room: string | null }): LampStep | null {
    if (v.roomDark !== true || (this.episode && this.episode.room !== v.room)) this.episode = null;
    if (v.roomDark !== true) return null;
    if (!this.episode) {
      if (!lampDue(v)) return null;
      this.episode = { room: v.room, looked: false };
      return { command: this.typed.typing(`light ${v.lamp}`, () => (this.episode = null)), note: `lighting your ${v.lamp}` };
    }
    if (this.episode.looked) return null;
    const episode = this.episode;
    episode.looked = true;
    return { command: this.typed.typing("look", () => (episode.looked = false)), note: `looking around by your ${v.lamp ?? "light"}` };
  }

  /** Whether this room's `light <item>` was sent (the dark hold's `lampTried`: a carried light is tried once per room). */
  triedIn(room: string | null): boolean {
    return this.episode !== null && this.episode.room === room;
  }
}
