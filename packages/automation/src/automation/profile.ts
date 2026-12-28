
/**
 * The character's combat profile (`SYS-platform-beta/client-combat-profile`, design `mmud/docs/ideas/client-combat-profile.md`):
 * how the combat layer (`combat.ts`) fights and recovers, shared by every runner. One per character
 * (`SYS-platform-beta/automation-settings-scope`, owner s314), kept in this browser. Movement settings (laps, stealth, pickups, training) stay with their runner.
 * Later rows add their own fields here (attack spells, weapons, buffs, heal rules); a loop's overrides come with those
 * fields (owner 2026-10-25: per character, with per-loop overrides).
 */
import { sortHealList } from "./healList.js";
import { DEFAULT_CROWD_CAP } from "../nav/crowd.js";
/**
 * A buff kept up (client-buffs); `target` absent = yourself. One rule per (spell, target) (owner s645): the same spell can be kept up on yourself and on party members at once. No cap on the number of rules (the game holds 10 active spells, MAX_ACTIVE_SPELLS; none here). `kind: "light"` (client-illumination-buffs, owner s315): cast on
 * yourself at once when the room you stand in is too dark to see (in a fight too), never on a timer or a wear-off (`every` is unused).
 */
export interface BuffRule {
  spell: string;
  every: number;
  target?: "members";
  kind?: "light";
  /**
   * SYS-platform-beta/automation-rest-time-heal-spells (owner s750 pick b): "rest" = cast only when a rest starts (`BuffKeeper.next`
   * with `atRest`), never in a fight or on the way, and not renewed once the rest ends. Absent = Always (kept up, as before).
   */
  when?: "rest";
}

/** A Mystic's martial-arts attack verbs (`commands/martial.ts`), or "" for a plain `a`. */
export const MARTIAL_VERBS = ["punch", "kick", "jumpkick"] as const;
export type MartialVerb = "" | (typeof MARTIAL_VERBS)[number];
/**
 * The class fights with martial arts, so the martial setting is offered: the server's `martial` capability (engine
 * `net/capabilities.ts`, the class table's Punch ability; owner s472: the class, not a spell grant). Mystic only on the vanilla
 * data; read from the world, not the class name, so an edited world's martial class gets it (SYS-platform-beta/editor-martial-class-flag).
 */
export const isMartialClass = (caps: readonly string[] | null | undefined): boolean => caps?.includes("martial") ?? false;

export interface CombatProfile {
  /** Rest when HP falls below this percent with nothing hostile here. 0 = never rest. */
  restBelow: number;
  /** Rest until HP reaches this percent. */
  restUntil: number;
  /** Below this percent, step away and stop. 0 = never run. */
  runBelow: number;
  /**
   * nav-caster-safe-defaults (owner 2026-12-22): the player set the leave mark (`runBelow`), the mana rest (`manaBelow`,
   * `manaUntil`), the Buffs list, or took a preset that sets it. False = never set: a caster then plays by `casterDefaults`
   * (casterDefaults.ts), read through `withCasterDefaults`, and the stored value is the plain default.
   */
  runBelowSet: boolean;
  manaRestSet: boolean;
  buffsSet: boolean;
  /**
   * Heal with known spells (`SYS-platform-beta/automation-healing-redesign`, owner s619): in a fight below `fightHealBelow`, and
   * between fights toward `restUntil` with the mana over the heal keep. Off: no spell heals; the keep holds nothing back.
   */
  healSpells: boolean;
  /**
   * Heal in a fight when HP falls below this percent (automation-healing-redesign): one cast a round, then attack again. The
   * HP bar's order is run ≤ this ≤ rest below < rest until. 0 = never heal in a fight.
   */
  fightHealBelow: number;
  /**
   * Keep mana for this many of your costliest heal (automation-healing-redesign, owner s619): attack spells and buffs are cast
   * only with that much left after them, and heals between fights spend only the mana above it, so the next fight can heal.
   * Read only by a character that knows a heal with heals on (`healKeepMana`). 0 = never hold back.
   */
  healKeep: number;
  /**
   * Between fights, spell-heal only below this HP % (`SYS-platform-beta/automation-rest-heal-mana-control`, owner s679 pick
   * "heal a"); at or above it the recovery rests to `restUntil`, so the mana comes back for the next fight. Absent = `restUntil`
   * (today's behaviour, and it follows Rest Until when that moves); 0 = never spell-heal between fights. Fight heals ignore it.
   */
  restHealBelow?: number;
  /** The settings' version; a stored profile without this one loads as the defaults (`SETTINGS_V`). */
  settingsV: number;
  /**
   * Open a fight with `bs` while sneaking (the travel runner and auto-combat, `stealth.ts`; a path never does). Off, it attacks
   * with `a`: a stealther may not want to. `bs` out of stealth is a plain attack, and with a weapon that can't backstab it says
   * so and attacks plainly (`commands/specialAttack.ts`).
   */
  backstab: boolean;
  /**
   * The weapon to open with `bs`, as you'd type it to WIELD (`SYS-platform-beta/client-backstab-weapon-swap`). The travel
   * runner and auto-combat wield it before they sneak (a wield ends sneak and hide, T1), so it is in hand on the next hop.
   * Empty = whatever is held.
   */
  backstabWeapon: string;
  /**
   * A Mystic's attack verb (`SYS-platform-beta/automation-martial-attack-choice`, owner s472): "" attacks with `a`; `punch`,
   * `kick` or `jumpkick` opens every fight and every re-engage with that verb instead (`commands/martial.ts`; a punch with a
   * weapon in hand is still a punch, `cmd_punch`). The backstab opener keeps `bs`; the verb follows it. Read
   * only for a martial-arts class (`CombatView.martialClass`, the `martial` capability; Mystic in vanilla): the class gives all three verbs at every level (test only
   * `user_has_ability`, and the Mystic record holds abilities 29, 30 and 35), and no other class is offered the setting.
   */
  martial: MartialVerb;
  /**
   * The weapon to fight with: wielded for a fight opened with the weapon (after the backstab, or instead of it). A wield
   * breaks autocombat (the combat-off line), so the runner attacks again after it. Empty = whatever is held.
   */
  fightWeapon: string;
  /**
   * automation-no-effect-handling (owner s678 "next weapon, spell, then leave"): the weapon wielded for a monster the game
   * said the fight weapon cannot hurt. Empty = none (a spell, else leave it). No settings UI until the owner picks
   * (candidate page, P22).
   */
  altWeapon: string;
  /**
   * After a fight (owner 2026-10-28, client-shield-restore-autocombat): "keep" the fight weapon in hand, or "restore" the weapon
   * held before it and a shield a two-hander took off.
   */
  afterFight: "keep" | "restore";
  /**
   * Buffs kept up (`SYS-platform-beta/client-buffs`), by short name, cast on yourself between fights: again when the game prints
   * its wear-off line, or every `every` seconds (needed for one that wears off silently). 0 = on the wear-off line.
   * `target: "members"` (client-buffs-party): on each party member in the room instead: by the member's own `buffs` report
   * (party-buff-reports), or by `every` for a member that doesn't report (0 = once a run).
   */
  buffs: BuffRule[];
  /**
   * Travelling to a destination: "fight" fights back when attacked and carries on, "walk" keeps walking (the vanilla escape, D6),
   * "all" (`SYS-platform-beta/nav-travel-fight-all`) also opens a fight with every hostile monster met, and with those the monster
   * rules mark attack, as a loop does, then carries on. A saved profile with "fight" or "walk" loads as it was.
   */
  attacked: "fight" | "walk" | "all";
  /**
   * Attack spells by short name, in the order to try them (`SYS-platform-beta/client-attack-spells`): a fight opens with the
   * first one in the spellbook that the mana covers above the reserve; none = the weapon. Read it through
   * `attackSpellsInUse`: empty means the weapon only once the player has set the list (`attackSpellsSet`).
   */
  attackSpells: string[];
  /**
   * SYS-platform-beta/automation-new-caster-weapon-only (owner 2026-12-21): the player set the list (edited it, or took a
   * preset that sets it). False = never set: every attack spell the character knows, costliest first. A save from before
   * the mark has none and reads as never set when its list is empty (`travelStore.ts` parseProfile: but not after Solo Melee).
   */
  attackSpellsSet: boolean;
  /**
   * SYS-platform-beta/automation-caster-attack-ladder (MegaMud's pre-attack spell): an attack spell cast first at each new
   * monster, `openerCasts` landed casts, then `attackSpells` takes over. "" = none.
   */
  openerSpell: string;
  /** Landed opener casts per monster (fizzles and resists don't count). */
  openerCasts: number;
  /** Landed casts of the main attack spell per monster, then the weapon. 0 = no cap. */
  attackCasts: number;
  /** Attack spells (opener, main, room) only while the mana left after the cast is at least this % of the most. 0 = off. */
  attackManaFloor: number;
  /**
   * Stop attack spells at a monster once `look` shows it at this wound tier or worse (the weapon finishes it); a look is sent
   * once a round while a spell is in play. The tier's rank in `look`'s order (model/woundTiers.ts, 0 mildest); 0 = off, no look.
   */
  spellStopTier: SpellStopTier;
  /**
   * Per monster (lower-cased name): its own opener / main attack spell and caps, replacing the profile's for that monster.
   * `attack: ""` = the weapon only (the player's own element choice; no element data is read).
   */
  monsterSpells: Record<string, MonsterSpells>;
  /**
   * SYS-platform-beta/automation-monster-priority-flee: per monster (lower-cased name), Attack First / Attack Last when several
   * are here (others keep the room's order between them).
   */
  monsterOrder: Record<string, MonsterOrder>;
  /** Monsters (lower-cased names) opened with a plain attack even when a backstab is ready (automation-monster-priority-flee). */
  noBackstab: string[];
  /**
   * SYS-platform-beta/automation-spell-mana-priority (owner s523: "a mage needs the mana for attacks to survive, too"): a buff
   * (not a light) is cast only if this % of the most mana is left after it, so heals and attack spells keep the rest. 0 = off.
   */
  buffManaBelow: number;
  /**
   * SYS-platform-beta/automation-buffs-toggle: when buffs are cast. `on`: between fights, and buffs on yourself in a fight too;
   * `between`: between fights only; `off`: none (a light rule still lights a too-dark room).
   */
  buffsMode: "on" | "between" | "off";
  /** A room attack spell's short name, for when `roomMin` or more monsters here are all ones to fight. Empty = never. */
  roomSpell: string;
  /** How many monsters there must be for the room spell. */
  roomMin: number;
  /**
   * SYS-platform-beta/automation-room-spell-ladder: landed room casts per fight, then the next ladder step (a spell that prints
   * nothing when it lands can't be counted: no cap for it). 0 = no cap. The game itself recasts until no target is left.
   */
  roomCasts: number;
  /** Keep the room spell going while at least this many monsters to fight are here; under it, the next ladder step. 0 = off. */
  roomKeep: number;
  /**
   * The most hostile monsters a run fights alone, raised by one for each party member here (`nav/crowd.ts`,
   * `SYS-platform-beta/solo-crowd-limit`, owner s514). It also skips a fight whose known hardest blows add up to more than
   * half the HP left. 0 = off (both checks).
   */
  crowdCap: number;
  /**
   * Leave a fight when mana falls below this percent, as under `runBelow` for HP (`SYS-platform-beta/automation-run-low-mana`,
   * owner s709, MegaMud's run on low mana); then rest for mana to `manaUntil`. At or under `manaBelow`. 0 = never; no pool = never.
   */
  runManaBelow: number;
  /** Recover when mana falls below this percent with nothing hostile here (`SYS-platform-beta/client-mana-recovery`). 0 = never for mana. */
  manaBelow: number;
  /** Recover until mana reaches this percent. */
  manaUntil: number;
  /**
   * How mana comes back (owner s526, SYS-platform-beta/party-wait-rests): `auto` meditates when mana is short, HP is not and the
   * character can (quest ability 187, capability `meditate`; capability unknown: it tries once and falls back to rest if the
   * game is silent), else rests (rest restores both and costs nothing). `rest` never meditates.
   */
  recoverWith: "auto" | "rest";
  /**
   * 2 (or more) once `recoverWith` holds a deliberate choice. Before it, "rest" was the default every profile saved, and "meditate" was
   * the old opt-in: `readProfileFields` reads both as `auto` unless this is 2 (kept: `SETTINGS_V` came later).
   */
  recoverWithV: number;
  /**
   * Which heal to cast (`SYS-platform-beta/client-heal-selection`): the first entry whose `below` the HP % is under, that you
   * know and can pay for; none = rest. Empty = automatic (automation-healing-redesign): in a fight, the cheapest heal that lifts
   * HP over `fightHealBelow` on average, else the biggest the mana pays for; between fights, the most HP toward `restUntil` per
   * mana (by the engine's `heal` amounts at your level).
   *
   * `inCombat` (`SYS-platform-beta/client-heal-in-combat`; absent = true, an explicit false is kept): the entry also casts in a
   * fight once HP is under `fightHealBelow` and the entry's `below`, at most one cast a round; the runner then attacks again.
   * `resting` (U47 healing layout A, owner s739 "Resting" box; absent = true): the entry casts between fights. Neither box
   * ticked = the entry never casts. Kept sorted by `below`, lowest first (`sortHealList`, owner s737).
   */
  healList: { spell: string; below: number; inCombat?: boolean; resting?: boolean }[];
  /**
   * The list is the one heal limit (U47 healing layout A): set once Best Heal Available was carried over to a list
   * (`withHealListCarry`, healList.ts), or the player kept their own. False = the automatic heals, only until the spellbook is seen.
   */
  healListSeeded: boolean;
  /**
   * Leading a party (`SYS-platform-beta/client-party-protocol`): a run holds its next move while a member's H% (the `party`
   * push, what PARTY shows) is below this. 0 = never for HP.
   */
  partyWaitHp: number;
  /** Likewise for a member's mana or kai % (PARTY shows none at 0, so a drained caster is caught by resting instead). 0 = never. */
  partyWaitMana: number;
  /** Hold while a member is resting or meditating (PARTY's R / M). */
  partyWaitResting: boolean;
  /** Following: tell the leader `wait` on the party channel when recovering, and `resume` once done. */
  partySignal: boolean;
  /** A member's `wait` with no `resume` lapses after this many minutes. */
  partyWaitMinutes: number;
  /**
   * SYS-platform-beta/party-coin-split: split each lap's coin pickups with SHARE. Leading: at each lap end, share this lap's
   * pickups and tell members `share`; following: share your pickups since your last share when the leader asks.
   */
  partyShare: boolean;
  /**
   * Heal a party member here whose H% is below this, out of combat (`SYS-platform-beta/client-party-support`): a party heal
   * when two or more are, else the biggest heal that names them. 0 = never.
   */
  partyHealBelow: number;
  /**
   * Likewise in a fight (automation-healing-redesign, owner s619: a line of its own): the round's one cast, after your own fight
   * heal. 0 = never in a fight.
   */
  partyFightHealBelow: number;
  /**
   * Heal Party Members (U47 pick 3 F, owner s739): the heal list (`healList`) heals members too, each by their own H%. Off = no
   * member heals; Heal With Spells off is off for members as well (`healsMembersOn`). Absent in a saved profile = carried over
   * in `readProfileFields`: on, unless the old automatic heals had both party marks at 0 (never).
   */
  partyHeal: boolean;
  /**
   * Cure Party Members (U47 pick 2 D, owner s739; was "Cure a Poisoned Member Here"): cure a poisoned member here (PARTY's P)
   * with a known cure spell, and, with `cureHeldBlind`, free a held member or cure a blind one (`curesMembersHeldBlind`).
   */
  partyCure: boolean;
  /**
   * Cure poison in a fight too (automation-self-cure-poison, automation-party-cure-in-fight; owner s647: on by default): after
   * the heals, the round's one cast cures you (with `healSpells`), else a poisoned member (with `partyCure`). Off = cures
   * wait for the fight to end.
   */
  fightCure: boolean;
  /**
   * SYS-platform-beta/automation-item-use (P25, design `mmud/docs/ideas/automation-item-use.md`): carried items the player picked,
   * by name. The game never says what an item does or how many uses it has left (ADR-0021), so the list the player puts an
   * item in is what it is for. Empty = off (the default).
   * `healItems`: in a fight, HP under `healItemBelow` and over the run mark, and no heal spell due: `use <item>` (the first one
   * carried that the game hasn't refused), one a round. A use leaves autocombat alone (cmd_use), so the swings go on.
   */
  healItems: string[];
  healItemBelow: number;
  /** Cure poison with `use <item>` when no cure spell can be cast (the same poison signs as the spells; in a fight with `fightCure`). */
  cureItems: string[];
  /**
   * automation-cures-beyond-poison-review (b), owner picks s686 (1A, 4a, 5c, 6a, 8a): "Cure Held and Blind". Held (the cannot-move line) or blind, cast the cheapest instant self-aimed spell that frees (ability 81) or clears sight (73 vs
   * 107), else use the first Cure Item that cures it; in a fight with `fightCure` ("Cure in Fights Too"). Off (the default):
   * the owner's s648 wait.
   */
  cureHeldBlind: boolean;
  /** AID a party member here who is down (H% at 0 or below), in a fight too (SYS-platform-beta/party-auto-aid-downed). */
  partyAid: boolean;
  /**
   * SYS-platform-beta/party-level-trip: go to the trainer once this many levels are banked (1 = right away). The effective
   * count is `min(trainAfter, levelBank)` so a run never waits at the game's cap (`trainAfterLevels`).
   */
  trainAfter: number;
  /** Party: a member asks its leader for a trainer trip when it can train; a leader honours its members' requests. */
  partyTrain: boolean;
  /**
   * SYS-platform-beta/party-member-bank-request: leading, how many members' bank requests (a member at its carry limit asks
   * for a bank trip) this character takes in any rolling hour; 0 = members can't ask. Range 0-6, default 1 (owner s643): at
   * 1 a member never costs the party more than one extra detour an hour on top of the leader's own trips unless the leader
   * raises it; 6 is the owner's top (one every 10 minutes).
   */
  partyBankAsks: number;
  /**
   * SYS-platform-beta/party-auto-accept-invite-list (owner s613): given names whose invite this character joins at once
   * (`automation/autoAccept.ts`), as typed. Empty = none.
   */
  partyAcceptFrom: string[];
  /**
   * SYS-platform-beta/party-join-immediately (owner 2026-12-16): the names on `partyAcceptFrom` set to Join Immediately: their
   * invite is joined in a fight, idle, or on a trip, loop or path, which it stops. Empty = none.
   */
  partyJoinNow: string[];
}

/**
 * The auto-accept list as the player typed it (commas or spaces between names): each given name once, its first letter
 * capitalised the way the game shows names. A word with anything but letters is no name and is left out.
 */
export function acceptNames(text: string): string[] {
  const out: string[] = [];
  for (const w of text.split(/[\s,;]+/)) {
    if (!/^[a-z]+$/i.test(w)) continue;
    const name = w[0].toUpperCase() + w.slice(1).toLowerCase();
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/** The banked levels a character waits for before training: the setting, never past the server's cap. */
export const trainAfterLevels = (trainAfter: number | undefined, levelBank: number | undefined): number =>
  // cap: source packages/engine/src/data/sysopOptions.ts:24 XTRALVL 0..16, so the level bank is at most 17; the bound here is the server's levelBank (serverOptions.ts), 3 until the server says
  Math.max(1, Math.min(trainAfter ?? DEFAULT_PROFILE.trainAfter, levelBank ?? 3));

/**
 * The settings' version (automation-healing-redesign, owner s619: "reset all automation settings, people get the new ones"):
 * a stored profile or travel settings object without this one is not read, so every character starts again from the defaults.
 * Raise it only for another owner-ordered reset; monster rules, item lists, paths and loops are not settings and stay.
 */
export const SETTINGS_V = 3;

/** Whether `raw` was saved under the current settings version (`SETTINGS_V`); anything older loads as the defaults. */
export const currentSettings = (raw: Record<string, unknown> | null | undefined): boolean => raw?.settingsV === SETTINGS_V;

/**
 * The mana held back for the next fight's heals (automation-healing-redesign, owner s619/s620): `healKeep` casts of the
 * costliest heal the character knows that its most mana could pay for. Keyed on the spellbook, never the class: no heal (a
 * mage), heals off, or a keep of 0 holds nothing, so it casts to empty. Attack spells, buffs and between-fights heals spend
 * only the mana above it; a fight heal ignores it (it is kept for them). Absent `healKeep` (a partial view) = 0.
 */
export function healKeepMana(
  s: Partial<Pick<CombatProfile, "healSpells" | "healKeep">>,
  v: { spells: readonly { heals: boolean; lasting?: boolean; mana: number }[]; maxMa?: number | null },
): number {
  const n = s.healKeep ?? 0;
  if (s.healSpells === false || !(n > 0)) return 0;
  const most = v.maxMa ?? Infinity;
  const costs = v.spells.filter((k) => k.heals && !k.lasting && k.mana <= most).map((k) => k.mana);
  return costs.length > 0 ? n * Math.max(...costs) : 0;
}

/** The Bank Requests per Hour range (owner s643): 0 (members can't ask) to 6. */
// cap: budget owner s643 leader setting 0-6, default 1: a member costs at most 1 extra detour an hour unless the leader raises it (owner-asks-s642.md)
export const BANK_ASKS_MAX = 6;
/** A Bank Requests per Hour value inside 0-6, a whole number. */
export const clampBankAsks = (n: number): number => Math.min(BANK_ASKS_MAX, Math.max(0, Math.round(n)));

/**
 * Keep Casting While at Least never above Room Spell From (owner ruling U47 S3): a Keep above From used to raise the start
 * count quietly. Applied on every edit and on profile load, so a stored Keep above From starts at From again.
 */
export const roomKeepCap = (roomKeep: number, roomMin: number): number => Math.min(roomKeep, Math.max(1, roomMin));

/**
 * The bank mark kept under the pick-up limit (owner ruling U47 S3): pickups stop at the limit, so a bank mark at or above it
 * would never be reached. 0 (never) stays 0. Applied on every edit and on load, as the HP marks keep their order.
 */
export const bankAtCap = (bankAt: number, pickupLimit: number): number => (bankAt > 0 ? Math.min(bankAt, Math.max(1, pickupLimit - 1)) : 0);
/**
 * Use Heal Items Below HP % stays above Leave the Fight's HP Below (U47 audit fix, approved s737): at or under it you leave
 * first, so the items would never be used. Kept on edit (either mark) and on load; 0 = never leave leaves it as it is.
 */
// cap: internal a percent of max HP: a mark above 100 could never fire
export const healItemCap = (healItemBelow: number, runBelow: number): number => (runBelow > 0 ? Math.min(100, Math.max(healItemBelow, runBelow + 1)) : healItemBelow);

export const DEFAULT_PROFILE: CombatProfile = {
  restBelow: 60, restUntil: 95, runBelow: 25, runBelowSet: false, manaRestSet: false, buffsSet: false, healSpells: true, fightHealBelow: 50, healKeep: 1, settingsV: SETTINGS_V, backstab: true, backstabWeapon: "", martial: "", fightWeapon: "", altWeapon: "", afterFight: "keep", buffs: [],
  attacked: "fight",
  attackSpells: [], attackSpellsSet: false, openerSpell: "", openerCasts: 1, attackCasts: 0, attackManaFloor: 0, spellStopTier: 0, monsterSpells: {}, monsterOrder: {}, noBackstab: [], buffManaBelow: 0, buffsMode: "on", roomSpell: "", roomMin: 3, roomCasts: 0, roomKeep: 0, crowdCap: DEFAULT_CROWD_CAP, runManaBelow: 0, manaBelow: 0, manaUntil: 90, recoverWith: "auto", recoverWithV: 2, healList: [], healListSeeded: false, healItems: [], healItemBelow: 50, cureItems: [],
  partyWaitHp: 50, partyWaitMana: 0, partyWaitResting: true, partySignal: true, partyWaitMinutes: 5, partyShare: true,
  partyHealBelow: 50, partyFightHealBelow: 50, partyHeal: true, partyCure: true, fightCure: true, cureHeldBlind: false, partyAid: true, trainAfter: 1, partyTrain: true, partyBankAsks: 1, partyAcceptFrom: [], partyJoinNow: [],
};

/** The profile's own fields of `s` (a runner's settings carry more). */
export function pickProfile(s: CombatProfile): CombatProfile {
  const out = {} as Record<string, unknown>;
  for (const k of Object.keys(DEFAULT_PROFILE)) out[k] = s[k as keyof CombatProfile];
  return out as unknown as CombatProfile;
}

/** The character's key; with no character, the account-wide profile older clients kept (read only by the move-over). */
export const profileKey = (account: string, character = "") =>
  character.trim() ? `lazarusmud.profile.${account}.${character.trim().toLowerCase()}` : `lazarusmud.profile.${account}`;
/** The stores the profile's fields lived in before it (travel first: the overlay wrote the thresholds to both). */
const LEGACY_KEYS = [(a: string) => `lazarusmud.travel.${a}`, (a: string) => `lazarusmud.automation.${a}`];

/**
 * The wound tiers a spell stop can be set at, by rank in `look`'s order (model/woundTiers.ts): the 4th, 5th and 6th of seven.
 * Their words come from the login set; 0 = off.
 */
export const SPELL_STOP_TIERS = [3, 4, 5] as const;
export type SpellStopTier = 0 | (typeof SPELL_STOP_TIERS)[number];

/** 32-bit FNV-1a of a string's UTF-8 bytes. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(text)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h;
}
/**
 * Profiles saved before client-originals-wound-tiers stored the stop as the tier's word (`spellStopAt`). Each of the three
 * values it could hold reads as its rank through the word's hash, so the bundle carries no game text (main s701).
 */
const LEGACY_SPELL_STOP: ReadonlyMap<number, SpellStopTier> = new Map([[0x2f4a9ca9, 3], [0x7bb9083c, 4], [0x3c951fe1, 5]]);
const legacySpellStop = (raw: unknown): SpellStopTier => (typeof raw === "string" && LEGACY_SPELL_STOP.get(fnv1a(raw))) || 0;

/** A monster's own attack spells (`CombatProfile.monsterSpells`); an absent field = the profile's. */
export interface MonsterSpells {
  opener?: string;
  openerCasts?: number;
  attack?: string;
  attackCasts?: number;
}

/** Where profiles are kept, per character. Today this browser; a server-side store would implement the same two calls. */
export interface ProfileStore {
  load(account: string, character: string): CombatProfile;
  save(account: string, character: string, profile: CombatProfile): void;
}

/** Copies the valid fields of `raw` over `into`; nothing when `raw` predates `SETTINGS_V` (the owner's s619 reset). */
export function readProfileFields(into: CombatProfile, raw: Record<string, unknown>): CombatProfile {
  if (!currentSettings(raw)) return into;
  for (const k of ["restBelow", "restUntil", "runBelow", "fightHealBelow", "healKeep", "openerCasts", "attackCasts", "attackManaFloor", "buffManaBelow", "roomMin", "roomCasts", "roomKeep", "crowdCap", "runManaBelow", "manaBelow", "manaUntil", "partyWaitHp", "partyWaitMana", "partyWaitMinutes", "partyHealBelow", "partyFightHealBelow", "healItemBelow"] as const) {
    const n = raw[k];
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) into[k] = n;
  }
  // automation-rest-heal-mana-control: optional, absent = Rest Until (a saved profile without it behaves as before).
  // cap: internal a percent of max HP: a mark above 100 could never fire
  if (typeof raw.restHealBelow === "number" && Number.isFinite(raw.restHealBelow) && raw.restHealBelow >= 0) into.restHealBelow = Math.min(100, raw.restHealBelow);
  for (const k of ["healSpells", "backstab", "partyWaitResting", "partySignal", "partyCure", "fightCure", "cureHeldBlind", "partyAid", "partyShare", "partyTrain"] as const) if (typeof raw[k] === "boolean") into[k] = raw[k] as boolean;
  // Heal Party Members (U47 pick 3 F): a profile from before the switch carries today's behaviour. A heal list healed members
  // whatever the party marks said; the automatic heals healed them unless both party marks were 0 (never).
  if (typeof raw.partyHeal === "boolean") into.partyHeal = raw.partyHeal;
  else {
    const listed = (Array.isArray(raw.healList) && raw.healList.length > 0) || raw.healListSeeded === true;
    into.partyHeal = listed || !(raw.partyHealBelow === 0 && raw.partyFightHealBelow === 0);
  }
  // cap: source packages/engine/src/data/sysopOptions.ts:24 XTRALVL tops out at 16, so a level bank holds at most 17 levels
  if (typeof raw.trainAfter === "number" && Number.isInteger(raw.trainAfter) && raw.trainAfter >= 1 && raw.trainAfter <= 17) into.trainAfter = raw.trainAfter;
  // party-member-bank-request: 0-6, default 1 (owner s643, the reason at `partyBankAsks`); a stored number outside it is clamped.
  if (typeof raw.partyBankAsks === "number" && Number.isFinite(raw.partyBankAsks)) into.partyBankAsks = clampBankAsks(raw.partyBankAsks);
  if (raw.attacked === "fight" || raw.attacked === "walk" || raw.attacked === "all") into.attacked = raw.attacked;
  if (raw.buffsMode === "on" || raw.buffsMode === "between" || raw.buffsMode === "off") into.buffsMode = raw.buffsMode;
  if (Array.isArray(raw.partyAcceptFrom)) into.partyAcceptFrom = acceptNames(raw.partyAcceptFrom.filter((n): n is string => typeof n === "string").join(","));
  // Only a name on the list can join at once: one taken off the list loses its switch.
  if (Array.isArray(raw.partyJoinNow)) into.partyJoinNow = acceptNames(raw.partyJoinNow.filter((n): n is string => typeof n === "string").join(",")).filter((n) => into.partyAcceptFrom?.includes(n));
  if (Array.isArray(raw.attackSpells)) into.attackSpells = raw.attackSpells.filter((n): n is string => typeof n === "string" && n.trim() !== "");
  into.attackSpellsSet = raw.attackSpellsSet === true || into.attackSpells.length > 0;
  // The new field wins; an old profile's word is read once and the next save writes only `spellStopTier`.
  if ("spellStopTier" in raw) into.spellStopTier = SPELL_STOP_TIERS.includes(raw.spellStopTier as never) ? (raw.spellStopTier as SpellStopTier) : 0;
  else if ("spellStopAt" in raw) into.spellStopTier = legacySpellStop(raw.spellStopAt);
  if (raw.monsterSpells && typeof raw.monsterSpells === "object" && !Array.isArray(raw.monsterSpells)) into.monsterSpells = readMonsterSpells(raw.monsterSpells as Record<string, unknown>);
  if (raw.monsterOrder && typeof raw.monsterOrder === "object" && !Array.isArray(raw.monsterOrder)) into.monsterOrder = readMonsterOrder(raw.monsterOrder as Record<string, unknown>);
  if (Array.isArray(raw.noBackstab)) into.noBackstab = [...new Set(raw.noBackstab.filter((n): n is string => typeof n === "string" && n.trim() !== "").map((n) => n.trim().toLowerCase()))];
  for (const k of ["roomSpell", "openerSpell", "backstabWeapon", "fightWeapon", "altWeapon"] as const) if (typeof raw[k] === "string") into[k] = raw[k] as string;
  if (raw.afterFight === "keep" || raw.afterFight === "restore") into.afterFight = raw.afterFight;
  if (raw.martial === "" || MARTIAL_VERBS.includes(raw.martial as never)) into.martial = raw.martial as MartialVerb;
  if (typeof raw.recoverWithV === "number" && Number.isInteger(raw.recoverWithV) && raw.recoverWithV >= 2) into.recoverWithV = raw.recoverWithV;
  // A stored "rest" without the marker is the old default, "meditate" the old opt-in: both are `auto` now.
  if (raw.recoverWith === "auto" || raw.recoverWith === "meditate") into.recoverWith = "auto";
  else if (raw.recoverWith === "rest") into.recoverWith = typeof raw.recoverWithV === "number" && raw.recoverWithV >= 2 ? "rest" : "auto";
  if (Array.isArray(raw.buffs)) {
    into.buffs = raw.buffs
      .filter((e): e is { spell: string; every: number; target?: unknown; kind?: unknown; when?: unknown } =>
        typeof e?.spell === "string" && e.spell.trim() !== "" && Number.isFinite(e?.every) && e.every >= 0)
      .map((e): BuffRule => (e.kind === "light"
        ? { spell: e.spell, every: 0, kind: "light" as const }
        : {
          ...(e.target === "members" ? { spell: e.spell, every: e.every, target: "members" as const } : { spell: e.spell, every: e.every }),
          ...(e.when === "rest" ? { when: "rest" as const } : {}),
        }));
  }
  for (const k of ["healItems", "cureItems"] as const) {
    if (Array.isArray(raw[k])) into[k] = (raw[k] as unknown[]).filter((n): n is string => typeof n === "string" && n.trim() !== "").map((n) => n.trim());
  }
  if (Array.isArray(raw.healList)) {
    into.healList = raw.healList
      .filter((e): e is { spell: string; below: number; inCombat?: unknown; resting?: unknown } =>
        typeof e?.spell === "string" && e.spell.trim() !== "" && Number.isFinite(e?.below) && e.below >= 0)
      .map((e) => ({ spell: e.spell, below: e.below, inCombat: e.inCombat === undefined ? true : e.inCombat === true, resting: e.resting === undefined ? true : e.resting === true }));
    into.healList = sortHealList(into.healList);
  }
  if (typeof raw.healListSeeded === "boolean") into.healListSeeded = raw.healListSeeded;
  into.roomKeep = roomKeepCap(into.roomKeep, into.roomMin);
  // A save from before the marks: a value that is not the old default was the player's; an equal one can't tell and reads as
  // never set (a preset does tell: `travelStore.ts` parseProfile).
  const D = DEFAULT_PROFILE;
  const mark = (v: unknown, changed: boolean) => (typeof v === "boolean" ? v : changed);
  into.runBelowSet = mark(raw.runBelowSet, into.runBelow !== D.runBelow);
  into.manaRestSet = mark(raw.manaRestSet, into.manaBelow !== D.manaBelow || into.manaUntil !== D.manaUntil);
  into.buffsSet = mark(raw.buffsSet, into.buffs.length > 0);
  into.healItemBelow = healItemCap(into.healItemBelow, into.runBelow);
  return into;
}

/** Attack First / Attack Last for one monster (`CombatProfile.monsterOrder`); a monster without one keeps the room's order. */
export type MonsterOrder = "first" | "last";

/** The valid entries of a stored `monsterOrder` (names lower-cased; any other value is dropped). */
function readMonsterOrder(raw: Record<string, unknown>): Record<string, MonsterOrder> {
  const out: Record<string, MonsterOrder> = {};
  for (const [name, o] of Object.entries(raw)) if (name.trim() && (o === "first" || o === "last")) out[name.trim().toLowerCase()] = o;
  return out;
}

/**
 * The monsters in the order to start fights with them: Attack First ones, then the rest, then Attack Last ones; a stable sort,
 * so ties keep the given (room) order (SYS-platform-beta/automation-monster-priority-flee).
 */
export function orderFoes<T extends string>(foes: readonly T[], order: Readonly<Record<string, MonsterOrder>> | undefined): T[] {
  if (!order || Object.keys(order).length === 0) return [...foes];
  const rank = (m: string) => { const o = order[m.toLowerCase()]; return o === "first" ? 0 : o === "last" ? 2 : 1; };
  return foes.map((m, i) => ({ m, i, r: rank(m) })).sort((a, b) => a.r - b.r || a.i - b.i).map((e) => e.m);
}

/** Backstab is off for this monster (`CombatProfile.noBackstab`). */
export function backstabOff(foe: string | null | undefined, noBackstab: readonly string[] | undefined): boolean {
  return !!foe && !!noBackstab?.includes(foe.toLowerCase());
}

/** The valid entries of a stored `monsterSpells` (names lower-cased; an entry with nothing valid is dropped). */
function readMonsterSpells(raw: Record<string, unknown>): Record<string, MonsterSpells> {
  const out: Record<string, MonsterSpells> = {};
  for (const [name, e] of Object.entries(raw)) {
    if (!name.trim() || !e || typeof e !== "object") continue;
    const r = e as Record<string, unknown>;
    const m: MonsterSpells = {};
    for (const k of ["opener", "attack"] as const) if (typeof r[k] === "string") m[k] = (r[k] as string).trim();
    for (const k of ["openerCasts", "attackCasts"] as const) {
      const n = r[k];
      if (typeof n === "number" && Number.isInteger(n) && n >= 0) m[k] = n;
    }
    if (Object.keys(m).length > 0) out[name.trim().toLowerCase()] = m;
  }
  return out;
}

/**
 * A character's profile. The first time: its own copy in the travel store (`travel.profiles[name].settings`, every
 * character played since nav-settings-redesign has one), else the defaults; never another character's (owner s314: the
 * account-wide copy leaked a Ranger's buffs onto a Bard). With no character: the account-wide profile, the first time taken
 * from the older travel and paths settings. Defaults when storage fails.
 */
export function loadProfile(account: string, storage: () => Storage, character = ""): CombatProfile {
  const out = { ...DEFAULT_PROFILE };
  try {
    const own = storage().getItem(profileKey(account, character));
    if (own !== null) return readProfileFields(out, JSON.parse(own) ?? {});
    if (character.trim()) {
      const travel = JSON.parse(storage().getItem(LEGACY_KEYS[0](account)) ?? "{}");
      const mine = travel?.profiles?.[character.trim().toLowerCase()]?.settings;
      return mine && typeof mine === "object" ? readProfileFields(out, mine) : out;
    }
    // Oldest first, so the travel settings win where both have a field.
    for (const key of [...LEGACY_KEYS].reverse()) {
      const raw = JSON.parse(storage().getItem(key(account)) ?? "{}");
      readProfileFields(out, key === LEGACY_KEYS[0] ? raw?.settings ?? {} : raw ?? {});
    }
  } catch {
    // Blocked or garbled: the defaults.
  }
  return out;
}

export function saveProfile(account: string, profile: CombatProfile, storage: () => Storage, character = ""): void {
  try {
    storage().setItem(profileKey(account, character), JSON.stringify(profile));
  } catch {
    // Private mode or a full quota: lasts for this page only.
  }
}


/** The attack spells of a spellbook in the order a caster casts them: costliest first (the Caster preset and a list never set). */
export const attackSpellsKnown = (book: readonly { short: string; mana: number; attack: "monster" | "room" | null }[]): string[] =>
  book.filter((k) => k.attack === "monster").sort((a, b) => b.mana - a.mana).map((k) => k.short);

/** The main attack spells a fight uses: the player's list once set (an emptied one = the weapon only), else every one known. */
export function attackSpellsInUse(s: Partial<Pick<CombatProfile, "attackSpells" | "attackSpellsSet">>, book: Parameters<typeof attackSpellsKnown>[0] | null | undefined): string[] {
  const list = s.attackSpells ?? [];
  return s.attackSpellsSet || list.length > 0 ? list : attackSpellsKnown(book ?? []);
}

/** The spell names a profile uses (buffs, heals, attack spells, the room spell). */
export function profileSpells(p: Pick<CombatProfile, "buffs" | "healList" | "attackSpells" | "roomSpell"> & Partial<Pick<CombatProfile, "openerSpell">>): string[] {
  return [...p.buffs.map((b) => b.spell), ...p.healList.map((h) => h.spell), ...p.attackSpells, ...(p.roomSpell ? [p.roomSpell] : []), ...(p.openerSpell ? [p.openerSpell] : [])];
}

/**
 * `p` without the spells the character cannot cast (owner s314: once its spellbook is seen); `p` itself when nothing goes,
 * so a caller can tell. Names compare case-blind with the spellbook's short names, as the settings cards pick them.
 */
export function withoutUnknownSpells<P extends CombatProfile>(p: P, book: readonly { short: string }[]): P {
  const known = new Set(book.map((b) => b.short.toLowerCase()));
  const ok = (name: string) => known.has(name.trim().toLowerCase());
  if (profileSpells(p).every(ok)) return p;
  const attackSpells = p.attackSpells.filter(ok);
  const buffs = p.buffs.filter((b) => ok(b.spell));
  return {
    ...p,
    buffs,
    buffsSet: p.buffsSet && (buffs.length > 0 || p.buffs.length === 0), // as `attackSpellsSet` below
    healList: p.healList.filter((h) => ok(h.spell)),
    attackSpells,
    // A list that held only another class's spells was not emptied by the player: never set again.
    attackSpellsSet: p.attackSpellsSet && (attackSpells.length > 0 || p.attackSpells.length === 0),
    roomSpell: p.roomSpell && ok(p.roomSpell) ? p.roomSpell : "",
    openerSpell: p.openerSpell && ok(p.openerSpell) ? p.openerSpell : "",
  };
}

/**
 * `p` with each timed buff on yourself whose spell lights (starlight) moved to the Light rule
 * (SYS-platform-beta/light-timed-buff-migration): a profile saved before the rule existed, or by the old Caster preset, kept
 * it as a timed buff, which recast it on a timer in lit rooms. One already on the Light rule just loses its timed copy. `p`
 * itself when nothing moves, so a caller can tell.
 */
export function withLightRules<P extends CombatProfile>(p: P, book: readonly { short: string; lights?: boolean }[]): P {
  const lights = (name: string) => book.some((b) => b.lights === true && b.short.toLowerCase() === name.trim().toLowerCase());
  const moves = (b: BuffRule) => b.kind !== "light" && b.target !== "members" && lights(b.spell);
  if (!p.buffs.some(moves)) return p;
  const buffs: BuffRule[] = [];
  for (const b of p.buffs) {
    const rule = moves(b) ? { spell: b.spell, every: 0, kind: "light" as const } : b;
    if (rule.kind === "light" && buffs.some((x) => x.kind === "light" && x.spell.toLowerCase() === rule.spell.toLowerCase())) continue;
    buffs.push(rule);
  }
  return { ...p, buffs };
}

/** Members are healed (U47 pick 3 F): Heal With Spells and Heal Party Members both on. */
export const healsMembersOn = (s: Partial<Pick<CombatProfile, "healSpells" | "partyHeal">>): boolean =>
  (s.healSpells ?? DEFAULT_PROFILE.healSpells) && (s.partyHeal ?? DEFAULT_PROFILE.partyHeal);

/**
 * Held and blind members are freed / cured (U47 pick 2 D): Cure Party Members and Cure Held and Blind both on. The leader's
 * switch for picking a curer; who casts also needs Heal With Spells (`castsHeldBlindCures`).
 */
export const curesMembersHeldBlind = (s: Partial<Pick<CombatProfile, "partyCure" | "cureHeldBlind">>): boolean =>
  (s.partyCure ?? DEFAULT_PROFILE.partyCure) && (s.cureHeldBlind ?? DEFAULT_PROFILE.cureHeldBlind);

/**
 * This client casts cures at members (owner s856, member-cure-needs-heal-spells): Heal With Spells and Cure Party Members both
 * on. Heal With Spells off = no cure spells at all, at itself or at members; as the leader it still picks another curer.
 */
export const curesMembersOn = (s: Partial<Pick<CombatProfile, "healSpells" | "partyCure">>): boolean =>
  (s.healSpells ?? DEFAULT_PROFILE.healSpells) && (s.partyCure ?? DEFAULT_PROFILE.partyCure);

/** This client itself frees members and cures blind ones (and says so in its `buffs` report): both of the above. */
export const castsHeldBlindCures = (s: Partial<Pick<CombatProfile, "healSpells" | "partyCure" | "cureHeldBlind">>): boolean =>
  curesMembersHeldBlind(s) && curesMembersOn(s);
