/**
 * The ability catalog (SYS-platform-beta/editor-ability-catalog, step 2): one entry per ability number the engine reads, built from
 * mmud/docs/ideas/editor-ability-census.md §1. Every entry says what the ENGINE does with the number and where (`source`, paths under
 * packages/engine/src, file:line at the census), never general MUD knowledge. An id the engine never reads has no entry:
 * {@link abilityInfo} answers it as "No effect in this game".
 *
 * Names, groups and sentences are the decided builder words (mmud/docs/ideas/writing-guide-label-map.md questions 5-10, the ★
 * answers, main s859): eleven groups in Title Case, names that say what they do, one "Accuracy" for 22/105/106, the no-effect ids
 * (25, 55, 113) listed at the end of their group, one sentence per kind ({@link abilitySentence}), Quest Counter 1 to 8. Value
 * meanings and combine rules come from the engine reads in `source`; engine harness/abilityCatalog.test.ts holds `combine` and
 * `monsterCombine` to the DLL ops (re-apply dispatcher, monster MAX-mode table).
 *
 * Engine placeholders 900-903 (player/stats.ts `AbilityId`) are not abilities and stay out.
 */


/** Record kinds the engine reads an ability on. `total` = a player's summed total from every source; `grant` = a quest grant slot. */
export type AbilityKind = "race" | "class" | "item" | "monster" | "spell" | "total" | "grant";

/** What the value means. */
export type AbilityValueKind =
  | "amount" // added to a number
  | "percent"
  | "onOff" // only presence is tested (a value of 0 still counts)
  | "spell" | "item" | "monster" | "room" | "map" | "textBlock" | "message" | "class" | "ability" | "house" | "level"
  | "other"
  | "unclear";

/**
 * How several sources of one ability combine (player/abilities.ts:31 default sum, int16). `perSlot` = read per spell slot, no
 * total; `each` = every slot read on its own; `first`/`last` = the first or last matching slot decides.
 */
export type AbilityCombine = "sum" | "max" | "average" | "orFlag" | "presence" | "first" | "last" | "each" | "perSlot" | "unclear";

/** The builder's ability groups, in picker order (label map question 5). */
export const ABILITY_GROUPS = [
  "Fighting", "Defense", "Resistances", "Skills", "Magic", "Senses", "Body", "Spell Effects", "Item Rules", "Monster Rules", "Quests",
] as const;
export type AbilityGroup = (typeof ABILITY_GROUPS)[number];

export interface AbilityCatalogEntry {
  id: number;
  /** The engine constant name (or the census name), null when the engine reads the bare number. */
  key: string | null;
  /** The builder's name for it. */
  name: string;
  /** Its picker group; null only for an id the engine never reads ({@link abilityInfo}). */
  group: AbilityGroup | null;
  /** What the engine does with it (facts from `source`); a kind with its own meaning has a line in `byKind`. */
  sentence: string;
  /** The sentence on one kind where it differs (label map question 9: one sentence per kind). */
  byKind?: Partial<Record<AbilityKind, string>>;
  /** The engine never acts on it: the picker lists it last in its group, marked "No effect in this game". */
  noEffect?: true;
  /** Ids that share this entry's slot and name (22: 105 and 106); the picker lists the entry once and finds it by them. */
  sameAs?: readonly number[];
  kinds: readonly AbilityKind[];
  value: AbilityValueKind;
  combine: AbilityCombine;
  /** Monster combine when it differs (combat/fighter.ts:143: max for 3,5,22,65,66,71,72,87,101,105,106). */
  monsterCombine?: AbilityCombine;
  /** Where the engine reads it: paths under packages/engine/src. */
  source: string;
  /** Set when the code read leaves the purpose open: what is known. */
  unclear?: string;
}

const R = "race", C = "class", I = "item", M = "monster", S = "spell", U = "total", G = "grant";
type K = AbilityKind;
const k = (s: string): K[] => [...s].map((ch) => ({ R, C, I, M, S, U, G } as Record<string, K>)[ch]!);

function e(
  id: number, key: string | null, group: AbilityGroup, name: string, sentence: string, kinds: string,
  value: AbilityValueKind, combine: AbilityCombine, source: string, more: Partial<AbilityCatalogEntry> = {},
): AbilityCatalogEntry {
  return { id, key, name, group, sentence, kinds: k(kinds), value, combine, source, ...more };
}

const RESIST_SRC = "combat/monsterHitSpell/shared.ts:20, commands/castUserTarget.ts:255";
const resist = (id: number, element: string, elemNo: number): AbilityCatalogEntry =>
  e(id, null, "Resistances", `Resist ${element}`,
    `Cuts a spell of element ${element} (spell element ${elemNo}) by this percent.`, "RCIMS", "percent", "sum", RESIST_SRC,
    // A monster's largest source wins only for the ids in the DLL MAX-mode table (: 3, 5, 65, 66); 147 sums.
    MONSTER_MAX_RESISTS.has(id) ? { monsterCombine: "max" } : {});
const MONSTER_MAX_RESISTS: ReadonlySet<number> = new Set([3, 5, 65, 66]);

const STAT_NAMES = ["Strength", "Intellect", "Willpower", "Health", "Agility", "Charm"];
const MOVES = ["punch", "kick", "jumpkick"];
const title = (w: string): string => w[0]!.toUpperCase() + w.slice(1);

/**
 * Ability ids the engine reads by name (census §2): one home, so engine files import them instead of keeping their own copy.
 * Names follow the DLL's ABL_* spelling where it has one. Each id has a catalog entry (abilities.test.ts holds that).
 */
export const ABL_STEALHP = 8; // item_has_ability(ABL_STEALHP)
export const ABL_LEARN_SPELL = 42;
export const ABL_ONETIMECAST = 43; // use_monster_target
export const ABL_GENLIGHT = 54;
export const ABL_MANA = 69;
export const ABL_CURSED = 82;
export const ABL_MAJORCURSE = 83;
export const ABL_LOYAL = 100; // ABL_LOYALITEM
export const ABL_AUTOUSE = 114; // use_*_target
export const ABL_BS_TOHIT = 116; // engine combat/fighter.ts BACKSTAB_TOHIT_ABILITY, F-115
export const ABL_DELCLEANUP = 119;
export const ABL_QUEST1 = 125;
export const ABL_VISIBLEPLACED = 138;
export const ABL_KEEPVISIBLE = 154;
export const ABL_LORE = 162;
export const ABL_GANGDEED = 181; // value = the house number
export const ABL_GANGTAX = 182;
export const ABL_GANGITEM = 183;
export const ABL_GANGSHOPITEM = 184;

/** One entry per id the engine reads (census §1), ascending. */
export const ABILITY_CATALOG: readonly AbilityCatalogEntry[] = [
  e(1, "ABILITY_DAMAGE", "Fighting", "Damage", "Adds to minimum damage.", "RCISU", "amount", "sum",
    "player/stats.ts:357, world/monsterSpells.ts:85", { byKind: { spell: "Deals damage." } }),
  e(2, "NaturalArmorAc", "Defense", "Armor Class", "Adds flat armor class (times 10 for a player).", "RCIMS", "amount", "sum",
    "player/stats.ts:558, combat/fighter.ts:678"),
  resist(3, "Cold", 0),
  e(4, "MaxDamage", "Fighting", "Maximum Damage", "Adds to gear maximum damage.", "RCIMS", "amount", "sum",
    "player/stats.ts:358, combat/fighter.ts:669"),
  resist(5, "Fire", 1),
  e(6, "ABILITY_ENSLAVE", "Spell Effects", "Enslave", "Enslaves the target; the spell ends when the enslavement ends.", "S", "onOff", "perSlot",
    "world/monsterSpells.ts:46, commands/castMonsterTarget.ts:307"),
  e(7, "DamageReduction", "Defense", "Damage Reduction", "Added to worn damage reduction as it is.", "RCIMS", "amount", "sum",
    "player/stats.ts:559, combat/fighter.ts:502"),
  e(8, "ABL_STEALHP", "Spell Effects", "Life Drain", "On a weapon, heals the swinger by the damage dealt.", "IS", "amount", "sum",
    "combat/autocombat/playerRound.ts:25, commands/pvpMelee.ts:152", { byKind: { spell: "Drains the target's hit points." } }),
  e(9, null, "Defense", "Hidden and Harder to Hit", "Adds 10 bonus armor class, and other players do not see the holder's look.", "RCIMS", "onOff", "presence",
    "combat/fighter.ts:408, net/selfView.ts:195"),
  e(10, "NaturalArmor", "Defense", "Natural Armor", "Natural armor, divided then times 10.", "RCI", "amount", "sum", "player/stats.ts:548"),
  e(11, "ABILITY_ENERGY", "Spell Effects", "Alter Energy", "Changes the target's energy.", "S", "amount", "sum",
    "world/monsterSpells.ts:89, commands/castUserTarget.ts:428"),
  e(12, "ABILITY_SUMMON", "Spell Effects", "Summon", "Summons the monster numbered by the value.", "S", "monster", "perSlot",
    "combat/monsterHitSpell.ts:316, commands/castUserTarget.ts:437"),
  e(13, "ABILITY_ILLU", "Senses", "Night Vision", "Added to the room light the holder sees.", "RCISU", "amount", "sum",
    "commands/light.ts:15,88,130, net/selfView.ts:40", { byKind: { spell: "Marks a light spell, and adds to the room light the holder sees." } }),
  e(14, "ABILITY_LIGHT", "Senses", "Gives Light", "Light the holder gives to the room.", "RCISU", "amount", "sum", "commands/light.ts:16,88,130"),
  e(15, null, "Spell Effects", "Hunger Change", "Changes hunger.", "S", "amount", "sum", "commands/castUserTarget.ts:445"),
  e(16, null, "Spell Effects", "Thirst Change", "Changes thirst.", "S", "amount", "sum", "commands/castUserTarget.ts:445"),
  e(17, null, "Spell Effects", "Magic Damage", "Magic damage scaled by the caster's spell power (165).", "S", "amount", "perSlot",
    "combat/monsterHitSpell/area.ts:106, commands/castUserTarget.ts:453"),
  e(18, "ABILITY_HEAL", "Spell Effects", "Heal", "Heals hit points.", "IS", "amount", "sum", "net/selfView.ts:33, commands/consume.ts:229"),
  e(19, "ABILITY_POISON", "Spell Effects", "Poison", "Poisons: poison becomes the larger of the current and this value; skipped by poison immunity (21).", "S", "amount", "max",
    "world/roomCast.ts:206, world/timedEffects.ts:224"),
  e(20, "ABILITY_CURE_POISON", "Spell Effects", "Cure Poison", "Cures poison.", "S", "amount", "sum",
    "world/monsterSpells.ts:97, commands/castUserTarget.ts:499"),
  e(21, "ABILITY_POISON_IMMUNITY", "Resistances", "Immune to Poison", "The holder is not poisoned; also cuts a poison-element spell (element 6) by this percent.", "RCIMS", "percent", "presence",
    "combat/monsterHitSpell/shared.ts:15, commands/castUserTarget.ts:492, combat/monsterHitSpell/shared.ts:20"),
  e(22, "ACCURACY_ABILITY_ID", "Fighting", "Accuracy", "Adds to-hit. 22, 105 and 106 share one slot: the largest counts.", "RCIMS", "amount", "max",
    "player/abilities.ts:6, player/stats.ts:258, combat/fighter.ts:672", { sameAs: [105, 106] }),
  e(23, null, "Spell Effects", "Kill Dead", "Refused on a living monster (the undead-only gate); no effect elsewhere.", "S", "onOff", "perSlot",
    "commands/castMonsterTarget.ts:310, commands/cast/shared.ts:156"),
  e(24, null, "Defense", "Alignment Armor", "Bonus armor class against an opponent of another alignment class (0 or 2).", "RCIM", "amount", "sum",
    "combat/fighter.ts:407,653"),
  e(25, null, "Defense", "Alignment Armor (Unused)", "No effect in this game: loaded for an alignment-class-0 opponent, then overwritten by 24 before use.", "RCIM", "amount", "sum",
    "combat/fighter.ts:403", { noEffect: true, unclear: "The class-0 arm loads 25 and falls through to the class-2 arm, which overwrites it (ruled a mechanic, vanilla-bug-fixes.md); no other read found." }),
  e(26, null, "Spell Effects", "Sense Magic", "Tells how magical the item is, graded by its 28 value; no effect on a creature (instant, on an item).", "S", "onOff", "perSlot",
    "commands/castItemTarget.ts:170, commands/castUserTarget.ts:641"),
  e(27, "StealthBonus", "Skills", "Stealth", "Added to the stealth total.", "RCISU", "amount", "sum", "player/stats.ts:389"),
  e(28, "MAGICAL_ABILITY", "Item Rules", "Magical", "The item is refused to a holder of anti-magic (51); the value is the grade that Sense Magic (26) tells.", "IM", "amount", "first",
    "commands/equip.ts:19,121, commands/castItemTarget.ts:171, combat/hitMagic.ts:37",
    { monsterCombine: "sum", byKind: { monster: "Only hit-magic (142) or a weapon's 28 at least this strong can hit the monster." } }),
  e(29, "PUNCH_ABILITY", "Fighting", "Punch Skill", "Martial skill for punch; needed to fight unarmed with martial arts.", "CISU", "amount", "sum",
    "commands/martial.ts:8, commands/attack.ts:128"),
  e(30, "KICK_ABILITY", "Fighting", "Kick Skill", "Martial skill for kick.", "CISU", "amount", "sum", "commands/martial.ts:9"),
  e(31, "BASH_ABILITY", "Fighting", "Bash", "`bash` is refused without it.", "RCISU", "onOff", "presence", "commands/specialAttack.ts:45,133"),
  e(32, "SMASH_ABILITY", "Fighting", "Smash", "`smash` is refused without it; kept only if the class reaches its level.", "CG", "onOff", "presence",
    "commands/specialAttack.ts:46,148, player/stats.ts:100"),
  e(34, "DodgeBonus", "Defense", "Dodge", "Dodge; also the martial-arts base.", "RCIMSU", "amount", "sum", "player/stats.ts:27, combat/fighter.ts:416,701"),
  e(35, "JUMPKICK_ABILITY", "Fighting", "Jumpkick Skill", "Martial skill for jumpkick.", "CISU", "amount", "sum", "commands/martial.ts:10"),
  e(36, "SpellAccuracyBonus", "Magic", "Spell Accuracy", "Adds to spell accuracy.", "RCIMS", "amount", "sum",
    "player/stats.ts, commands/castMonsterTarget.ts:339", { byKind: { monster: "Adds to the monster's magic resistance." } }),
  e(37, "PicklocksAbility", "Skills", "Picklocks", "Needed to pick locks; the value adds to the skill.", "RCISU", "amount", "sum", "player/stats.ts:414-416"),
  e(38, "TrackingAbility", "Skills", "Tracking", "Needed to track; the value adds to the skill.", "RCISU", "amount", "sum", "player/stats.ts:398"),
  e(39, "ThieveryAbility", "Skills", "Thievery", "Needed to steal; the value adds to the skill.", "RCISU", "amount", "sum", "player/stats.ts:407"),
  e(40, "FindTraps", "Skills", "Find Traps", "Trap finding; needed before disarming.", "RCISU", "amount", "sum", "player/stats.ts:424-436"),
  e(41, "DisarmTraps", "Skills", "Trap Disarming", "Trap disarming.", "RCISU", "amount", "sum", "player/stats.ts:424-436"),
  e(42, "ABL_LEARN_SPELL", "Item Rules", "Scroll Spell", "A scroll holds the spell numbered by the value; the holder must be able to use that spell.", "I", "spell", "each",
    "commands/equip.ts:145"),
  e(43, "ABL_ONETIMECAST", "Item Rules", "Casts Once", "The item casts the spell numbered by the value, once.", "I", "spell", "each",
    "combat/weaponAutoUse.ts:21, commands/consume.ts:220"),
  ...STAT_NAMES.map((stat, i) =>
    e(44 + i, "ALTERED_STAT_ABILITIES", "Body", `Alter ${stat}`, `Changes ${stat}; training is refused while it is held.`, "RCIS", "amount", "sum",
      "commands/train.ts:31, world/spellGave.ts:17")),
  e(51, "ABILITY_RESIST_GATE", "Magic", "Anti-magic", "Magical items (28) are refused to the holder; spells of resist type 1 must roll against it.", "RCIMS", "onOff", "presence",
    "commands/equip.ts:18, combat/monsterHitSpell/shared.ts:14, world/roomCast.ts:144"),
  e(52, null, "Spell Effects", "Gives the Caster Evil Points", "Gives the caster evil points (checked before the effect).", "S", "other", "perSlot",
    "commands/castUserTarget.ts:750, commands/castMonsterTarget.ts:310"),
  e(53, "ABILITY_BLINDING_LIGHT", "Senses", "Bright Light", "Light given to the room.", "RCISU", "amount", "sum", "commands/light.ts:17,88,130"),
  e(54, "ABL_GENLIGHT", "Item Rules", "Gives Light", "A readied item gives this much light.", "I", "amount", "sum", "commands/consume.ts:213,335, commands/drop.ts:17"),
  e(55, "ABL_GENLIGHTTIME", "Item Rules", "Light Duration", "No effect in this game: the engine has no light-duration timer.", "I", "unclear", "unclear",
    "commands/consume.ts:107,220, world/playerTicks.ts:550",
    { noEffect: true, unclear: "The DLL adds it to a personal light timer (+0x6a9) the engine does not keep; no shipped item carries it." }),
  e(57, "SEE_HIDDEN_ABILITY_ID", "Senses", "See Hidden", "The holder sees hidden things.", "RCISU", "onOff", "orFlag",
    "player/abilities.ts:20, player/seeHidden.ts:25"),
  e(58, "Crits", "Fighting", "Critical Hits", "Adds to critical-hit chance.", "RCISU", "amount", "sum", "player/stats.ts:257,367"),
  e(59, null, "Item Rules", "Class May Use", "Lets the class numbered by the value use the item.", "I", "class", "each", "commands/equip.ts:90"),
  e(60, "ABILITY_FEAR", "Spell Effects", "Fear", "Afraid: a monster stays out; a chance to flee each round.", "MS", "percent", "presence",
    "combat/autocombat/monsterRound.ts:98, world/monsterSpells.ts:104"),
  resist(65, "Stone", 2),
  resist(66, "Lightning", 3),
  e(67, null, "Spell Effects", "Quickness", "Sets the quick status.", "S", "onOff", "presence", "commands/castUserTargetHooks.ts:154-162"),
  e(68, null, "Spell Effects", "Slowness", "Sets the slow status; on a monster, it moves half as often.", "S", "onOff", "presence", "commands/castUserTargetHooks.ts:154-162"),
  e(69, "ABL_MANA", "Magic", "Spell Power", "Marks the holder as a caster (mana shown) and adds to spell power.", "RCIS", "amount", "sum", "commands/status.ts:83, player/stats.ts:379"),
  e(70, "Spellcasting", "Magic", "Spellcasting", "Adds to the spellcasting stat.", "RCIS", "amount", "sum", "player/stats.ts:379"),
  e(71, "CONFUSION_ABILITY", "Spell Effects", "Confusion", "Chance to be confused.", "S", "percent", "sum", "player/confusion.ts:36", { monsterCombine: "max" }),
  e(72, "SHIELD_ABILITY", "Defense", "Damage Shield", "Damages whoever strikes the holder.", "ISM", "amount", "first", "combat/damageShield.ts:8", { monsterCombine: "max" }),
  e(73, "ABILITY_REMOVES", "Spell Effects", "Dispel", "Removes the effect of the ability numbered by the value (-1 all).", "S", "ability", "perSlot",
    "commands/castUserTarget.ts:534, world/roomCast.ts:214"),
  e(74, null, "Spell Effects", "Hold", "Sets the held status; a monster holding it does not move.", "S", "onOff", "presence", "commands/castUserTargetHooks.ts:154-162"),
  e(75, null, "Spell Effects", "Paralyse", "Sets the paralysed status.", "S", "onOff", "presence", "commands/castUserTargetHooks.ts:154-162"),
  e(76, null, "Spell Effects", "Mute", "Sets the muted status.", "S", "onOff", "presence", "commands/castUserTargetHooks.ts:154-162"),
  e(77, "PerceptionBonus", "Senses", "Perception", "Added to perception.", "RCISU", "amount", "sum", "player/stats.ts:379"),
  e(78, null, "Monster Rules", "Is an Animal", "Spells with 80 work only on a monster holding it.", "M", "onOff", "presence", "commands/castMonsterTarget.ts:317"),
  e(79, "MageBind", "Magic", "Blocks Spells", "Every cast is refused.", "SU", "onOff", "presence", "commands/castNoTarget.ts:842-846"),
  e(80, null, "Spell Effects", "Animals Only", "Works only on a monster with 78.", "S", "onOff", "perSlot", "commands/castMonsterTarget.ts:317"),
  e(81, "ABILITY_FREEDOM", "Spell Effects", "Freedom", "Frees the target, ending hold (74) and paralysis (75); a holder cannot be held or paralysed.", "S", "onOff", "presence",
    "commands/castUserTarget.ts:555,764"),
  e(82, "ABL_CURSED", "Item Rules", "Cursed", "The item cannot be removed or dropped.", "I", "onOff", "presence", "commands/equip.ts:159, commands/drop.ts:18, commands/shop.ts:545"),
  e(83, "ABL_MAJORCURSE", "Item Rules", "Major Curse", "The item cannot be removed or dropped; only a caster above this level can lift it (ability 84).", "I", "level", "presence",
    "commands/equip.ts:159, commands/drop.ts:18, commands/castUserTarget.ts:585"),
  e(84, null, "Spell Effects", "Lift Curse", "Takes off the target's cursed armor (82, or 83 below the caster's level); target kinds 2 and 6 only, instant only.", "S", "onOff", "perSlot",
    "commands/castUserTarget.ts:576-587"),
  e(85, null, "Spell Effects", "Shatter", "Shatters the wielded item if the value exceeds its 86.", "S", "amount", "perSlot", "commands/castUserTarget.ts:589"),
  e(86, null, "Item Rules", "Shatter Resistance", "The item resists shatter (85) up to this value.", "IS", "amount", "first",
    "commands/castUserTargetHooks.ts:281", { byKind: { spell: "No effect in a spell." } }),
  e(87, "SPEED_ABILITY_ID", "Fighting", "Speed", "Energy per swing, as a percent; sources are averaged for a player.", "RCIMS", "percent", "average",
    "player/abilities.ts:17, combat/fighter.ts:661", { monsterCombine: "max" }),
  e(88, "HpBonus", "Body", "Maximum Hit Points", "Adds to maximum hit points and hit points.", "IS", "amount", "sum", "world/timedEffects.ts:227, commands/items.ts:299"),
  ...MOVES.map((mv, i) => e(89 + i, "MARTIAL_ACC_ABILITY", "Fighting", `${title(mv)} Accuracy`, `Martial accuracy for ${mv}.`, "CISU", "amount", "sum", "combat/fighter.ts:17-21,507")),
  ...MOVES.map((mv, i) => e(92 + i, "MARTIAL_DMG_ABILITY", "Fighting", `${title(mv)} Damage`, `Martial damage for ${mv}.`, "CISU", "amount", "sum", "combat/fighter.ts:23-27,507")),
  e(95, null, "Spell Effects", "Leaves the Target Near Death", "Deals the damage that leaves the target one point above the death threshold (instant only).", "S", "onOff", "perSlot",
    "commands/castUserTarget.ts:592-604"),
  e(96, "Encumbrance", "Body", "Carry Weight", "Changes maximum carry weight by this percent.", "RCIS", "percent", "sum", "player/stats.ts:232, player/formulas.ts:47"),
  e(97, null, "Item Rules", "Good Only", "Refused to a neutral (legal level 0-1) or evil (2-5) holder.", "IS", "onOff", "presence", "commands/equip.ts:130-134"),
  e(98, null, "Item Rules", "Evil Only", "Refused to a neutral (legal level 0-1) or good (6-7) holder.", "IS", "onOff", "presence", "commands/equip.ts:130-134"),
  e(99, null, "Defense", "Damage Reduction Percent", "Scales worn damage reduction by (100 + value) percent.", "RCIS", "percent", "sum", "combat/fighter.ts:502"),
  e(100, "ABL_LOYAL", "Item Rules", "Loyal", "The item cannot be dropped or robbed.", "I", "onOff", "presence", "commands/rob.ts:178, world/hangup.ts:91"),
  e(101, "CONFUSION_MESSAGE", "Spell Effects", "Confusion Message", "The message shown with confusion (71).", "S", "message", "sum", "player/confusion.ts:38", { monsterCombine: "max" }),
  e(102, "LightFooted", "Skills", "Light-footed", "Stealth capability from the race.", "R", "onOff", "presence", "player/stats.ts:387"),
  e(103, "Stealthy", "Skills", "Stealthy", "Stealth capability from the class.", "C", "onOff", "presence", "player/stats.ts:388"),
  e(104, null, "Defense", "Attacker Accuracy", "Adjusts an attacker's to-hit against the holder.", "RCIMS", "amount", "sum", "combat/fighter.ts:704"),
  e(105, "ACCURACY_ABILITY_ID", "Fighting", "Accuracy", "Adds to-hit; shares one slot with 22 and 106: the largest counts.", "RCIMS", "amount", "max", "player/abilities.ts:6"),
  e(106, "ACCURACY_ABILITY_ID", "Fighting", "Accuracy", "Adds to-hit; shares one slot with 22 and 105: the largest counts.", "RCIMS", "amount", "max", "player/abilities.ts:6"),
  e(107, null, "Spell Effects", "Blind", "Sets the blind status.", "S", "onOff", "presence", "commands/castUserTargetHooks.ts:154-162"),
  e(108, null, "Spell Effects", "Living Targets Only", "Refused on a monster with 109; no effect elsewhere.", "S", "onOff", "perSlot", "commands/castMonsterTarget.ts:319"),
  e(109, null, "Monster Rules", "Is Not Living", "Spells with 108 are refused on it.", "M", "onOff", "presence", "commands/castMonsterTarget.ts:320"),
  e(110, null, "Item Rules", "Not Good", "Refused to a good (legal level 6-7) holder.", "IS", "onOff", "presence", "commands/equip.ts:130-134"),
  e(111, null, "Item Rules", "Not Evil", "Refused to an evil (legal level 2-5) holder.", "IS", "onOff", "presence", "commands/equip.ts:130-134"),
  e(112, null, "Item Rules", "Neutral Only", "Refused to an evil (2-5) or good (6-7) holder.", "IS", "onOff", "presence", "commands/equip.ts:130-134, quests/script.ts:565"),
  e(113, null, "Spell Effects", "Unused Spell Effect", "No effect in this game: a spell slot whose arm is empty for every cast kind.", "S", "other", "perSlot",
    "commands/castUserTarget.ts:231, commands/castMonsterTarget.ts:165, world/roomCast.ts:43", { noEffect: true }),
  e(114, "ABL_AUTOUSE", "Item Rules", "Auto Use", "Percent chance on each use; once it triggers, the later casts-once (43) slots cast their spells.", "I", "percent", "each", "combat/weaponAutoUse.ts:19-15, commands/consume.ts:207"),
  e(115, "WEAR_OFF_MESSAGE", "Spell Effects", "Wear-off Message", "The message shown when the spell wears off.", "S", "message", "first", "world/timedEffects.ts:262"),
  e(116, "BACKSTAB_TOHIT_ABILITY", "Fighting", "Backstab", "Backstab to-hit; a weapon needs it to backstab.", "CIU", "amount", "sum", "combat/fighter.ts:47, commands/specialAttack.ts:47"),
  e(117, "BACKSTAB_BONUS_MIN_ABILITY", "Fighting", "Backstab Minimum", "Adds to backstab minimum damage.", "CIU", "amount", "sum", "combat/fighter.ts:45"),
  e(118, "BACKSTAB_BONUS_MAX_ABILITY", "Fighting", "Backstab Maximum", "Adds to backstab maximum damage.", "CIU", "amount", "sum", "combat/fighter.ts:46"),
  e(119, "ABL_DELCLEANUP", "Item Rules", "Removed at Cleanup", "The nightly sweep removes it from the floor.", "I", "onOff", "presence", "world/nightlySweep.ts:148"),
  e(120, "EXTRA_MESSAGE", "Spell Effects", "Extra Message", "An extra message shown with the spell.", "S", "message", "first", "commands/cast/display.ts:131"),
  e(121, null, "Item Rules", "Recharge", "The nightly cleanup resets the item's charges to this value.", "I", "amount", "first", "world/nightlyCleanup.ts:181"),
  e(122, null, "Spell Effects", "Ends a Spell", "Removes the spell numbered by the value.", "S", "spell", "perSlot", "commands/castNoTarget.ts:100"),
  e(123, null, "Body", "Hit Point Regeneration", "Hit points regained per tick.", "RCISU", "amount", "sum", "world/playerTicks.ts:28"),
  e(124, "NEGATE_ABILITY_ID", "Spell Effects", "Negate", "A spell slot (124, X) zeroes ability X while it lasts.", "S", "ability", "perSlot", "player/abilities.ts:54, combat/fighter.ts:147"),
  ...Array.from({ length: 8 }, (_, i) =>
    e(125 + i, "ABL_QUEST1", "Quests", `Quest Counter ${i + 1}`, "A quest counter held in a grant slot.", "G", "other", "sum", "player/loadValidation.ts:184")),
  e(135, null, "Item Rules", "Minimum Level", "The item is refused below this level.", "I", "level", "each", "commands/equip.ts:126"),
  e(136, null, "Item Rules", "Maximum Level", "The item is refused above this level.", "I", "level", "each", "commands/equip.ts:127"),
  e(137, "SHIELD_MESSAGE", "Defense", "Damage Shield Message", "The message shown with the damage shield (72).", "ISM", "message", "first", "combat/damageShield.ts:9"),
  e(138, "ABL_VISIBLEPLACED", "Item Rules", "Shown on the Floor", "A placed item is shown on the floor.", "I", "onOff", "presence", "world/roomState.ts:77"),
  e(139, "ABILITY_MAGIC_IMMUNITY", "Magic", "Magic Immunity", "Refuses spells below this level (bypassed by 144).", "RCIMS", "level", "sum",
    "combat/monsterHitSpell/shared.ts:13, commands/castUserTarget.ts:786, commands/castMonsterTarget.ts:335"),
  e(140, null, "Spell Effects", "Destination Room", "Teleports to the room numbered by the value.", "S", "room", "perSlot", "commands/castUserTarget.ts:606"),
  e(141, null, "Spell Effects", "Destination Map", "The map of the teleport room.", "S", "map", "perSlot", "commands/castUserTarget.ts:609"),
  e(142, "HIT_MAGIC_ABILITY", "Fighting", "Hit Magic", "Lets bare hands or a weapon hit a magical monster: its 28 total, less this, must be 0.", "CISU", "amount", "sum",
    "combat/hitMagic.ts:9,37"),
  e(143, null, "Spell Effects", "Clear Item", "Erases the item numbered by the value from the caster's room.", "S", "item", "perSlot", "commands/castUserTarget.ts:612"),
  e(144, null, "Spell Effects", "Ignores Magic Immunity", "Ignores the target's magic immunity (139).", "S", "onOff", "perSlot",
    "commands/castUserTarget.ts:760,786, commands/castMonsterTarget.ts:322,335"),
  e(145, null, "Body", "Mana Regeneration", "Spell points regained per tick.", "RCISU", "amount", "sum", "world/playerTicks.ts:28"),
  e(146, "PACK_ALERT_ABILITY", "Monster Rules", "Pack Alert", "Alerts the guard monster numbered by the value.", "M", "monster", "first", "combat/packAlert.ts:6"),
  resist(147, "Water", 5),
  e(148, null, "Spell Effects", "Text Block", "Runs the text block numbered by the value.", "S", "textBlock", "perSlot", "commands/castUserTarget.ts:615"),
  e(149, null, "Item Rules", "Removed at Night", "The nightly cleanup removes the item.", "I", "onOff", "first", "world/nightlyCleanup.ts:184"),
  e(150, null, "Spell Effects", "Heal Mana", "Restores spell points.", "S", "amount", "perSlot", "commands/castUserTarget.ts:620"),
  e(151, null, "Spell Effects", "Cast Again", "Casts the spell numbered by the value next.", "S", "spell", "perSlot", "commands/castUserTarget.ts:633"),
  e(153, null, "Spell Effects", "Ends a Spell (second)", "Removes the spell numbered by the value.", "S", "spell", "perSlot", "commands/castNoTarget.ts:100"),
  e(154, "ABL_KEEPVISIBLE", "Item Rules", "Kept at Cleanup", "The nightly sweep keeps it on the floor.", "I", "onOff", "presence", "world/nightlySweep.ts:150"),
  e(155, "ABILITY_DEATH_SCRIPT", "Item Rules", "Death Text", "The text block run after the holder dies.", "I", "textBlock", "last", "world/playerDeath.ts:143"),
  e(157, null, "Spell Effects", "Move Room Items", "The room's items go to the room numbered by the value.", "S", "room", "perSlot", "world/roomCast.ts:237"),
  e(158, "REQ_TO_HIT_ABILITY", "Monster Rules", "Needs a Weapon", "Only a weapon holding exactly this value can hit the monster.", "MIS", "other", "sum",
    "combat/reqToHit.ts:8", { monsterCombine: "sum" }),
  e(159, "KaiBind", "Magic", "Blocks Kai", "A kai-casting class cannot cast.", "SU", "onOff", "presence", "commands/castNoTarget.ts:852"),
  e(160, "ABILITY_LEARN_SPELL", "Magic", "Teaches a Spell", "Teaches the spell numbered by the value.", "ISG", "spell", "each", "quests/script.ts:37, commands/items.ts:302"),
  e(161, null, "Spell Effects", "Open Doors", "Bashes open the exits of the caster's room.", "S", "other", "perSlot", "commands/cast/shared.ts:52,158"),
  e(162, "ABL_LORE", "Spell Effects", "Lore", "Tells an item's lore if its level is at most the value.", "S", "level", "perSlot", "commands/castItemTarget.ts:9"),
  e(163, null, "Spell Effects", "Component", "Needs and consumes the item numbered by the value.", "S", "item", "each", "commands/castUserTarget.ts:767"),
  e(164, null, "Spell Effects", "Cast-again Chance", "The chance for 151's spell to follow.", "S", "percent", "perSlot", "commands/castUserTarget.ts:636"),
  e(165, null, "Magic", "Spell Magnitude", "Scales the caster's spell magnitude by this percent.", "RCISU", "percent", "sum", "commands/castUserTarget.ts:267"),
  e(166, null, "Magic", "Spell Duration", "Adds to the caster's spell duration.", "RCISU", "amount", "sum", "commands/castUserTarget.ts:292"),
  e(178, null, "Senses", "No Look", "Other players do not see the holder's look.", "RCIS", "onOff", "presence", "net/selfView.ts:195"),
  e(179, "DisarmTrapsValue", "Skills", "Trap Bonus", "Extra trap skill.", "RCISU", "amount", "sum", "player/stats.ts:424-436"),
  e(180, "PicklocksValue", "Skills", "Picklocks Bonus", "Adds to picklocks.", "RCISU", "amount", "sum", "player/stats.ts:414-416"),
  e(181, "ABL_GANGDEED", "Item Rules", "House Deed", "The deed to the gang house numbered by the value.", "I", "house", "first", "world/gangHouses.ts:104"),
  e(182, "ABL_GANGTAX", "Item Rules", "House Tax", "Gang house item (tax) for the house numbered by the value.", "I", "house", "first", "world/gangHouses.ts:110"),
  e(183, "ABL_GANGITEM", "Item Rules", "House Item", "Gang house item for the house numbered by the value.", "I", "house", "first", "world/nightlyCleanup.ts:185"),
  e(184, "ABL_GANGSHOPITEM", "Item Rules", "Gang Shop Item", "Gang shop item for the house numbered by the value.", "I", "house", "first", "world/nightlyCleanup.ts:185"),
  e(185, "NO_ATTACK_IF_ITEM", "Monster Rules", "Spares Carriers", "The monster does not attack a carrier of the item numbered by the value.", "M", "item", "sum", "combat/beingAttacked.ts:21"),
  e(186, "perfectStealth", "Skills", "Silent Sneaking", "Sneaking is always quiet; kept only if the class reaches its level.", "RCIG", "onOff", "presence", "player/stats.ts:495,100"),
  e(187, "MEDITATE_ABILITY", "Magic", "Meditate", "`meditate` is allowed; kept only if the class reaches its level.", "G", "onOff", "presence", "commands/meditate.ts:9, player/stats.ts:100"),
];

const BY_ID: ReadonlyMap<number, AbilityCatalogEntry> = new Map(ABILITY_CATALOG.map((a) => [a.id, a]));

/** The catalog entry for an id, or a "No effect in this game" entry for an id the engine never reads (0 = no ability). */
export function abilityInfo(id: number): AbilityCatalogEntry {
  return BY_ID.get(id) ?? {
    id, key: null, name: id === 0 ? "No ability" : `Ability ${id}`, group: null, sentence: "No effect in this game.", noEffect: true,
    kinds: [], value: "other", combine: "sum", source: "no read in packages/engine/src (editor-ability-census.md)",
  };
}

/** What the ability does on one kind of record (label map question 9): that kind's own line, else the entry's sentence. */
export function abilitySentence(id: number, kind?: AbilityKind): string {
  const a = abilityInfo(id);
  return (kind && a.byKind?.[kind]) ?? a.sentence;
}

const SHARED_IDS: ReadonlySet<number> = new Set(ABILITY_CATALOG.flatMap((a) => a.sameAs ?? []));

/**
 * The ability picker's entries in order (label map questions 5, 7, 8): by group in {@link ABILITY_GROUPS} order, the
 * no-effect ids last in their group, then by name. An id that shares another's entry (105, 106 under 22) is not listed
 * again; a search for it finds the entry through `sameAs`. Given a kind, only abilities the engine reads on that kind.
 */
export function abilityPickerList(kind?: AbilityKind): AbilityCatalogEntry[] {
  const rank = (a: AbilityCatalogEntry) => ABILITY_GROUPS.indexOf(a.group!) * 2 + (a.noEffect ? 1 : 0);
  return ABILITY_CATALOG.filter((a) => !SHARED_IDS.has(a.id) && (!kind || a.kinds.includes(kind)))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.id - b.id);
}

// ── Where a spell carrying the id acts, per cast kind. Copies of the engine's dispatch tables; step 4's coverage test holds them equal.
/** `effect` = the table's handler acts; `none` = a table id whose arm for this kind is empty in the DLL too; `lasting` = outside the table: held while a
 * lasting spell runs (an instant spell does nothing but the "silly spell" line). */
export type SpellUse = "effect" | "none" | "lasting";
export type SpellCastKind = "user" | "monster" | "room" | "item";

const set = (...ids: number[]): ReadonlySet<number> => new Set(ids);
const range = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);
/** commands/castUserTarget.ts:231 TABLE_IDS; the 7c5c no-ops at :641; pre-checks 52/144/74/75/19/163 at :750-770. */
const USER_TABLE = set(0, 1, 6, 8, 11, 12, 15, 16, 17, 18, 19, 20, 23, 26, ...range(44, 49), 52, 73, 80, 81, 84, 85, 86, 88, 95, 97, 98,
  101, ...range(108, 115), 120, 122, 140, 141, 143, 144, 148, 150, 151, 153, 160, 164);
const USER_NONE = set(0, 23, 26, 52, 80, 86, 97, 98, 101, ...range(108, 115), 120, 122, 144, 153);
/** Ids that act through the pre-check loop (castUserTarget.ts:750-770): 52 evil points, 144 pierce immunity, 163 component (outside the table). */
const USER_PRECHECK = set(52, 144, 163);
/** commands/castMonsterTarget.ts:165 TABLE_IDS; handlers at :565-684; pre-checks 6/23/52/80/108/144/163 at :199-330. */
const MONSTER_TABLE = set(0, 1, 6, 8, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 23, 26, 52, 53, 80, 86, 95, 97, 98, 101, ...range(108, 115),
  120, 122, 143, 144, 148, 150, 151, 153, 164);
const MONSTER_EFFECT = set(1, 6, 8, 11, 12, 17, 18, 19, 20, 23, 52, 80, 95, 108, 143, 144, 151, 164);
/** world/roomCast.ts:43-46 ACTIVE / TABLE. */
const ROOM_TABLE = set(0, 1, 6, 8, 11, 12, 15, 16, 17, 18, 19, 20, 23, 26, ...range(44, 49), 52, 73, 80, 81, 84, 85, 86, 88, 95, 97, 98, 101,
  ...range(108, 115), 120, 122, 140, 141, 143, 144, 148, 150, 153, 157);
const ROOM_EFFECT = set(1, 8, 11, 12, 15, 16, 17, 18, 19, 20, ...range(44, 49), 73, 81, 84, 85, 88, 95, 140, 141, 143, 148, 150, 157);
/** commands/castItemTarget.ts:161 CIT_TABLE_IDS; only 26 (detect magic) and 162 (lore) act on an item; :58 silly set and the rest do nothing. */
const ITEM_EFFECT = set(26, 162);

/** What a spell slot holding `id` does when the spell is cast on `kind` (engine dispatch tables, cited above). */
export function abilitySpellUse(id: number, kind: SpellCastKind): SpellUse {
  switch (kind) {
    case "user":
      if (USER_PRECHECK.has(id)) return "effect";
      if (!USER_TABLE.has(id)) return "lasting";
      return USER_NONE.has(id) && !USER_PRECHECK.has(id) ? "none" : "effect";
    case "monster":
      if (id === 163) return "effect"; // the component pre-check, castMonsterTarget.ts:326
      if (!MONSTER_TABLE.has(id)) return "lasting";
      return MONSTER_EFFECT.has(id) ? "effect" : "none";
    case "room":
      if (!ROOM_TABLE.has(id)) return "lasting";
      return ROOM_EFFECT.has(id) ? "effect" : "none";
    case "item":
      return ITEM_EFFECT.has(id) ? "effect" : "none";
  }
}
