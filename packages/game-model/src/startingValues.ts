/**
 * What a new record starts with (SYS-platform-beta/editor-first-record), keyed like fieldTables.ts ("kind.field[].sub"; a list
 * field's own key holds the whole list). Every required field of a kind New Record offers is in exactly one of the two tables:
 * `STARTING_VALUES`, or `ASKED_FIELDS` (a real choice with no neutral answer, or a reference: never invented).
 * Sources: "shipped" = the share of vanilla records holding the value; the fields' meanings are cited in the editor's
 * fieldNamesData.ts. 0 = none / no effect unless a line says otherwise. Two fields are worked out, not chosen
 * (`newRecord.ts`): monsters.physicalOrder and spells.abilitySlotMask.
 */
const FIVE = [0, 0, 0, 0, 0];
const each = (prefix: string, names: string, value: unknown): Record<string, unknown> =>
  Object.fromEntries(names.split(" ").map((n) => [`${prefix}${n}`, value]));
const STATS = "str int wil hea agi chr";
const COINS = "runic platinum gold silver copper";
const EXIT = "type para1 para2 para3 para4 destination.y destination.z"; // type 0 Normal, no settings: shipped 91%

export const STARTING_VALUES: Readonly<Record<string, unknown>> = {
  // Human's row: the race with no bonus and no penalty
  ...each("races.baseStats.", STATS, 40),
  ...each("races.maxStats.", STATS, 100),
  "races.statPointPool": 100, // shipped 100%
  ...each("races.", "hpPerLevel expModifier", 0),
  "races.abilities": [],

  // the shipped modes; no magic, and no limit on weapons (8 Every weapon) or armour (9 Platemail, the heaviest)
  ...each("classes.", "minHpPerLevel maxHpPerLevel hpPerLevel", 4),
  "classes.combatMultiplier": 5,
  ...each("classes.", "expModifier castingType spellMultiplier titleTextBlock", 0),
  "classes.weaponType": 8,
  "classes.armourType": 9,
  "classes.abilities": [],

  // group 0 / index 0 match a new room's 0 / 0, and that room spawns nothing until its maxRegen and maxIndex are set
  ...each("monsters.", "physicalOrder group index hpRegen experience monsterType packSizeLimit gameLimit follow magicResist bsDefence "
    + "weaponNumber defense ac regenTime gender", 0),
  "monsters.description": [],
  "monsters.expMulti": 1, // the monster's level: shipped 79%
  "monsters.maxEnergy": 1000, // shipped 93%
  "monsters.alignment": 3, // Neutral: does not attack on sight
  "monsters.packGroup": 1, // shipped 83%
  "monsters.undead": false,
  ...each("monsters.", "charmLvl charmRes", 9999), // not charmed until the builder says so: shipped 35% and 37%, the modes (0 = any level can)
  // always five slots in the shipped data; action type 0 = an unused slot
  ...each("monsters.", "accuracy minDamage maxDamage energyCost actionTypes actionThresholds spells spellAccuracy spellCastLevels "
    + "hitMessages dodgeMessages missMessages attackHitSpell", FIVE),
  "monsters.abilities": [],
  "monsters.drops": [],
  "monsters.drops[].uses": -1, // shipped 76%
  ...each("monsters.currency.", COINS, 0),

  "items.description": [],
  "items.type": 10, // General: neither worn nor wielded
  ...each("items.", "weight wornOn weaponType armourType minDamage maxDamage speed acValue absorption accuracy cost costType reqStr "
    + "gameLimit readTB destructMsg", 0),
  "items.uses": -1, // shipped 72%
  ...each("items.", "gettable robable", true), // shipped 77%, 72%
  ...each("items.", "notDroppable retainAfterUses destroyOnDeath", false),
  ...each("items.", "abilities classRestrictions raceRestrictions", []),
  "items.negate": Array<number>(20).fill(0), // always 20 words
  "items.cash": FIVE,
  "items.level": 1, // shipped 64%
  "items.hiddenDescription": ["", "", ""], // always 3 lines

  // the room a link to an empty square makes (editor server/ops/exitLink.ts newRoom)
  "rooms.description": "",
  ...each("rooms.", "roomType attributes lightLevel minIndex maxIndex maxRegen monsterType numMons", 0),
  ...each("rooms.", "exits spawnMonsters", []),
  "rooms.newSpot": false,
  ...each("rooms.exits[].", EXIT, 0),
  ...each("rooms.deadExits[].", EXIT, 0),
  ...each("rooms.roomItems[].", "uses", -1), // shipped 97%
  ...each("rooms.hiddenItems[].", "uses", -1), // shipped 99%
  ...each("rooms.roomItems[].", "extra", 0),
  ...each("rooms.hiddenItems[].", "extra", 0),

  "spells.description": "",
  "spells.descLines": ["", ""], // always 2 lines
  ...each("spells.", "level manaCost energy typeOfResists resistAbility msgStyle levelCap mageryA mageryB min max duration minIncrease "
    + "lvlsMinIncr maxIncrease lvlsMaxIncr durIncrease lvlsDurIncr abilitySlotMask", 0),
  "spells.spellType": 3, // General: shipped 71%
  "spells.target": 1, // Self: shipped 38%, the mode
  "spells.typeOfAttack": 4, // Normal, no element: shipped 79%
  "spells.difficulty": 100, // shipped 46%, the mode
  "spells.abilities": [],

  ...each("shops.", "description items", []),
  ...each("shops.", "shopType markup classLimit", 0), // General store, base price, every class
  ...each("shops.", "minLevel maxLevel", 1), // trainers only: shipped 67%, 53%
  "shops.items[].quantity": 0,
  "shops.items[].restockRate": 240, // the modes of a shelf that restocks: 240 minutes, 1 at a time, always
  "shops.items[].restockAmount": 1,
  "shops.items[].restockChance": 100,

  ...each("messages.", "line1 line2 line3", ""), // a death message has only its third line
  "textblocks.linkTo": 0,
  "textblocks.parts": 1, // shipped 98%

  ...each("actions.", "singleToUser singleToRoom userToUser userToOtherUser userToRoom monsterToUser monsterToRoom inventoryToUser "
    + "inventoryToRoom floorItemToUser floorItemToRoom", ""),
  "actions.flags": 0,

  "spawnmonsters.spawnQuantity": 1, // shipped 97%
  ...each("spawnmonsters.", "equippedArmor weaponNumber follow defense ac experience hpRegen group monsterType", 0),
  "spawnmonsters.drops": [],
  "spawnmonsters.drops[].uses": -1, // shipped 81%
  ...each("spawnmonsters.currency.", COINS, 0),
  "spawnmonsters.maxEnergy": 1000, // shipped 98%
  "spawnmonsters.alignment": 3, // Neutral, as monsters
};

const REF = "names another record";
/** Required fields a new record leaves empty and asks for, and why. */
export const ASKED_FIELDS: Readonly<Record<string, string>> = {
  ...Object.fromEntries("races classes monsters items spells shops messages textblocks spawnmonsters".split(" ").map((k) => [`${k}.id`, "its number"])),
  ...Object.fromEntries("races classes monsters items rooms spells shops actions maps".split(" ").map((k) => [`${k}.name`, "its name"])),
  ...Object.fromEntries("races classes monsters items spells".split(" ").flatMap((k) => [
    [`${k}.abilities[].id`, REF], [`${k}.abilities[].value`, "how strong the effect is; 0 has a meaning of its own (a spell's: its cast power)"],
  ])),
  ...Object.fromEntries(["rooms.exits[].", "rooms.deadExits[]."].flatMap((p) => [
    [`${p}direction`, "which way it goes"], [`${p}destination.map`, REF], [`${p}destination.x`, REF],
  ])),
  ...Object.fromEntries(["rooms.roomItems[].", "rooms.hiddenItems[]."].flatMap((p) => [[`${p}itemId`, REF], [`${p}slot`, "each item has its own slot"]])),
  "monsters.maxHp": "how tough it is: 0 is no monster, and no shipped value is common",
  "monsters.drops[].itemId": REF,
  "monsters.drops[].chance": "how often it drops",
  "rooms.mapNumber": "its map",
  "rooms.roomNumber": "its number",
  "shops.items[].itemId": REF,
  "shops.items[].maxQuantity": "how many it stocks",
  "textblocks.text": "its text",
  "maps.content": "its text",
  "config.key": "its name",
  "config.value": "its value",
  "spawnmonsters.monsterTemplateId": REF,
  "spawnmonsters.zoneId": REF,
  "spawnmonsters.roomId": REF,
  "spawnmonsters.variantName": "its name",
  "spawnmonsters.maxHp": "as monsters.maxHp",
  "spawnmonsters.drops[].itemId": REF,
};
