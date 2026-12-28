/*
 * Field ranges and enum/flag tables for rooms, items and monsters (SYS-platform-beta/editor-field-ranges-enums, O5a).
 * Generated once from the s665 re-analyst sweep (struct room/item/monster in the recovered, offsets asserted
 * equal to extract-dat.py's). ADR-0013: cites only (file:line + name), no source text. Edit by hand from here on.
 *
 * Ranges (path = kind.field, "[]" = each list element):
 * - width: what the DLL struct field can hold. Where the struct type and extract-dat.py's reading differed, the DLL's type
 *   decides (SYS-data-extraction/extract-width-mismatches, O17: mmud/docs/extract-width-mismatches.md). The DLL is built with
 *   Borland -K (MAKDLL.CFG), so a plain `char` is uint8; every shipped value fits the DLL's type (DAT scan). An exit's para1 is
 *   held as int32 (the JSON's encoding of the 32-bit field; each exit type reads its own part). Split fields (roomType's low
 *   byte, an exit's x/map halves, negate words) use the extractor's reading alone.
 * - advisory (`ADVISORY_RANGES`): a DLL table span, a warning and never a refusal (the width is still enforced), kept only
 *   when every BYO and example value is inside it. A percent or number the DLL only compares (follow, drop chance, spell
 *   accuracy, gang house) has no span: out-of-span values have vanilla behaviour. No span, with the value that broke it:
 *   rooms.lightLevel (cap 900 is on the summed light; data 1000), items.uses (-1 sentinel; data -10),
 *   monsters.actionThresholds[] (cumulative percent 100; data 232).
 * - none: fields the DAT does not store (an exit's direction is its slot; destination y/z, dead-exit constants, item slots,
 *   physicalOrder) and bools.
 * Labels: src "game-text" = the game prints it; "ours" = a name the player never sees from the game (a sysop/debug table, a
 * constant name, or the sysop-set runic name). A game-text label long enough to be the game's own line is reworded and
 * carries `textId` (SYS-platform-beta/release-no-original-text): the editor shows the operator's text for it.
 */

export interface FieldRange {
  /**
   * width: what the stored field can hold (enforced: the store refuses a value outside it, as the DAT could not hold it).
   * advisory: game meaning narrower than the width (a DLL table span): the DLL would still load the value, so it is a
   * warning (validateRecord's `checkRecord(...).warnings`), never a refusal (main s665).
   */
  tier: "width" | "advisory";
  min: number;
  max: number;
  cite: string;
}

/** A list limit is the struct's array length: the stored layout holds no more, so it is always enforced. */
export interface ListLimit {
  max: number;
  cite: string;
}

export type LabelSource = "game-text" | "ours";

export interface EnumEntry {
  /** A value (`values`), a bit (`flags`), or absent for a band. */
  value?: number;
  /** Band bounds, inclusive (`bands`): an open end is absent. */
  min?: number;
  max?: number;
  /** Our words for the entry: what the editor shows when the server sends no game text for it. */
  label: string;
  /**
   * The game's own text for this entry, by DLL string id (ADR-0040: the release carries no original text, so the label is
   * reworded and the words come from the operator's originals). The editor API sends `{id: text}` for every textId
   * (`/editor/api/kinds` `gameText`) and the form shows that text in place of `label` (editor fieldLabels.ts).
   */
  textId?: string;
  src: LabelSource;
  cite: string;
}

export interface EnumTable {
  /** values: one entry per value; flags: one per bit (the field is a sum of them); bands: value ranges. */
  kind: "values" | "flags" | "bands";
  /** The schema paths that use this table (`FieldSpec.enum`). */
  fields: string[];
  entries: EnumEntry[];
  /** Values the field can hold that have no label (the form shows them raw). */
  unlabelled: string[];
}

/**
 * The words a world may put before a critical hit's verb (`world.critWord`, SYS-platform-beta/example-crit-word-pick): the
 * owner's list (s729), a dropdown with no free text. Absent = the game text's own line.
 */
export const CRIT_WORDS = ["savagely", "brutally", "fiercely", "viciously", "squarely", "critically"] as const;
export type CritWord = (typeof CRIT_WORDS)[number];

export const FIELD_RANGES: Record<string, FieldRange> = {
  "items.abilities[].id": {tier: "width", min: -32768,max: 32767,cite: "item.abilities (int16)"},
  "items.abilities[].value": {tier: "width", min: -32768,max: 32767,cite: "item.abilvals (int16)"},
  "items.absorption": {tier: "width", min: -32768,max: 32767,cite: "item.dr (int16)"},
  "items.acValue": {tier: "width", min: -32768,max: 32767,cite: "item.ac (int16)"},
  "items.accuracy": {tier: "width", min: -32768,max: 32767,cite: "item.accuracy (int16)"},
  "items.armourType": {tier: "width", min: -32768,max: 32767,cite: "item.armtype (int16)"},
  "items.cash[]": {tier: "width", min: -2147483648,max: 2147483647,cite: "item.cash (int32)"},
  "items.classRestrictions[]": {tier: "width", min: -32768,max: 32767,cite: "item.classes (int16)"},
  "items.cost": {tier: "width", min: 0,max: 65535,cite: "item.cost (uint16)"},
  "items.costType": {tier: "width", min: 0,max: 255,cite: "item.currency (uint8)"},
  "items.destructMsg": {tier: "width", min: -2147483648,max: 2147483647,cite: "item.destroymsg (int32)"},
  "items.gameLimit": {tier: "width", min: 0,max: 65535,cite: "item.limit (uint16)"},
  "items.hitMsg": {tier: "width", min: -2147483648,max: 2147483647,cite: "item.hitmsg (int32)"},
  "items.id": {tier: "width", min: -2147483648,max: 2147483647,cite: "item.number (int32)"},
  "items.level": {tier: "width", min: 0,max: 65535,cite: "item.level (uint16)"},
  "items.maxDamage": {tier: "width", min: -32768,max: 32767,cite: "item.maxdmg (int16)"},
  "items.minDamage": {tier: "width", min: -32768,max: 32767,cite: "item.mindmg (int16)"},
  "items.missMsg": {tier: "width", min: -2147483648,max: 2147483647,cite: "item.missmsg (int32)"},
  "items.negate[]": {tier: "width", min: -32768,max: 32767,cite: "item.negates (int32); extract-dat.py reads int16 (split field)"},
  "items.raceRestrictions[]": {tier: "width", min: -2147483648,max: 2147483647,cite: "item.races (int32)"},
  "items.readTB": {tier: "width", min: -2147483648,max: 2147483647,cite: "item.textnum (int32)"},
  "items.reqStr": {tier: "width", min: -32768,max: 32767,cite: "item.strreq (int16)"},
  "items.speed": {tier: "width", min: -32768,max: 32767,cite: "item.speed (int16)"},
  "items.type": {tier: "width", min: -32768,max: 32767,cite: "item.type (int16)"},
  "items.uses": {tier: "width", min: -32768,max: 32767,cite: "item.charges (int16)"},
  "items.weaponType": {tier: "width", min: -32768,max: 32767,cite: "item.wpntype (int16)"},
  "items.weight": {tier: "width", min: -32768,max: 32767,cite: "item.weight (int16)"},
  "items.wornOn": {tier: "width", min: 0,max: 255,cite: "item.worn (uint8)"},
  "monsters.abilities[].id": {tier: "width", min: -32768,max: 32767,cite: "monster.abilities (int16)"},
  "monsters.abilities[].value": {tier: "width", min: -32768,max: 32767,cite: "monster.abilvals (int16)"},
  "monsters.ac": {tier: "width", min: -32768,max: 32767,cite: "monster.ac (int16)"},
  "monsters.accuracy[]": {tier: "width", min: -32768,max: 32767,cite: "monster.atkaccs (int16)"},
  "monsters.actionThresholds[]": {tier: "width", min: 0,max: 255,cite: "monster.atkpcts (char = uint8 under -K, MAKDLL.CFG); compared zero-extended attack_monster_user"},
  "monsters.actionTypes[]": {tier: "width", min: 0,max: 255,cite: "monster.atktypes (char = uint8 under -K, MAKDLL.CFG); switch attack_monster_user (229 = default: no attack)"},
  "monsters.alignment": {tier: "width", min: -32768,max: 32767,cite: "monster.alignment (int16)"},
  "monsters.attackHitSpell[]": {tier: "width", min: -32768,max: 32767,cite: "monster.hitspells (int16)"},
  "monsters.bsDefence": {tier: "width", min: 0,max: 255,cite: "monster.bsdefense (char = uint8 under -K, MAKDLL.CFG); move_monster_to_fighter"},
  "monsters.charmLvl": {tier: "width", min: 0,max: 65535,cite: "monster.charmlvl (uint16)"},
  "monsters.charmRes": {tier: "width", min: -32768,max: 32767,cite: "monster.charmres (int16)"},
  "monsters.createSpellNumber": {tier: "width", min: -32768,max: 32767,cite: "monster.createspell (int16)"},
  "monsters.currency.copper": {tier: "width", min: 0,max: 4294967295,cite: "monster.cash (uint32)"},
  "monsters.currency.gold": {tier: "width", min: 0,max: 4294967295,cite: "monster.cash (uint32)"},
  "monsters.currency.platinum": {tier: "width", min: 0,max: 4294967295,cite: "monster.cash (uint32)"},
  "monsters.currency.runic": {tier: "width", min: 0,max: 4294967295,cite: "monster.cash (uint32)"},
  "monsters.currency.silver": {tier: "width", min: 0,max: 4294967295,cite: "monster.cash (uint32)"},
  "monsters.deathMsg": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.deathmsg (int32)"},
  "monsters.deathSpellNumber": {tier: "width", min: -32768,max: 32767,cite: "monster.deathspell (int16)"},
  "monsters.defense": {tier: "width", min: -32768,max: 32767,cite: "monster.dr (int16)"},
  "monsters.descTxt": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.namelist (int32)"},
  "monsters.dodgeMessages[]": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.defmsgs (int32)"},
  "monsters.drops[].chance": {tier: "width", min: 0,max: 255,cite: "monster.itempcts (char = uint8 under -K, MAKDLL.CFG); percent compared unclamped at generate_monster"},
  "monsters.drops[].itemId": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.items (int32)"},
  "monsters.drops[].uses": {tier: "width", min: -32768,max: 32767,cite: "monster.itemuses (int16)"},
  "monsters.energyCost[]": {tier: "width", min: -32768,max: 32767,cite: "monster.atkenergies (int16)"},
  "monsters.equippedArmor": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.wornitem (int32)"},
  "monsters.expMulti": {tier: "width", min: 0,max: 4294967295,cite: "monster.level (uint32)"},
  "monsters.experience": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.exp (int32)"},
  "monsters.follow": {tier: "width", min: -32768,max: 32767,cite: "monster.followpct (int16); percent compared unclamped at"},
  "monsters.gameLimit": {tier: "width", min: 0,max: 65535,cite: "monster.maxalive (uint16)"},
  "monsters.gender": {tier: "width", min: 0,max: 255,cite: "monster.gender (char = uint8 under -K, MAKDLL.CFG)"},
  "monsters.greetTxt": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.talktext (int32)"},
  "monsters.group": {tier: "width", min: -32768,max: 32767,cite: "monster.montype (int16)"},
  "monsters.hitMessages[]": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.hitmsgs (int32)"},
  "monsters.hpRegen": {tier: "width", min: -32768,max: 32767,cite: "monster.hpregen (int16)"},
  "monsters.id": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.number (int32)"},
  "monsters.index": {tier: "width", min: -32768,max: 32767,cite: "monster.genindex (int16)"},
  "monsters.magicResist": {tier: "width", min: -32768,max: 32767,cite: "monster.magicres (int16)"},
  "monsters.maxDamage[]": {tier: "width", min: -32768,max: 32767,cite: "monster.atkmaxs (int16)"},
  "monsters.maxEnergy": {tier: "width", min: 0,max: 65535,cite: "monster.energy (uint16)"},
  "monsters.maxHp": {tier: "width", min: -32768,max: 32767,cite: "monster.maxhp (int16)"},
  "monsters.minDamage[]": {tier: "width", min: -32768,max: 32767,cite: "monster.atkmins (int16)"},
  "monsters.missMessages[]": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.missmsgs (int32)"},
  "monsters.monsterType": {tier: "width", min: -32768,max: 32767,cite: "monster.grouprole (int16)"},
  "monsters.moveMsg": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.arrivemsg (int32)"},
  "monsters.packGroup": {tier: "width", min: -32768,max: 32767,cite: "monster.group (int16)"},
  "monsters.packSizeLimit": {tier: "width", min: 0,max: 255,cite: "monster.maxfollow (char = uint8 under -K, MAKDLL.CFG)"},
  "monsters.regenTime": {tier: "width", min: 0,max: 255,cite: "monster.regenhrs (char = uint8 under -K, MAKDLL.CFG); x60 into unsigned long generate_monster"},
  "monsters.spellAccuracy[]": {tier: "width", min: 0,max: 255,cite: "monster.spellpcts (char = uint8 under -K, MAKDLL.CFG); cumulative percent compared unclamped at"},
  "monsters.spellCastLevels[]": {tier: "width", min: 0,max: 255,cite: "monster.spelllvls (char = uint8 under -K, MAKDLL.CFG); char level arg monster_cast_random_spell"},
  "monsters.spells[]": {tier: "width", min: -32768,max: 32767,cite: "monster.spells (int16)"},
  "monsters.talkTxt": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.randtext (int32)"},
  "monsters.weaponNumber": {tier: "width", min: -2147483648,max: 2147483647,cite: "monster.weapon (int32)"},
  "rooms.areaMax": {tier: "width", min: -32768,max: 32767,cite: "room.areamax (int16)"},
  "rooms.attributes": {tier: "width", min: 0,max: 4294967295,cite: "room.flags (uint32)"},
  "rooms.byNumber": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.genmonster (int32)"},
  "rooms.controlRoom": {tier: "width", min: 0,max: 4294967295,cite: "room.ctlroom (uint32)"},
  "rooms.deadExits[].para1": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.exitpar1s (uint32); held as int32 (every 32-bit value once; shipped -999), each exit type reads its own part: move_user EXIT_ALIGNMENT low word as int"},
  "rooms.deadExits[].para2": {tier: "width", min: -32768,max: 32767,cite: "room.exitpar2s (int16)"},
  "rooms.deadExits[].para3": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.exitpar3s (int32)"},
  "rooms.deadExits[].para4": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.exitpar4s (int32)"},
  "rooms.deadExits[].type": {tier: "width", min: -32768,max: 32767,cite: "room.exittypes (int16)"},
  "rooms.deathRoom": {tier: "width", min: 0,max: 4294967295,cite: "room.deathroom (uint32)"},
  "rooms.exitRoom": {tier: "width", min: 0,max: 4294967295,cite: "room.huproom (uint32)"},
  "rooms.exits[].destination.map": {tier: "width", min: -32768,max: 32767,cite: "room.exits (uint32); extract-dat.py reads int16 (split field)"},
  "rooms.exits[].destination.x": {tier: "width", min: -32768,max: 32767,cite: "room.exits (uint32); extract-dat.py reads int16 (split field)"},
  "rooms.exits[].para1": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.exitpar1s (uint32); held as int32 (every 32-bit value once; shipped -999), each exit type reads its own part: move_user EXIT_ALIGNMENT low word as int"},
  "rooms.exits[].para2": {tier: "width", min: -32768,max: 32767,cite: "room.exitpar2s (int16)"},
  "rooms.exits[].para3": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.exitpar3s (int32)"},
  "rooms.exits[].para4": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.exitpar4s (int32)"},
  "rooms.exits[].type": {tier: "width", min: -32768,max: 32767,cite: "room.exittypes (int16)"},
  "rooms.gangHouse": {tier: "width", min: 0,max: 65535,cite: "room.ganghouse (uint16); above GH_WHITE (10) skipped, not refused, at ljngame_mcurou"},
  "rooms.hiddenItems[].extra": {tier: "width", min: -32768,max: 32767,cite: "room.hidcounts (int16)"},
  "rooms.hiddenItems[].itemId": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.hiditems (int32)"},
  "rooms.hiddenItems[].uses": {tier: "width", min: -32768,max: 32767,cite: "room.hiduses (int16)"},
  "rooms.lightLevel": {tier: "width", min: -32768,max: 32767,cite: "room.light (int16)"},
  "rooms.mapNumber": {tier: "width", min: 0,max: 4294967295,cite: "room.mapnum (uint32)"},
  "rooms.maxIndex": {tier: "width", min: -32768,max: 32767,cite: "room.maxlevel (int16)"},
  "rooms.maxRegen": {tier: "width", min: 0,max: 255,cite: "room.maxmonsters (uint8)"},
  "rooms.minIndex": {tier: "width", min: -32768,max: 32767,cite: "room.minlevel (int16)"},
  "rooms.monsterType": {tier: "width", min: -32768,max: 32767,cite: "room.mongroup (int16)"},
  "rooms.numMons": {tier: "width", min: 0,max: 255,cite: "room.nummonsters (uint8)"},
  "rooms.permNpc": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.specmon (int32)"},
  "rooms.pickTrap": {tier: "width", min: -32768,max: 32767,cite: "room.picktrap (int16)"},
  "rooms.placed[]": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.placed (int32)"},
  "rooms.regenDelay": {tier: "width", min: -32768,max: 32767,cite: "room.regendelay (int16)"},
  "rooms.roomItems[].extra": {tier: "width", min: -32768,max: 32767,cite: "room.itemcounts (int16)"},
  "rooms.roomItems[].itemId": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.items (int32)"},
  "rooms.roomItems[].uses": {tier: "width", min: -32768,max: 32767,cite: "room.itemuses (int16)"},
  "rooms.roomNumber": {tier: "width", min: 0,max: 4294967295,cite: "room.roomnum (uint32)"},
  "rooms.roomSpell": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.roomspell (int32)"},
  "rooms.roomType": {tier: "width", min: 0,max: 255,cite: "room.type (int16); extract-dat.py reads uint8 (split field)"},
  "rooms.shopNum": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.shopnum (int32)"},
  "rooms.spawnMonsters[]": {tier: "width", min: 0,max: 4294967295,cite: "room.monsters (uint32)"},
  "rooms.specialCommand": {tier: "width", min: -2147483648,max: 2147483647,cite: "room.cmdtext (int32)"},
};

/**
 * Game meaning narrower than the width (a DLL table span, cited), checked as a WARNING: the DLL would still load the value
 * (main s665). Kept only where every BYO and example value is inside it.
 */
export const ADVISORY_RANGES: Record<string, FieldRange> = {
  "items.armourType": {tier: "advisory", min: 0,max: 9,cite: "ARM_; (table span)"},
  "items.costType": {tier: "advisory", min: 0,max: 4,cite: "CUR_; display_shop_items (array bound without a check)"},
  "items.type": {tier: "advisory", min: 0,max: 10,cite: "ITEM_; (code span)"},
  "items.weaponType": {tier: "advisory", min: 0,max: 3,cite: "WPN_; (table span)"},
  "items.wornOn": {tier: "advisory", min: 0,max: 19,cite: "WORN_; (array bound without a check)"},
  "monsters.alignment": {tier: "advisory", min: 0,max: 6,cite: "ALIGN_; alignments[8] (table span, no runtime clamp)"},
  "monsters.gender": {tier: "advisory", min: 0,max: 2,cite: "pronouns[3]; (array bound without a check)"},
  "monsters.group": {tier: "advisory", min: 0,max: 38,cite: "MTYPE_; montypes[40] (table span)"},
  "monsters.monsterType": {tier: "advisory", min: 0,max: 3,cite: "FOLLOW_; followtypes[5] (table span, no runtime clamp)"},
  "rooms.exits[].type": {tier: "advisory", min: 0,max: 24,cite: "EXIT_; (table span)"},
  "rooms.maxRegen": {tier: "advisory", min: 0,max: 15,cite: "NROOMMONS; (effective bound by array size)"},
  "rooms.monsterType": {tier: "advisory", min: 0,max: 38,cite: "MTYPE_; montypes (table span)"},
  "rooms.numMons": {tier: "advisory", min: 0,max: 15,cite: "NROOMMONS (run-time count; authored value is always 0 in the VIR)"},
  "rooms.roomType": {tier: "advisory", min: 0,max: 7,cite: "ROOM_; (table span)"},
};

/** Most entries a list field holds (the DLL struct's array length). */
export const LIST_LIMITS: Record<string, ListLimit> = {
  "items.abilities": {max: 20,cite: "NITEMABILS"},
  "items.cash": {max: 5,cite: "NCURRENCY"},
  "items.classRestrictions": {max: 10,cite: "item.classes[10]"},
  "items.negate": {max: 20,cite: "10 longs = 20 int16 words (struct item.negates[10]; extract-dat reads 20 words)"},
  "items.raceRestrictions": {max: 10,cite: "item.races[10]"},
  "monsters.abilities": {max: 10,cite: "NRECABILS"},
  "monsters.accuracy": {max: 5,cite: "NMONATTACKS"},
  "monsters.actionThresholds": {max: 5,cite: "NMONATTACKS"},
  "monsters.actionTypes": {max: 5,cite: "NMONATTACKS"},
  "monsters.attackHitSpell": {max: 5,cite: "NMONATTACKS"},
  "monsters.dodgeMessages": {max: 5,cite: "NMONATTACKS"},
  "monsters.drops": {max: 10,cite: "NMONITEMS"},
  "monsters.energyCost": {max: 5,cite: "NMONATTACKS"},
  "monsters.hitMessages": {max: 5,cite: "NMONATTACKS"},
  "monsters.maxDamage": {max: 5,cite: "NMONATTACKS"},
  "monsters.minDamage": {max: 5,cite: "NMONATTACKS"},
  "monsters.missMessages": {max: 5,cite: "NMONATTACKS"},
  "monsters.spellAccuracy": {max: 5,cite: "NMONSPELLS"},
  "monsters.spellCastLevels": {max: 5,cite: "NMONSPELLS"},
  "monsters.spells": {max: 5,cite: "NMONSPELLS"},
  "rooms.exits": {max: 10,cite: "NDIRS"},
  "rooms.hiddenItems": {max: 15,cite: "NHIDITEMS"},
  "rooms.placed": {max: 10,cite: "NPLACED"},
  "rooms.roomItems": {max: 17,cite: "NROOMITEMS"},
  "rooms.spawnMonsters": {max: 15,cite: "NROOMMONS"},
  // String lists: one stored line per entry (SYS-platform-beta/editor-content-string-limits).
  "items.description": {max: 6,cite: "extract-dat.py:443 Desc1-6 (six String*60 lines)"},
  "items.hiddenDescription": {max: 3,cite: "extract-dat.py:567 hiddesc[3][61] (item struct +0x239)"},
  "monsters.description": {max: 4,cite: "extract-dat.py:656-662 DescLine1-4 (String*70)"},
  "shops.description": {max: 3,cite: "extract-dat.py:839 desc[3][53] (struct shop)"},
  "spells.descLines": {max: 2,cite: "extract-dat.py:322-324 DescA, DescB"},
  "textblocks.partTexts": {max: 255,cite: "ours: a host bound on a block's parts (the DAT's PartNum is int16; vanilla's longest block has 62)"},
  "world.hairLengths": {max: 32,cite: "ours: a creation-form choice list, not a DLL buffer (engine data/worldData.ts APPEARANCE_LIST_MAX)"},
  "world.hairColors": {max: 32,cite: "ours: a creation-form choice list, not a DLL buffer (engine data/worldData.ts APPEARANCE_LIST_MAX)"},
  "world.eyeColors": {max: 32,cite: "ours: a creation-form choice list, not a DLL buffer (engine data/worldData.ts APPEARANCE_LIST_MAX)"},
};

/**
 * Which control characters a content string may hold (SYS-platform-beta/editor-content-string-limits). Builder text goes
 * to every player's terminal as it is, so C0/C1 controls are refused except:
 * - lines: a line break (a room description is its stored lines joined by "\n").
 * - ansi: line break, carriage return, tab, and ESC only as the colour/cursor codes the vanilla text blocks, help and ANSI
 *   maps carry (`ANSI_CSI_FINALS`), including the ones a part end or line break cuts short. No OSC/DCS/APC (links, title),
 *   no terminal reports (CSI n / c: the terminal answers as if the player typed it), no private modes, no reset.
 */
export type TextControls = "none" | "lines" | "ansi";

/** The longest a stored string can be. `lines`: it is stored lines joined by "\n" (count and width per line). */
export interface StringLimit {
  max: number;
  lines?: { max: number; width: number };
  controls: TextControls;
  cite: string;
}

/** CSI final bytes the vanilla text uses (BYO scan, s697): SGR m, cursor A-D/H/d, erase J, save/restore s/u, and an inert "[". */
export const ANSI_CSI_FINALS = "mABCDHdJsu[";
/** An ESC followed (past line breaks) by one of these and nothing else: "s", in four vanilla blocks; inert in xterm.js. */
export const ANSI_ESC_FINALS = "s";

const NONE = "none" as const;
/** Widths are what extract-dat.py reads back for the field (`read_string(data, offset, width)`). "ours": the DAT does not store it. */
export const STRING_LIMITS: Record<string, StringLimit> = {
  "abilitynames.value": {max: 64,controls: NONE,cite: "ours: names read from the DLL's string segment (extract_ability_names; longest 34)"},
  "actions.name": {max: 29,controls: NONE,cite: "extract-dat.py:1113 Name String*29"},
  "actions.singleToUser": {max: 74,controls: NONE,cite: "extract-dat.py:1115 String*74"},
  "actions.singleToRoom": {max: 74,controls: NONE,cite: "extract-dat.py:1117 String*74"},
  "actions.userToUser": {max: 74,controls: NONE,cite: "extract-dat.py:1119 String*74"},
  "actions.userToOtherUser": {max: 74,controls: NONE,cite: "extract-dat.py:1121 String*74"},
  "actions.userToRoom": {max: 74,controls: NONE,cite: "extract-dat.py:1123 String*74"},
  "actions.monsterToUser": {max: 74,controls: NONE,cite: "extract-dat.py:1125 String*74"},
  "actions.monsterToRoom": {max: 74,controls: NONE,cite: "extract-dat.py:1127 String*74"},
  "actions.inventoryToUser": {max: 74,controls: NONE,cite: "extract-dat.py:1129 String*74"},
  "actions.inventoryToRoom": {max: 74,controls: NONE,cite: "extract-dat.py:1131 String*74"},
  "actions.floorItemToUser": {max: 74,controls: NONE,cite: "extract-dat.py:1133 String*74"},
  "actions.floorItemToRoom": {max: 74,controls: NONE,cite: "extract-dat.py:1135 String*74"},
  "classes.name": {max: 29,controls: NONE,cite: "extract-dat.py:261 Name String*29"},
  "classes.description": {max: 1000,controls: NONE,cite: "ours: the creation wizard's blurb, not in the DAT (longest 119)"},
  "config.key": {max: 64,controls: NONE,cite: "ours: an options file key"},
  "config.value": {max: 1024,controls: NONE,cite: "ours: an options file value"},
  "helptopics.keywords": {max: 256,controls: NONE,cite: "ours: WCCMMHLP.MSG topic keywords (extract-help.py; longest 128)"},
  "helptopics.body": {max: 16384,controls: "ansi",cite: "ours: WCCMMHLP.MSG topic text (extract-help.py; longest 2220)"},
  "items.name": {max: 29,controls: NONE,cite: "extract-dat.py:441 Name String*29"},
  "items.description[]": {max: 60,controls: NONE,cite: "extract-dat.py:443 Desc1-6 String*60"},
  "items.hiddenDescription[]": {max: 60,controls: NONE,cite: "extract-dat.py:570 hiddesc[3][61], read 60"},
  "maps.name": {max: 12,controls: NONE,cite: "ours: a DOS 8.3 file name (*.ANS beside the DATs)"},
  "maps.content": {max: 65536,controls: "ansi",cite: "ours: an ANSI map file (longest 3803)"},
  "messages.line1": {max: 74,controls: NONE,cite: "extract-dat.py:90 MessageLine1 String*74"},
  "messages.line2": {max: 74,controls: NONE,cite: "extract-dat.py:92 MessageLine2 String*74"},
  "messages.line3": {max: 74,controls: NONE,cite: "extract-dat.py:94 MessageLine3 String*74"},
  "monsters.name": {max: 29,controls: NONE,cite: "extract-dat.py:581 Name String*29"},
  "monsters.description[]": {max: 70,controls: NONE,cite: "extract-dat.py:656-662 DescLine1-4 String*70"},
  "races.name": {max: 29,controls: NONE,cite: "extract-dat.py:185 Name String*29"},
  "races.description": {max: 1000,controls: NONE,cite: "ours: the creation wizard's blurb, not in the DAT (longest 135)"},
  "rooms.name": {max: 53,controls: NONE,cite: "extract-dat.py:871 Name String*53"},
  "rooms.description": {max: 7 * 71 + 6,lines: {max: 7,width: 71},controls: "lines",cite: "extract-dat.py:872 Desc(0-6) String*71 x7, joined by line breaks"},
  "rooms.ansiMap": {max: 13,controls: NONE,cite: "extract-dat.py:873 AnsiMap String*13"},
  "shops.name": {max: 39,controls: NONE,cite: "extract-dat.py:791 Name String*39"},
  "shops.description[]": {max: 53,controls: NONE,cite: "extract-dat.py:839 desc[3][53]"},
  "spawnmonsters.variantName": {max: 30,controls: NONE,cite: "extract-dat.py:1242 name read 30"},
  "spells.name": {max: 29,controls: NONE,cite: "extract-dat.py:320 Name String*29"},
  "spells.description": {max: 50 + 1 + 50,controls: NONE,cite: "extract-dat.py:377 DescA + \" \" + DescB (String*50 each)"},
  "spells.descLines[]": {max: 50,controls: NONE,cite: "extract-dat.py:322-324 DescA/DescB String*50"},
  "spells.shortName": {max: 5,controls: NONE,cite: "extract-dat.py:358 ShortName String*5"},
  "textblocks.text": {max: 2000 * 255,controls: "ansi",cite: "extract-dat.py:125 Data String*2000 per part x textblocks.partTexts' part bound"},
  "textblocks.partTexts[]": {max: 2000,controls: "ansi",cite: "extract-dat.py:125 Data String*2000"},
  "world.startRoom": {max: 32,controls: NONE,cite: "ours: a \"map:room\" reference"},
  "world.recallRoom": {max: 32,controls: NONE,cite: "ours: a \"map:room\" reference"},
  "world.evilRecallRoom": {max: 32,controls: NONE,cite: "ours: a \"map:room\" reference"},
  "world.deathDropRoom": {max: 32,controls: NONE,cite: "ours: a \"map:room\" reference"},
  "world.tournamentStartRoom": {max: 32,controls: NONE,cite: "ours: a \"map:room\" reference"},
  "world.hairLengths[]": {max: 20,controls: NONE,cite: "ours: one word of a creation-form choice list (engine data/worldData.ts APPEARANCE_WORD_MAX)"},
  "world.hairColors[]": {max: 20,controls: NONE,cite: "ours: one word of a creation-form choice list (engine data/worldData.ts APPEARANCE_WORD_MAX)"},
  "world.eyeColors[]": {max: 20,controls: NONE,cite: "ours: one word of a creation-form choice list (engine data/worldData.ts APPEARANCE_WORD_MAX)"},
  "world.critWord": {max: 10,controls: NONE,cite: "ours: one word of CRIT_WORDS (the longest, critically, is 10)"},
  "spells.icon": {max: 8,controls: NONE,cite: "ours: one glyph id of spellIcons.ts SPELL_ICONS (the longest, backstab, is 8)"},
};

export const ENUM_TABLES: Record<string, EnumTable> = {
  exitDirection: {
    kind: "values",
    fields: ["rooms.exits[].direction","rooms.deadExits[].direction"],
    entries: [
      {value: 0,label: "north",src: "game-text",cite: "dirnames[0]"},
      {value: 1,label: "south",src: "game-text",cite: "dirnames[1]"},
      {value: 2,label: "east",src: "game-text",cite: "dirnames[2]"},
      {value: 3,label: "west",src: "game-text",cite: "dirnames[3]"},
      {value: 4,label: "northeast",src: "game-text",cite: "dirnames[4]"},
      {value: 5,label: "northwest",src: "game-text",cite: "dirnames[5]"},
      {value: 6,label: "southeast",src: "game-text",cite: "dirnames[6]"},
      {value: 7,label: "southwest",src: "game-text",cite: "dirnames[7]"},
      {value: 8,label: "up",src: "game-text",cite: "dirnames[8]"},
      {value: 9,label: "down",src: "game-text",cite: "dirnames[9]"},
    ],
    unlabelled: [],
  },
  exitType: {
    kind: "values",
    fields: ["rooms.exits[].type","rooms.deadExits[].type"],
    entries: [
      {value: 0,label: "Normal",src: "ours",cite: "exittypes[0]"},
      {value: 1,label: "Spell",src: "ours",cite: "exittypes[1]"},
      {value: 2,label: "Key",src: "ours",cite: "exittypes[2]"},
      {value: 3,label: "Item",src: "ours",cite: "exittypes[3]"},
      {value: 4,label: "Toll",src: "ours",cite: "exittypes[4]"},
      {value: 5,label: "Action",src: "ours",cite: "exittypes[5]"},
      {value: 6,label: "Hidden",src: "ours",cite: "exittypes[6]"},
      {value: 7,label: "Door",src: "ours",cite: "exittypes[7]"},
      {value: 8,label: "Map Change",src: "ours",cite: "exittypes[8]"},
      {value: 9,label: "Trap",src: "ours",cite: "exittypes[9]"},
      {value: 10,label: "Text",src: "ours",cite: "exittypes[10]"},
      {value: 11,label: "Gate",src: "ours",cite: "exittypes[11]"},
      {value: 12,label: "Remote Trigger",src: "ours",cite: "exittypes[12]"},
      {value: 13,label: "Class",src: "ours",cite: "exittypes[13]"},
      {value: 14,label: "Race",src: "ours",cite: "exittypes[14]"},
      {value: 15,label: "Level",src: "ours",cite: "exittypes[15]"},
      {value: 16,label: "Timed",src: "ours",cite: "exittypes[16]"},
      {value: 17,label: "Ticket",src: "ours",cite: "exittypes[17]"},
      {value: 18,label: "User Count",src: "ours",cite: "exittypes[18]"},
      {value: 19,label: "Block Guard",src: "ours",cite: "exittypes[19]"},
      {value: 20,label: "Alignment",src: "ours",cite: "exittypes[20]"},
      {value: 21,label: "Delay",src: "ours",cite: "exittypes[21]"},
      {value: 22,label: "Cast",src: "ours",cite: "exittypes[22]"},
      {value: 23,label: "Ability",src: "ours",cite: "exittypes[23]"},
      {value: 24,label: "Spell Trap",src: "ours",cite: "exittypes[24]"},
    ],
    unlabelled: ["values >= 25 (no EXIT_ code, no table entry)"],
  },
  roomType: {
    kind: "values",
    fields: ["rooms.roomType"],
    entries: [
      {value: 0,label: "Normal",src: "ours",cite: "roomtypes[0]"},
      {value: 1,label: "Shop",src: "ours",cite: "roomtypes[1]"},
      {value: 2,label: "Arena",src: "ours",cite: "roomtypes[2]"},
      {value: 3,label: "Lair",src: "ours",cite: "roomtypes[3]"},
      {value: 4,label: "Hotel",src: "ours",cite: "roomtypes[4]"},
      {value: 5,label: "Colliseum",src: "ours",cite: "roomtypes[5]"},
      {value: 6,label: "Jail",src: "ours",cite: "roomtypes[6]"},
      {value: 7,label: "Library",src: "ours",cite: "roomtypes[7]"},
    ],
    unlabelled: ["values >= 8 (no ROOM_ code)"],
  },
  roomAttributes: {
    kind: "flags",
    fields: ["rooms.attributes"],
    entries: [
      {value: 1,label: "Protected",src: "game-text",cite: ""},
      {value: 2,label: "Patrollable",src: "game-text",cite: "prints"},
      {value: 4,label: "Owned",src: "ours",cite: ""},
      {value: 8,label: "Named monster alive",src: "game-text",textId: "1160:2bce",cite: "prints"},
      {value: 16,label: "Cleanup",src: "ours",cite: ""},
      {value: 32,label: "Entry Spell",src: "ours",cite: ""},
      {value: 64,label: "Ganghouse",src: "game-text",cite: "prints"},
    ],
    unlabelled: ["bit 0x80 and above (32-bit unsigned long flags; no RF_ constant defined, none set in shipped data)"],
  },
  monsterGroupType: {
    kind: "values",
    fields: ["rooms.monsterType","monsters.group"],
    entries: [
      {value: 0,label: "Lair",src: "game-text",cite: "montypes[0]"},
      {value: 1,label: "Wanderer",src: "game-text",cite: "montypes[1]"},
      {value: 2,label: "NPC",src: "game-text",cite: "montypes[2]"},
      {value: 3,label: "Living",src: "game-text",cite: "montypes[3]"},
      {value: 4,label: "Random",src: "game-text",cite: "montypes[4]"},
      {value: 5,label: "Guard",src: "game-text",cite: "montypes[5]"},
      {value: 6,label: "Group 1",src: "game-text",cite: "montypes[6]"},
      {value: 7,label: "Group 2",src: "game-text",cite: "montypes[7]"},
      {value: 8,label: "Group 3",src: "game-text",cite: "montypes[8]"},
      {value: 9,label: "Group 4",src: "game-text",cite: "montypes[9]"},
      {value: 10,label: "Group 5",src: "game-text",cite: "montypes[10]"},
      {value: 11,label: "Group 6",src: "game-text",cite: "montypes[11]"},
      {value: 12,label: "Group 7",src: "game-text",cite: "montypes[12]"},
      {value: 13,label: "Group 8",src: "game-text",cite: "montypes[13]"},
      {value: 14,label: "Group 9",src: "game-text",cite: "montypes[14]"},
      {value: 15,label: "Group 10",src: "game-text",cite: "montypes[15]"},
      {value: 16,label: "Group 11",src: "game-text",cite: "montypes[16]"},
      {value: 17,label: "Group 12",src: "game-text",cite: "montypes[17]"},
      {value: 18,label: "Group 13",src: "game-text",cite: "montypes[18]"},
      {value: 19,label: "Group 14",src: "game-text",cite: "montypes[19]"},
      {value: 20,label: "Group 15",src: "game-text",cite: "montypes[20]"},
      {value: 21,label: "Group 16",src: "game-text",cite: "montypes[21]"},
      {value: 22,label: "Group 17",src: "game-text",cite: "montypes[22]"},
      {value: 23,label: "Group 18",src: "game-text",cite: "montypes[23]"},
      {value: 24,label: "Group 19",src: "game-text",cite: "montypes[24]"},
      {value: 25,label: "Group 20",src: "game-text",cite: "montypes[25]"},
      {value: 26,label: "Group 21",src: "game-text",cite: "montypes[26]"},
      {value: 27,label: "Group 22",src: "game-text",cite: "montypes[27]"},
      {value: 28,label: "Group 23",src: "game-text",cite: "montypes[28]"},
      {value: 29,label: "Group 24",src: "game-text",cite: "montypes[29]"},
      {value: 30,label: "Group 25",src: "game-text",cite: "montypes[30]"},
      {value: 31,label: "Group 26",src: "game-text",cite: "montypes[31]"},
      {value: 32,label: "Group 27",src: "game-text",cite: "montypes[32]"},
      {value: 33,label: "Group 28",src: "game-text",cite: "montypes[33]"},
      {value: 34,label: "Group 29",src: "game-text",cite: "montypes[34]"},
      {value: 35,label: "Group 30",src: "game-text",cite: "montypes[35]"},
      {value: 36,label: "Arena",src: "game-text",cite: "montypes[36]"},
      {value: 37,label: "Angel",src: "game-text",cite: "montypes[37]"},
      {value: 38,label: "Quest",src: "game-text",cite: "montypes[38]"},
    ],
    unlabelled: ["values >= 39 (table ends at 38; montypes[39]=NULL; indexing past it is unguarded)"],
  },
  monsterGroupRole: {
    kind: "values",
    fields: ["monsters.monsterType"],
    entries: [
      {value: 0,label: "Solo",src: "ours",cite: "followtypes[0]"},
      {value: 1,label: "Leader",src: "ours",cite: "followtypes[1]"},
      {value: 2,label: "Follower",src: "ours",cite: "followtypes[2]"},
      {value: 3,label: "Stationary",src: "ours",cite: "followtypes[3]"},
    ],
    unlabelled: ["values >= 4"],
  },
  monsterAlignment: {
    kind: "values",
    fields: ["monsters.alignment"],
    entries: [
      {value: 0,label: "Good",src: "ours",cite: "alignments[0]"},
      {value: 1,label: "Evil",src: "ours",cite: "alignments[1]"},
      {value: 2,label: "Evil (chaotic)",src: "ours",cite: "alignments[2]"},
      {value: 3,label: "Neutral",src: "ours",cite: "alignments[3]"},
      {value: 4,label: "Good (lawful)",src: "ours",cite: "alignments[4]"},
      {value: 5,label: "Evil (neutral)",src: "ours",cite: "alignments[5]"},
      {value: 6,label: "Evil (lawful)",src: "ours",cite: "alignments[6]"},
    ],
    unlabelled: ["values >= 7"],
  },
  monsterGender: {
    kind: "values",
    fields: ["monsters.gender"],
    entries: [
      {value: 0,label: "It",src: "game-text",cite: "pronouns[0]"},
      {value: 1,label: "He",src: "game-text",cite: "pronouns[1]"},
      {value: 2,label: "She",src: "game-text",cite: "pronouns[2]"},
    ],
    unlabelled: ["values >= 3 (pronouns[3] is indexed without a bound)"],
  },
  monsterActionType: {
    kind: "values",
    fields: ["monsters.actionTypes[]"],
    entries: [
      {value: 0,label: "Unused slot",src: "ours",cite: "MATK_NONE; attack_monster_user"},
      {value: 1,label: "Normal attack",src: "ours",cite: "MATK_NORMAL"},
      {value: 2,label: "Cast spell",src: "ours",cite: "MATK_SPELL"},
      {value: 3,label: "Rob",src: "ours",cite: "MATK_ROB"},
    ],
    unlabelled: ["229 (appears 44 times in shipped data, always in a slot after the used ones with threshold 0; not a MATK_ code; the DLL switch on atktypes[slot] at - its default branch was not read)","any other value >= 4"],
  },
  itemType: {
    kind: "values",
    fields: ["items.type"],
    entries: [
      {value: 0,label: "Armour",src: "ours",cite: "ITEM_"},
      {value: 1,label: "Weapon",src: "ours",cite: "ITEM_"},
      {value: 2,label: "Projectile",src: "ours",cite: "ITEM_"},
      {value: 3,label: "Special",src: "ours",cite: "ITEM_"},
      {value: 4,label: "Food",src: "ours",cite: "ITEM_"},
      {value: 5,label: "Drink",src: "ours",cite: "ITEM_"},
      {value: 6,label: "Light",src: "ours",cite: "ITEM_"},
      {value: 7,label: "Key",src: "ours",cite: "ITEM_"},
      {value: 8,label: "Container",src: "ours",cite: "ITEM_"},
      {value: 9,label: "Scroll",src: "ours",cite: "ITEM_"},
      {value: 10,label: "General",src: "ours",cite: "ITEM_"},
    ],
    unlabelled: ["values >= 11 (itemtypes[11] holds a name that would print for 11 but no ITEM_ code exists)"],
  },
  itemWornOn: {
    kind: "values",
    fields: ["items.wornOn"],
    entries: [
      {value: 0,label: "Nowhere",src: "ours",cite: "wornlocs[0]"},
      {value: 1,label: "Worn",src: "game-text",cite: "wornlocs[1]"},
      {value: 2,label: "Head",src: "game-text",cite: "wornlocs[2]"},
      {value: 3,label: "Hands",src: "game-text",cite: "wornlocs[3]"},
      {value: 4,label: "Finger",src: "game-text",cite: "wornlocs[4]"},
      {value: 5,label: "Feet",src: "game-text",cite: "wornlocs[5]"},
      {value: 6,label: "Arms",src: "game-text",cite: "wornlocs[6]"},
      {value: 7,label: "Back",src: "game-text",cite: "wornlocs[7]"},
      {value: 8,label: "Neck",src: "game-text",cite: "wornlocs[8]"},
      {value: 9,label: "Legs",src: "game-text",cite: "wornlocs[9]"},
      {value: 10,label: "Waist",src: "game-text",cite: "wornlocs[10]"},
      {value: 11,label: "Torso",src: "game-text",cite: "wornlocs[11]"},
      {value: 12,label: "Off-Hand",src: "game-text",cite: "wornlocs[12]"},
      {value: 13,label: "Finger",src: "game-text",cite: "wornlocs[13]"},
      {value: 14,label: "Wrist",src: "game-text",cite: "wornlocs[14]"},
      {value: 15,label: "Ears",src: "game-text",cite: "wornlocs[15]"},
      {value: 16,label: "Worn",src: "game-text",cite: "wornlocs[16]"},
      {value: 17,label: "Wrist",src: "game-text",cite: "wornlocs[17]"},
      {value: 18,label: "Eyes",src: "game-text",cite: "wornlocs[18]"},
      {value: 19,label: "Face",src: "game-text",cite: "wornlocs[19]"},
    ],
    unlabelled: ["values >= 20 (wornlocs[20]=NULL)"],
  },
  itemWeaponType: {
    kind: "values",
    fields: ["items.weaponType"],
    entries: [
      {value: 0,label: "Blunt, one hand",src: "ours",cite: "weapontypes[0]"},
      {value: 1,label: "Blunt, two hands",src: "ours",cite: "weapontypes[1]"},
      {value: 2,label: "Sharp, one hand",src: "ours",cite: "weapontypes[2]"},
      {value: 3,label: "Sharp, two hands",src: "ours",cite: "weapontypes[3]"},
    ],
    unlabelled: ["values >= 4 (class records have their own weapon classes, WCLS_ at; not an item value)"],
  },
  itemArmourType: {
    kind: "values",
    fields: ["items.armourType","classes.armourType"],
    entries: [
      {value: 0,label: "Natural",src: "ours",cite: "armourtypes[0]"},
      {value: 1,label: "Robes",src: "ours",cite: "armourtypes[1]"},
      {value: 2,label: "Padded",src: "ours",cite: "armourtypes[2]"},
      {value: 3,label: "Leather, soft",src: "ours",cite: "armourtypes[3]"},
      {value: 4,label: "Leather, soft studded",src: "ours",cite: "armourtypes[4]"},
      {value: 5,label: "Leather, rigid",src: "ours",cite: "armourtypes[5]"},
      {value: 6,label: "Leather, rigid studded",src: "ours",cite: "armourtypes[6]"},
      {value: 7,label: "Chainmail",src: "ours",cite: "armourtypes[7]"},
      {value: 8,label: "Scalemail",src: "ours",cite: "armourtypes[8]"},
      {value: 9,label: "Platemail",src: "ours",cite: "armourtypes[9]"},
    ],
    unlabelled: ["values >= 10"],
  },
  itemCostType: {
    kind: "values",
    fields: ["items.costType"],
    entries: [
      {value: 0,label: "copper coins",src: "game-text",textId: "1138:c8d",cite: "currnames[0]"},
      {value: 1,label: "silver coins",src: "game-text",textId: "1138:c9e",cite: "currnames[1]"},
      {value: 2,label: "gold coins",src: "game-text",textId: "1138:cac",cite: "currnames[2]"},
      {value: 3,label: "platinum coins",src: "game-text",textId: "1138:cb8",cite: "currnames[3]"},
      {value: 4,label: "runic",src: "ours",cite: "currnames[4]"},
    ],
    unlabelled: ["5 (CUR_UNDEFINED, named only in currname1)","values >= 6"],
  },
  // The DLL bands the room's SUMMED light (room value + carried light + the blinding term; get_light_level)
  // not the stored value: a room stored at 200 can still read darker or brighter. A hint for the form, not a range.
  lightLevelBands: {
    kind: "bands",
    fields: ["rooms.lightLevel"],
    entries: [
      {max: -201,label: "pitch black",src: "game-text",cite: "lightdescs[0]"},
      {min: -200,max: -151,label: "very dark",src: "game-text",cite: "lightdescs[1]"},
      {min: -150,max: -101,label: "faintly lit",src: "game-text",textId: "1118:21ec",cite: "lightdescs[2]"},
      {min: -100,max: -1,label: "dimly lit",src: "game-text",cite: "lightdescs[3]"},
      {min: 0,max: 199,label: "normal light",src: "game-text",textId: "1118:2205",cite: "lightdescs[4]"},
      {min: 200,max: 899,label: "Daylight",src: "game-text",cite: "lightdescs[5]"},
      {min: 900,label: "blinding",src: "game-text",textId: "1118:221c",cite: "lightdescs[6]"},
    ],
    unlabelled: [],
  },
  shopType: {
    kind: "values",
    fields: ["shops.shopType"],
    entries: [
      {value: 0,label: "General store",src: "ours",cite: "shoptypes[0]"},
      {value: 1,label: "Weapons",src: "ours",cite: "shoptypes[1]"},
      {value: 2,label: "Armour",src: "ours",cite: "shoptypes[2]"},
      {value: 3,label: "Items",src: "ours",cite: "shoptypes[3]"},
      {value: 4,label: "Spells",src: "ours",cite: "shoptypes[4]"},
      {value: 5,label: "Hospital",src: "ours",cite: "shoptypes[5]"},
      {value: 6,label: "Tavern",src: "ours",cite: "shoptypes[6]"},
      {value: 7,label: "Bank",src: "ours",cite: "shoptypes[7]"},
      {value: 8,label: "Training hall",src: "ours",cite: "shoptypes[8]"},
      {value: 9,label: "Inn",src: "ours",cite: "shoptypes[9]"},
      {value: 10,label: "Specific items",src: "ours",cite: "shoptypes[10]"},
      {value: 11,label: "Gang shop",src: "ours",cite: "shoptypes[11]"},
      {value: 12,label: "Deed shop",src: "ours",cite: "shoptypes[12]"},
    ],
    unlabelled: ["values >= 13 (no SHOP_ code)"],
  },
  spellType: {
    kind: "values",
    fields: ["spells.spellType"],
    entries: [
      {value: 0,label: "Auto-combat",src: "ours",cite: "spelltypes[0]"},
      {value: 1,label: "Poison",src: "ours",cite: "spelltypes[1]"},
      {value: 2,label: "Unnamed type 2",src: "ours",cite: "spelltypes[2]"},
      {value: 3,label: "General",src: "ours",cite: "spelltypes[3]"},
    ],
    unlabelled: ["values >= 4 (no SPT_ code)"],
  },
  spellTarget: {
    kind: "values",
    fields: ["spells.target"],
    entries: [
      {value: 0,label: "One target",src: "ours",cite: "spelltargets[0]"},
      {value: 1,label: "Self",src: "ours",cite: "spelltargets[1]"},
      {value: 2,label: "Self or one target",src: "ours",cite: "spelltargets[2]"},
      {value: 3,label: "Area, not the caster",src: "ours",cite: "spelltargets[3]"},
      {value: 4,label: "A monster",src: "ours",cite: "spelltargets[4]"},
      {value: 5,label: "Area, caster included",src: "ours",cite: "spelltargets[5]"},
      {value: 6,label: "Any",src: "ours",cite: "spelltargets[6]"},
      {value: 7,label: "An item",src: "ours",cite: "spelltargets[7]"},
      {value: 8,label: "A monster or one target",src: "ours",cite: "spelltargets[8]"},
      {value: 9,label: "Area, attack (split)",src: "ours",cite: "spelltargets[9]"},
      {value: 10,label: "Area, party (split)",src: "ours",cite: "spelltargets[10]"},
      {value: 11,label: "Whole area",src: "ours",cite: "spelltargets[11]"},
      {value: 12,label: "Whole area, attack",src: "ours",cite: "spelltargets[12]"},
      {value: 13,label: "Whole area, party",src: "ours",cite: "spelltargets[13]"},
    ],
    unlabelled: ["values >= 14 (no TGT_ code)"],
  },
  spellElement: {
    kind: "values",
    fields: ["spells.typeOfAttack"],
    entries: [
      {value: 0,label: "Cold",src: "ours",cite: "ELEM_; element read"},
      {value: 1,label: "Fire",src: "ours",cite: "ELEM_; element read"},
      {value: 2,label: "Stone",src: "ours",cite: "ELEM_; element read"},
      {value: 3,label: "Lightning",src: "ours",cite: "ELEM_; element read"},
      {value: 4,label: "Normal",src: "ours",cite: "ELEM_; element read"},
      {value: 5,label: "Water",src: "ours",cite: "ELEM_; element read"},
      {value: 6,label: "Poison",src: "ours",cite: "ELEM_; element read"},
    ],
    unlabelled: ["values >= 7 (no ELEM_ code)"],
  },
  spellResists: {
    kind: "values",
    fields: ["spells.typeOfResists"],
    entries: [
      {value: 0,label: "Never resisted",src: "ours",cite: "SRES_; resist check"},
      {value: 1,label: "Resisted only by anti-magic",src: "ours",cite: "SRES_; resist check"},
      {value: 2,label: "Always resistable",src: "ours",cite: "SRES_; resist check"},
    ],
    unlabelled: ["values >= 3 (no SRES_ code)"],
  },
  spellResistStat: {
    kind: "values",
    fields: ["spells.resistAbility"],
    entries: [
      {value: 0,label: "Magic resistance",src: "ours",cite: "statnames[0]"},
      {value: 1,label: "Strength",src: "ours",cite: "statnames[1]"},
      {value: 2,label: "Agility",src: "ours",cite: "statnames[2]"},
      {value: 3,label: "Health",src: "ours",cite: "statnames[3]"},
      {value: 4,label: "Intellect",src: "ours",cite: "statnames[4]"},
      {value: 5,label: "Willpower",src: "ours",cite: "statnames[5]"},
      {value: 6,label: "Charm",src: "ours",cite: "statnames[6]"},
    ],
    unlabelled: ["values >= 7 (no RSTAT_ code)"],
  },
  magicType: {
    kind: "values",
    fields: ["spells.mageryA","classes.castingType"],
    entries: [
      {value: 0,label: "None",src: "ours",cite: "magerytypes[0]"},
      {value: 1,label: "Mage",src: "ours",cite: "magerytypes[1]"},
      {value: 2,label: "Priest",src: "ours",cite: "magerytypes[2]"},
      {value: 3,label: "Druid",src: "ours",cite: "magerytypes[3]"},
      {value: 4,label: "Bard",src: "ours",cite: "magerytypes[4]"},
      {value: 5,label: "Kai",src: "ours",cite: "magerytypes[5]"},
    ],
    unlabelled: ["values >= 6 (no MAGERY_ code)"],
  },
  classWeaponType: {
    kind: "values",
    fields: ["classes.weaponType"],
    entries: [
      {value: 0,label: "One-handed blunt",src: "ours",cite: "weaponclasses[0]"},
      {value: 1,label: "Two-handed blunt",src: "ours",cite: "weaponclasses[1]"},
      {value: 2,label: "One-handed sharp",src: "ours",cite: "weaponclasses[2]"},
      {value: 3,label: "Two-handed sharp",src: "ours",cite: "weaponclasses[3]"},
      {value: 4,label: "Any one-handed",src: "ours",cite: "weaponclasses[4]"},
      {value: 5,label: "Any two-handed",src: "ours",cite: "weaponclasses[5]"},
      {value: 6,label: "Any sharp",src: "ours",cite: "weaponclasses[6]"},
      {value: 7,label: "Any blunt",src: "ours",cite: "weaponclasses[7]"},
      {value: 8,label: "Every weapon",src: "ours",cite: "weaponclasses[8]"},
      {value: 9,label: "Limited",src: "ours",cite: "weaponclasses[9]"},
    ],
    unlabelled: ["values >= 10 (no WCLS_ code)"],
  },
  actionTargets: {
    kind: "flags",
    fields: ["actions.flags"],
    entries: [
      {value: 1,label: "No target",src: "ours",cite: "AT_SINGLE"},
      {value: 2,label: "Another player",src: "ours",cite: "AT_USER"},
      {value: 4,label: "A monster",src: "ours",cite: "AT_MONSTER"},
      {value: 8,label: "A carried item",src: "ours",cite: "AT_INVENTORY"},
      {value: 0x10,label: "An item on the floor",src: "ours",cite: "AT_FLOOR"},
      {value: 0x20,label: "Any target (likely)",src: "ours",cite: "AT_BIT20 (no name in)"},
      {value: 0x40,label: "Keep through a data update",src: "ours",cite: "AT_KEEP"},
    ],
    unlabelled: ["bit 0x80 and above (no AT_ constant)"],
  },
  spellMessageStyle: {
    kind: "flags",
    fields: ["spells.msgStyle"],
    entries: [
      {value: 1,label: "Other wording (names the target and amount)",src: "ours",cite: "SPF_ALTMSG"},
    ],
    unlabelled: ["bit 0x02 and above (no SPF_ constant and no 1.11p reader; 0x20 is set on many shipped spells)"],
  },
};

/** Every entry's `textId` (the game's own text the editor API looks up for the form), once each. */
export const ENUM_TEXT_IDS: readonly string[] = [...new Set(Object.values(ENUM_TABLES).flatMap((t) => t.entries.flatMap((e) => (e.textId ? [e.textId] : []))))];
