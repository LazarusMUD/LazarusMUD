import type { BuffKeeper, BuffSettings, BuffView } from "./buffs.js";
import type { CombatLayer, CombatView } from "./combat.js";
import type { PartySupport, SupportSettings, SupportView } from "./partySupport.js";
import { refusedReasons, type DueReason } from "./reasons.js";

export interface CareIn {
  combat: CombatLayer;
  support: PartySupport;
  buffs: BuffKeeper;
  settings: SupportSettings & BuffSettings;
  view: CombatView & SupportView & BuffView;
  now: number;
  /** The fear holds every cast (`FearWatch.holding`). */
  afraid: boolean;
  /** Auto-Combat has no words of its own for a light it is short of mana for; Travel and paths do (`darkHold`). */
  lightNote: boolean;
  /** A trip set to walk away: struck, it heals neither you nor the party. Absent = it fights. */
  walksAway?: { attacked: boolean };
}

/**
 * SYS-platform-beta/automation-silent-feature-sweep, lot (b): why a heal, a cure, a rest or a light that is due isn't done, for the
 * run line. Read only: every rule is the one its layer acts on, asked again with the mana set aside. The same for all three runners.
 */
export function careReasons(i: CareIn): (DueReason | null)[] {
  const { combat, settings, now } = i;
  const v = i.view;
  const fight = combat.inFight(v);
  const own = combat.waits(v, now, { afraid: i.afraid, walksAway: !!i.walksAway && (fight || i.walksAway.attacked) });
  const mates = i.afraid || (fight && i.walksAway) ? [] : i.support.waits(settings, v, fight);
  const light = i.buffs.lightWait(settings, v, i.lightNote);
  return [...refusedReasons(combat.refusedHeals), ...own, ...mates, light === null ? null : { text: light }];
}
