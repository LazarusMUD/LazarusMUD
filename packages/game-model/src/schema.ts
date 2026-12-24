/*
 * The content schema (ADR-0033 rule 2, SYS-platform-beta/editor-p1-schema): one descriptor per content kind, the single
 * source the store validates writes against, the reference index is built from, and the editor's forms will read (phase 2
 * adds labels and decoded enums/flags through `FieldSpec.enum`). It describes the RAW record: the shape the JSON import
 * format holds (what extract-dat.py writes), not the normalized `GameData` template the loader builds from it.
 *
 * Browser-safe: no `node:*` imports (the editor's forms will run in the browser).
 */

import { SPELL_ICON_IDS, SPELL_ICON_NAMES } from "./spellIcons.js";
import { ADVISORY_RANGES, CRIT_WORDS, ENUM_TABLES, FIELD_RANGES, LIST_LIMITS, STRING_LIMITS, type FieldRange, type ListLimit, type StringLimit } from "./fieldTables.js";
import { STARTING_VALUES } from "./startingValues.js";

export const CONTENT_KINDS = [
  "races",
  "classes",
  "monsters",
  "items",
  "rooms",
  "spells",
  "shops",
  "messages",
  "textblocks",
  "actions",
  "spawnmonsters",
  "helptopics",
  "maps",
  "abilitynames",
  "config",
  "world",
] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export type FieldType =
  | "int"
  | "number"
  | "string"
  | "bool"
  | "intList"
  | "stringList"
  | "object" // nested record: `fields` describes it
  | "objectList" // list of nested records: `fields` describes each
  | "nullableString" // abilitynames entries
  | "json"; // free-form (world.json sections); validated by its own loader

/** A reference from this field to a record of another kind. */
export interface RefSpec {
  kind: ContentKind;
  /** 0 (or a negative number) means "none", not a reference to record 0. */
  zeroIsNone?: boolean;
  /**
   * Builds the target id from the field value when it is not the value itself (room coords -> "map/room"). `record` is the
   * whole top-level record; `owner` is the object that holds the field (an exit inside a room's exit list), for a value
   * whose meaning depends on its siblings (an exit's para1 by the exit's type).
   */
  idOf?: (value: unknown, record: Record<string, unknown>, owner?: Record<string, unknown>) => string | null;
  /**
   * The engine reads the field as this reference only when the record passes (a shop's Trainer Class only on a Trainer shop):
   * otherwise the value names nothing. Keeps the field a plain id, so the editor's Pick still serves it (validate.ts `oneRefId`).
   */
  onlyWhen?: (record: Record<string, unknown>) => boolean;
  /** For a list field: builds every target id from the whole list (when an element's meaning depends on its index). */
  listIdsOf?: (list: unknown[], record: Record<string, unknown>) => string[];
  /** Engine consumer that reads this field as an id of `kind` (file:symbol), the evidence for the edge. */
  consumer: string;
  /**
   * The engine only COMPARES this value with a record's id (it never looks the record up), so a missing target breaks
   * nothing: it just never matches. The checker reports it as a warning.
   */
  compareOnly?: true;
  /**
   * The engine looks the record up but checks for it: a missing target is skipped (no text shown, no spell cast), so it breaks
   * nothing and the checker reports it as a warning, like `compareOnly`.
   */
  nullChecked?: true;
  /** What the engine does when the target is missing (the checker's message explains each vanilla dangle with it). */
  missing?: string;
  /**
   * The id indexes a table fixed in the engine (the DLL's ability table), so it exists whether or not the world has a
   * record for it: the target kind only names the id (abilitynames is an optional BYO file). The edge feeds Used By; a
   * missing record is never a dangle (content/xref.ts `danglingIssues`).
   */
  fixedTable?: true;
  /**
   * An exit setting's reference (para1..para4): the exit types it holds for (`exitRef`). The editor uses it to give the one
   * reference an exit of that type reads a chip and Pick (editor-map-build S2); `idOf` stays the check.
   */
  exitTypes?: readonly number[];
  /**
   * The value is a room number in the record's own map (`idOf` is sameMapRoom): the editor's picker offers that map's rooms
   * and stores the number (editor-plain-fields).
   */
  sameMap?: true;
  /**
   * A list of 32-bit longs held as word pairs (items.negate): an id in word 2k when word 2k+1 is 0. The editor offers one
   * picker per long (editor-plain-fields).
   */
  longPairs?: true;
}

export interface FieldSpec {
  type: FieldType;
  /** Absent from some vanilla records; the loader supplies the default. */
  optional?: boolean;
  /**
   * For `intList` / `int`: each value references a record. For nested types put the ref on the nested field. A list holds
   * alternatives for a field whose kind depends on a sibling (an exit's para1 by the exit's type): at most one per kind, and
   * their `idOf`s never both name a target for one value (`refSpecs`, validate.ts `refOf`).
   */
  ref?: RefSpec | readonly RefSpec[];
  /** Nested fields for `object` / `objectList`. */
  fields?: Record<string, FieldSpec>;
  /** The name of an enum/flag/band table in `ENUM_TABLES` (fieldTables.ts) that labels this field's values. */
  enum?: string;
  /**
   * For an `intList` whose positions mean something (editor-plain-fields): slot i is named by the `ENUM_TABLES[enum]`
   * entry whose value is `values[i]` (an item's cash[5] is runic..copper, the currency table's 4..0).
   */
  slots?: { enum: string; values: readonly number[] };
  /** The stored width of an `int`, or of each `intList` element (fieldTables.ts `FIELD_RANGES`): outside = an error. */
  range?: FieldRange;
  /** A narrower game-meaning span (fieldTables.ts `ADVISORY_RANGES`): outside = a warning, never a refusal. */
  advisory?: FieldRange;
  /** Most entries an `intList` / `objectList` / `stringList` holds (fieldTables.ts `LIST_LIMITS`, cited). */
  maxItems?: ListLimit;
  /** A string's (or each `stringList` entry's) length cap and control-character rule (fieldTables.ts `STRING_LIMITS`). */
  text?: StringLimit;
  /** Each value is a map number (the rooms' `mapNumber`): the editor offers the world's maps (world.disabledMaps). */
  mapNumbers?: true;
  /** A string that must be one of these words: the editor shows a dropdown, no free text (`world.critWord`). */
  choices?: readonly string[];
  /** The dropdown's text for each of `choices` (spells.icon); absent = the word itself. */
  choiceNames?: Readonly<Record<string, string>>;
  /** An optional `choices` field's first dropdown entry, which leaves the field out of the record (spells.icon "None"). */
  noneText?: string;
  /** What a new record (or a list's new entry) holds here (startingValues.ts); absent = the builder is asked for it. Never changed in place. */
  start?: unknown;
  doc?: string;
}

export interface KindSchema {
  kind: ContentKind;
  /** The JSON import/export file in a data folder. */
  file: string;
  /**
   * `list`: the file is an array of records; `singleton`: one object (world.json); `strings`: an array of strings or null
   * (abilitynames.json, id = index); `ini`: key=value lines (config).
   */
  shape: "list" | "singleton" | "strings" | "ini";
  /** The file may be absent (the loader treats it as empty / the defaults). */
  optionalFile?: boolean;
  /** The record id as stored (TEXT). `index` is the position in the file, for kinds without an id field. */
  idOf: (raw: Record<string, unknown>, index: number) => string;
  /**
   * The fields `idOf` builds the id from, in order (a room's is "mapNumber/roomNumber"). Absent = the id is the record's
   * position (helptopics, abilitynames) or the kind has one record (world): such a kind's records are edited in place,
   * never added or deleted one by one, since that would move every later id.
   */
  idFields?: readonly string[];
  fields: Record<string, FieldSpec>;
}

const byId = (r: Record<string, unknown>): string => String(r.id);
const byIndex = (_r: Record<string, unknown>, i: number): string => String(i);

/** Room id in the store: "map/room" (rooms.json room numbers repeat across maps). */
export const roomId = (map: number, room: number): string => `${map}/${room}`;
const coordsToRoomId = (v: unknown): string | null => {
  const c = v as { map?: number; x?: number } | null;
  return c && typeof c.map === "number" && typeof c.x === "number" && c.x > 0 ? roomId(c.map, c.x) : null; // room 0 = none
};

/** world.json room anchors are "map:room" strings ("1:2140"); the store's room id is "map/room". */
const worldRoomToRoomId = (v: unknown): string | null => {
  const m = typeof v === "string" ? /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(v) : null;
  return m ? roomId(Number(m[1]), Number(m[2])) : null;
};

/** A room number in the record's own map (a room's deathRoom / exitRoom / controlRoom); 0 = none. */
const sameMapRoom = (v: unknown, rec: Record<string, unknown>): string | null =>
  typeof v === "number" && v > 0 && typeof rec.mapNumber === "number" ? roomId(rec.mapNumber, v) : null;

// The helpers keep their literal types (`as const`, generics): `RawRecord` below is derived from them.
const I = { type: "int" } as const satisfies FieldSpec;
const S = { type: "string" } as const satisfies FieldSpec;
const opt = <F extends FieldSpec>(f: F): F & { optional: true } => ({ ...f, optional: true });
const ref = <F extends FieldSpec, R extends RefSpec | readonly RefSpec[]>(f: F, r: R): F & { ref: R } => ({ ...f, ref: r });
const to = (kind: ContentKind, consumer: string, zeroIsNone = true): RefSpec => ({ kind, consumer, ...(zeroIsNone ? { zeroIsNone } : {}) });
/** `to` plus what the engine does when the target is missing (vanilla has such dangles; the checker explains them). */
const toOr = (kind: ContentKind, consumer: string, missing: string): RefSpec => ({ ...to(kind, consumer), missing });
/** Item Negate words: the spell id is word 2k when word 2k+1 is 0 (world/roomCast.ts:wornImmune). */
const negateSpellIds = (list: unknown[]): string[] => {
  const out: string[] = [];
  for (let k = 0; 2 * k < list.length; k++) {
    const id = list[2 * k], hi = list[2 * k + 1] ?? 0;
    if (typeof id === "number" && id > 0 && hi === 0) out.push(String(id));
  }
  return out;
};

/** The `{ id, value }` ability entries of races, classes, monsters, items and spells (ids are the DLL's ability table). */
/**
 * The `id` names its ability record (SYS-platform-beta/editor-ability-used-by): 0 is "No ability" (`abilnames[0]`), never an
 * entry. The engine looks the id up in abilitynames only for the sysop DEBUG name (data/abilityNames.ts:sysopAbilityName).
 */
const ABILITIES = {
  type: "objectList",
  fields: { id: ref(I, { ...to("abilitynames", "data/abilityNames.ts:sysopAbilityName"), fixedTable: true }), value: I },
  doc: "Ability id/value pairs (the DLL ability table).",
} as const satisfies FieldSpec;
const STATS = { type: "object", fields: { str: I, int: I, wil: I, hea: I, agi: I, chr: I } } as const satisfies FieldSpec;
const CURRENCY = { type: "object", fields: { runic: I, platinum: I, gold: I, silver: I, copper: I } } as const satisfies FieldSpec;

/**
 * The record an exit's para names, by the exit's type (SYS-platform-beta/editor-exit-key-used-by,
 * SYS-platform-beta/editor-exit-message-spell-used-by). Every reader tests the destination first (move_user
 * ), so an exit with no destination names nothing. The type lists per para and kind are the source map in
 * `EXIT_FIELDS` below.
 */
const exitRef = (kind: ContentKind, types: readonly number[], consumer: string, flags: Omit<RefSpec, "kind" | "consumer" | "idOf">): RefSpec => ({
  kind,
  consumer,
  ...flags,
  exitTypes: types,
  idOf: (v, _rec, exit) => {
    if (typeof v !== "number" || v <= 0 || !exit || !types.includes(exit.type as number)) return null;
    const dest = exit.destination as { x?: unknown } | undefined;
    return typeof dest?.x === "number" && dest.x > 0 ? String(v) : null;
  },
});
/** Item type key: the only item type USE tries on an exit (use_no_target). */
export const ITEM_KEY = 7;

/**
 * The key slot of an exit a key unlocks (SYS-platform-beta/editor-key-exit-nonkey-item): type 2 para1, types 7 / 0xb para4
 * (use_no_target, :254-256), only when the exit leads somewhere (:223) and names an item (> 0).
 */
export function keyExitItem(exit: Record<string, unknown>): { field: "para1" | "para4"; id: number } | null {
  const field = exit.type === 2 ? "para1" : exit.type === 7 || exit.type === 0xb ? "para4" : null;
  if (!field) return null;
  const id = exit[field];
  const dest = exit.destination as { x?: unknown } | undefined;
  if (typeof id !== "number" || id <= 0 || typeof dest?.x !== "number" || dest.x <= 0) return null;
  return { field, id };
}

const EXIT_MSG = (types: readonly number[], consumer: string): RefSpec =>
  exitRef("messages", types, consumer, { nullChecked: true, missing: "no message has that number: the exit shows no text there (a Text or Remote exit's words never match)" });
const EXIT_SPELL = (types: readonly number[], consumer: string): RefSpec =>
  exitRef("spells", types, consumer, { nullChecked: true, missing: "no spell has that number: the exit casts nothing" });
const EXIT_KEY_MISSING = "no item has that number: no key fits the lock, or no one can carry the item, so the exit stays shut";

const NARRATION = "combat/narration.ts:formatMonsterAttackRoom";
const MONSTER_SPELL = "combat/monsterHitSpell.ts:castMonsterSpellByNumber";
const EXIT_FIELDS = {
  direction: I,
  destination: {
    type: "object",
    ref: { kind: "rooms", idOf: coordsToRoomId, consumer: "world/state.ts:getRoom" },
    fields: { map: I, x: I, y: I, z: I },
    doc: "Destination coordinates; the room id is built from map + x.",
  },
  type: I,
  // The source map (recovered source; = move_user unless named; types in hex as numbers them).
  para1: ref(I, [
    exitRef("items", [2, 3], "commands/keyUnlock.ts:useKeyOnExit (type 2), commands/move.ts:checkExitType (type 3)",
      { compareOnly: true, missing: EXIT_KEY_MISSING }),
    // Action :3122, Text, Remote, Timed :3639 +
    EXIT_MSG([5, 0xa, 0xc, 0x10], "commands/move.ts (5, 0x10), commands/textExits.ts (0xa, 0xc), world/exitRelock.ts (0x10)"),
    EXIT_SPELL([0x16, 0x18], "commands/move.ts:roomCast (0x16, 0x18), commands/disarm.ts (0x18)"), // 3659, :3424
    exitRef("classes", [0xd], "commands/move.ts:checkExitType", { compareOnly: true, missing: "no class has that number: no one may pass" }), // :3486
    exitRef("races", [0xe], "commands/move.ts:checkExitType", { compareOnly: true, missing: "no race has that number: no one may pass" }), // :3520
    exitRef("abilitynames", [0x17], "commands/move.ts:checkExitType", { fixedTable: true }), // :3696
  ]),
  para2: ref(I, [
    EXIT_MSG([3], "commands/move.ts:checkExitType"), // not carried, :3053
    EXIT_SPELL([0x16], "commands/move.ts:roomCast"), // after the move, :3965
    exitRef("classes", [0xd], "commands/move.ts:checkExitType", { compareOnly: true, missing: "no class has that number: it bars no one" }), // :3495
    exitRef("races", [0xe], "commands/move.ts:checkExitType", { compareOnly: true, missing: "no race has that number: it bars no one" }), // :3529
  ]),
  // Item :2996, Hidden, Trap :3322, Text :3217, Remote ~406, Cast :3669 + :3968, Spell trap
  para3: ref(I, EXIT_MSG([3, 6, 9, 0xa, 0xc, 0x16, 0x18], "commands/move.ts, commands/textExits.ts, commands/disarm.ts")),
  para4: ref(I, [
    // Door/Gate key (compared); Remote key (looked up, absent = the remote never fires)
    exitRef("items", [7, 0xb, 0xc], "commands/keyUnlock.ts:useKeyOnExit (7, 0xb), commands/textExits.ts (0xc)", {
      compareOnly: true, nullChecked: true,
      missing: "no item has that number: no key fits the lock (door or gate), or the remote action never runs",
    }),
    // Hidden, Trap, Cast, Ability :3712, Spell trap :3394 +
    EXIT_MSG([6, 9, 0x16, 0x17, 0x18], "commands/look.ts (6, 0x16), commands/move.ts, commands/disarm.ts"),
  ]),
} as const satisfies Record<string, FieldSpec>;

/** The schema as written, literal types kept (`RawRecord` reads it); `SCHEMAS` is the same object, widened. */
const SCHEMA_DEFS = {
  races: {
    kind: "races",
    file: "races.json",
    shape: "list",
    idOf: byId,
    idFields: ["id"],
    fields: {
      id: I,
      name: S,
      description: opt(S),
      baseStats: STATS,
      maxStats: STATS,
      statPointPool: I,
      hpPerLevel: I,
      expModifier: I,
      abilities: ABILITIES,
    },
  },
  classes: {
    kind: "classes",
    file: "classes.json",
    shape: "list",
    idOf: byId,
    idFields: ["id"],
    fields: {
      id: I,
      name: S,
      description: opt(S),
      minHpPerLevel: I,
      maxHpPerLevel: I,
      hpPerLevel: I,
      combatMultiplier: I,
      expModifier: I,
      castingType: I,
      spellMultiplier: I,
      weaponType: I,
      armourType: I,
      abilities: ABILITIES,
      titleTextBlock: ref(I, to("textblocks", "player/titles.ts:getClassTitle")),
      creatable: opt({ type: "bool", doc: "Offered by the slice gate (net/creation.ts classCreatable); absent = vanilla's list." }),
    },
  },
  monsters: {
    kind: "monsters",
    file: "monsters.json",
    shape: "list",
    idOf: byId,
    idFields: ["id"],
    fields: {
      id: I,
      /** Record position in WCCKNMSR's step order (scripts/extract-dat.py); the generator's candidate order. Absent = by id. */
      physicalOrder: I,
      name: S,
      description: { type: "stringList" },
      group: I,
      index: I,
      expMulti: I,
      maxHp: I,
      maxEnergy: I,
      hpRegen: I,
      experience: I,
      alignment: I,
      monsterType: I,
      packSizeLimit: I,
      undead: { type: "bool" },
      gameLimit: I,
      follow: I,
      magicResist: I,
      bsDefence: I,
      weaponNumber: ref(I, to("items", "combat/narration.ts:monsterWeaponInfo")),
      /**
       * Template Long @92 (+0x5c), copied to the live instance +0xac at spawn: an item (body armour in the shipped data)
       * whose abilities the monster ability getters read like the weapon's (`_GET_MONSTER_ABILITY_VALUE`, F-139/F-141).
       * Optional: older extractions lack it.
       */
      equippedArmor: ref(opt(I), to("items", "combat/fighter.ts:getMonsterAbilityValue")),
      defense: I,
      ac: I,
      packGroup: I,
      regenTime: I,
      gender: I,
      /**
       * The 5 action slots (template +0x11e types, +0x12d thresholds). A type-1 slot is an attack: accuracy +0x123,
       * min / max damage +0x132 / +0x13c. A type-2 slot (spell) reuses the same words: `accuracy` = the spell id,
       * `minDamage` = the cast chance, `maxDamage` = the cast level (`_MONSTER_CAST`, combat/monsterHitSpell.ts).
       */
      accuracy: { type: "intList" },
      minDamage: { type: "intList" },
      maxDamage: { type: "intList" },
      energyCost: { type: "intList" },
      actionTypes: { type: "intList" },
      actionThresholds: { type: "intList" },
      abilities: ABILITIES,
      /**
       * NOT the action slots' spells: the between-round table: +0x1ab spell ids, +0x1b5 pick
       * thresholds (`spellAccuracy`), +0x1ba cast levels (`spellCastLevels`). castMonsterBetweenRounds.
       */
      spells: ref({ type: "intList" }, to("spells", MONSTER_SPELL)),
      spellAccuracy: { type: "intList" },
      spellCastLevels: { type: "intList" },
      drops: {
        type: "objectList",
        fields: {
          itemId: ref(I, toOr("items", "world/itemLimits.ts:gateCarriedDrops", "the spawn rolls it, then empties the slot")),
          chance: I,
          uses: I,
        },
      },
      currency: CURRENCY,
      hitMessages: ref({ type: "intList" }, to("messages", NARRATION)),
      dodgeMessages: ref({ type: "intList" }, to("messages", NARRATION)),
      missMessages: ref({ type: "intList" }, to("messages", NARRATION)),
      moveMsg: ref(opt(I), to("messages", "world/spawnAnnouncer.ts:spawnArrivalIsBare")),
      deathMsg: ref(opt(I), toOr("messages", "world/monsterDeath.ts:killMonster", "the kill prints no death text")),
      greetTxt: ref(opt(I), to("textblocks", "commands/npc.ts:askMonster")),
      /** `randtext` (+0x18C, extracted as TalkTxt @396): the random-event text block (world/randomEvent.ts). 0 = none. */
      talkTxt: ref(opt(I), to("textblocks", "world/randomEvent.ts:performRandomEvent")),
      descTxt: ref(opt(I), to("textblocks", "world/generate.ts:generate")),
      createSpellNumber: ref(opt(I), to("spells", MONSTER_SPELL)),
      deathSpellNumber: ref(opt(I), to("spells", MONSTER_SPELL)),
      attackHitSpell: ref({ type: "intList" }, to("spells", "combat/monsterHitSpell.ts:castMonsterHitSpell")),
      /** CharmLvL (+0x118) / CharmRes (+0x190): `_CAST_MONSTER_TARGET`'s Enslave (ability 6) level gate and resistance. */
      charmLvl: I,
      charmRes: I,
    },
  },
  items: {
    kind: "items",
    file: "items.json",
    shape: "list",
    idOf: byId,
    idFields: ["id"],
    fields: {
      id: I,
      name: S,
      description: { type: "stringList" },
      type: I,
      weight: I,
      wornOn: I,
      weaponType: I,
      armourType: I,
      minDamage: I,
      maxDamage: I,
      speed: I,
      acValue: I,
      absorption: I,
      accuracy: I,
      cost: I,
      costType: I,
      uses: I,
      reqStr: I,
      gameLimit: I,
      gettable: { type: "bool" },
      notDroppable: { type: "bool" },
      retainAfterUses: { type: "bool" },
      robable: { type: "bool" },
      destroyOnDeath: { type: "bool" },
      abilities: ABILITIES,
      classRestrictions: {
        type: "intList",
        doc: "Class ids allowed (0 = unused slot).",
        ref: { ...to("classes", "commands/equip.ts:userCanUse"), compareOnly: true, missing: "no character matches that entry" },
      },
      raceRestrictions: {
        type: "intList",
        doc: "Race ids allowed (0 = unused slot).",
        ref: { ...to("races", "commands/equip.ts:userCanUse"), compareOnly: true, missing: "no character matches that entry" },
      },
      hitMsg: ref(opt(I), toOr("messages", "combat/narration.ts:playerSwingVerbs", "a hit uses the default attack verbs")),
      missMsg: ref(opt(I), toOr("messages", "combat/narration.ts:playerSwingVerbs", "a miss uses the default verbs")),
      /** Item +0x40c: WCCTEXT block id shown by `look` (`_DISPLAY_LONG_TEXT`); 0 = none. */
      readTB: ref(I, toOr("textblocks", "commands/look.ts:displayItemDesc", "look prints an empty line in its place")),
      /** Item +0x410 (`DistructMsg`): message shown when `_DEDUCT_ITEM_CHARGE` uses the item up; 0 =. */
      destructMsg: ref(I, to("messages", "commands/itemCharge.ts:destroyedItemLines")),
      /** Item +0x36c (`Negate`, 20 words): reads 10 longs, a spell id in word 2k with word 2k+1 = 0 = worn immunity. */
      negate: {
        type: "intList",
        doc: "Worn-immunity words: a spell id in word 2k, word 2k+1 = 0.",
        ref: { kind: "spells", listIdsOf: negateSpellIds, longPairs: true, consumer: "world/roomCast.ts:wornImmune", compareOnly: true, missing: "no cast matches that entry" },
      },
      /** Item +0x3ab `cash[5]` (runic, platinum, gold, silver, copper): the most a container (type 8) pays per currency on OPEN (`_CMD_OPEN`). */
      cash: { type: "intList", doc: "Most a container pays per currency on OPEN (runic..copper).", slots: { enum: "itemCostType", values: [4, 3, 2, 1, 0] } },
      /** Item +0x004 `level` (unsigned): the lore amount (ABL_LORE 162) needed to recall the hidden description. */
      level: I,
      /** Item +0x239 `hiddesc[3][61]`: the lines a lore spell recalls (`cast_item_target`). */
      hiddenDescription: { type: "stringList", doc: "Lines a lore spell recalls." },
      /** A weaponType-9 class (Mage, Mystic) may wield this weapon (`commands/equip.ts` classTypeAllows). Absent = vanilla: items 100 and 0x44 only (006e). */
      type9Usable: opt({ type: "bool", doc: "A weaponType-9 class may wield it (commands/equip.ts type9Usable); absent = vanilla's ids." }),
    },
  },
  rooms: {
    kind: "rooms",
    file: "rooms.json",
    shape: "list",
    idOf: (r) => roomId(r.mapNumber as number, r.roomNumber as number),
    idFields: ["mapNumber", "roomNumber"],
    fields: {
      mapNumber: I,
      roomNumber: I,
      name: S,
      description: S,
      ansiMap: opt(S),
      exits: { type: "objectList", fields: EXIT_FIELDS },
      /**
       * Exit slots with destination 0 (no exit) whose type `secret_visible_exit` can still list: Hidden, Trap
       * Timed. Every other DLL consumer tests the destination first (move_user, the no-exit line
       * look, typed-text exits), so these feed the Obvious-exits line only (map 17 rooms 3052/3055 show
       * "northeast"). Their `destination.x` is 0.
       */
      deadExits: { type: "objectList", optional: true, fields: EXIT_FIELDS },
      roomType: I,
      attributes: I,
      lightLevel: I,
      shopNum: ref(opt(I), to("shops", "commands/shop.ts:getShop")),
      minIndex: I,
      maxIndex: I,
      maxRegen: I,
      monsterType: I,
      numMons: I,
      spawnMonsters: { type: "intList" },
      newSpot: { type: "bool" },
      deathRoom: ref(opt(I), { kind: "rooms", idOf: sameMapRoom, sameMap: true, consumer: "world/playerDeath.ts:selectRespawnRoom" }),
      exitRoom: ref(opt(I), { kind: "rooms", idOf: sameMapRoom, sameMap: true, consumer: "world/hangup.ts:applyHangup" }),
      /**
       * PermNPC: the room's designated unique monster (room record offset 1469 / 0x5bd, `As Long`). The `Specific Monster is
       * Alive` attribute bit (0x08) is the room's runtime `specAlive`: set when the room generates THIS template, cleared when
       * one homed here dies, wherever it stands (F-109, SYS-spawn/specalive-home-room); see `world/roomAttributes.ts`. 0 = none.
       */
      permNpc: ref(opt(I), to("monsters", "world/generate.ts:generate")),
      /**
       * The `_GENERATE_MONSTER` room gates beyond maxRegen (F-172):
       *   - `byNumber` (1124 / 0x464, Long): a fixed monster id. Non-zero makes every lair fill and background spawn of this
       *     room generate THAT template, skipping the group/index pick.
       *   - `controlRoom` (1465 / 0x5b9, Long): the room (same map) that holds this room's AREA cap. A spawn is refused while
       *     the control room's `areaMax <= areaCount`.
       *   - `areaMax` (1461 / 0x5b5): the area cap, read on the CONTROL room only. 0 refuses every spawn of the rooms that
       *     point at it.
       *   - `regenDelay` (1459 / 0x5b3): minutes after the room's last kill before it may regenerate (0 = the server's
       *     regen-minutes option, 5).
       */
      byNumber: ref(opt(I), to("monsters", "world/generate.ts:generate")),
      regenDelay: opt(I),
      areaMax: opt(I),
      controlRoom: ref(opt(I), { kind: "rooms", idOf: sameMapRoom, sameMap: true, consumer: "world/generate.ts:generate", missing: "monster generation clears the room's control room" }),
      /**
       * Room +0x5ab (DAT 1451, Long): the WCCTEXT block id of the room's special-command script, run by
       * `_PERFORM_SPECIAL_COMMAND` from unrecognised input, LOOK, USE and BUY; 0 = none (F-167).
       */
      specialCommand: ref(opt(I), to("textblocks", "quests/host.ts:runRoomSpecialCommand")),
      /**
       * Room +0x5f1 (DAT 1521, Long): the spell `_ROOM_CAST_ON_USER` casts on an occupant, on arrival when
       * `attributes & 0x20` (world/roomCast.ts) and every other MEDIUM tick (SYS-spells/room-spell-cast); 0 = none.
       */
      roomSpell: ref(opt(I), to("spells", "world/roomCast.ts:roomCastPorted")),
      /** Room +0x5EE (DAT 1518, i16) `picktrap`: the spell a failed pick of a door / gate casts on the picker; 0 = none. */
      pickTrap: ref(opt(I), to("spells", "commands/picklock.ts:execute")),
      /**
       * Room +0x5C1 (DAT 1473, 10 longs) `placed[]`, the non-zero entries: the room's placed items. The nightly sweep keeps one
       * of them on the floor visible (SYS-inventory/nightly-sweep).
       */
      placed: ref({ type: "intList", optional: true }, to("items", "world/roomState.ts:putBackRoomPlaced")),
      /**
       * Room +0x46A (DAT 1130, u16) `ganghouse`: 0 = an ordinary room, 1-10 = that gang house. The nightly sweep works only
       * on rooms with 0; an RF_GANGHOUSE room above 10 is skipped whole. Absent = 0 (data
       * from before 2026-10-26).
       */
      gangHouse: opt(I),
      roomItems: {
        type: "objectList",
        optional: true,
        fields: {
          itemId: ref(I, to("items", "world/roomContents.ts:seedFloor")),
          uses: I,
          /** The record slot (visible 0-16, hidden 0-14). */
          slot: I,
          /** `itemcounts` / `hidcounts`: extra copies on the slot. */
          extra: I,
        },
      },
      /** The 15 hidden item slots (+0x4d2 / +0x50e / +0x58d) as shipped. */
      hiddenItems: {
        type: "objectList",
        optional: true,
        fields: {
          itemId: ref(I, to("items", "world/roomState.ts:restoreRoomHiddenFixtures")),
          uses: I,
          slot: I,
          extra: I,
        },
      },
      townSquare: opt({ type: "bool", doc: "The client's Town Square destination (web-client nav/destinations.ts); absent = by name." }),
      guildHall: opt({ type: "bool", doc: "A guild hall destination (web-client nav/destinations.ts); absent = by name." }),
    },
  },
  spells: {
    kind: "spells",
    file: "spells.json",
    shape: "list",
    idOf: byId,
    idFields: ["id"],
    fields: {
      id: I,
      name: S,
      description: S,
      /** The record's two raw description fields (`description` joins them); LOOK <spell> prints each on a line (display_spell_desc). */
      descLines: { type: "stringList" },
      shortName: opt(S),
      level: I,
      manaCost: I,
      energy: I,
      spellType: I,
      target: I,
      typeOfAttack: I,
      typeOfResists: I,
      resistAbility: I,
      difficulty: I,
      msgStyle: I,
      /** WORD at spell+0x9f (LevelCap byte + the adjacent N03 byte): what the DLL compares the caster level against; <1 (as int16) = uncapped. F-133. */
      levelCap: I,
      mageryA: I,
      mageryB: I,
      min: I,
      max: I,
      duration: I,
      minIncrease: I,
      lvlsMinIncr: I,
      maxIncrease: I,
      lvlsMaxIncr: I,
      durIncrease: I,
      lvlsDurIncr: I,
      /** spell+0xc6 (VB6 `UNDEFINED01`): per-level random duration extension in `_ADD_CAST_SPELL_TO_USER`: GENRDN(dur, c6*effLevel+1) when dur < c6*effLevel. F-133. */
      durationExtension: opt(I),
      abilities: ABILITIES,
      /**
       * Bit i = the record's ability slot i holds an id (`abilities` is compacted). `user_has_ability` tests slot i, i = the
       * spell's slot on the character (sic; F-266).
       */
      abilitySlotMask: I,
      castMsgA: opt(I),
      castMsgB: ref(opt(I), toOr("messages", "world/roomCast.ts:castText", "the cast prints the DLL's default line")),
      /**
       * Ours (SYS-platform-beta/editor-spell-icon-pick): the web client's Action Bar icon for this spell, one of spellIcons.ts;
       * absent = the client's own choice. The game never reads it; the DLL has no such field.
       */
      icon: opt({ type: "string", choices: SPELL_ICON_IDS, choiceNames: SPELL_ICON_NAMES, noneText: "None" }),
    },
  },
  shops: {
    kind: "shops",
    file: "shops.json",
    shape: "list",
    optionalFile: true,
    idOf: byId,
    idFields: ["id"],
    fields: {
      id: I,
      name: S,
      description: { type: "stringList" },
      shopType: I,
      minLevel: I,
      maxLevel: I,
      markup: I,
      /**
       * `trainclass` (+0x0D5): read only by a Trainer shop (type 8; train_level), as
       * a class id compared with the trainee's; 0 = every class. Other shop types never read it (vanilla shops 2-12 hold 0x7100).
       */
      classLimit: ref(I, { ...to("classes", "commands/train.ts:trainLevel"), compareOnly: true, onlyWhen: (r) => r.shopType === 8,
        missing: "no class has that number: no one may train there" }),
      items: {
        type: "objectList",
        fields: {
          itemId: ref(I, to("items", "commands/shop.ts:execute")),
          /** ShopNow: live current stock (mutated by buy/restock; #8). */
          quantity: I,
          /** ShopMax: restock ceiling. */
          maxQuantity: I,
          /** ShopRgnTime: restock interval in MINUTES (0 = one-time boot top-up only). */
          restockRate: I,
          /** ShopRgnNumber: units added per restock. */
          restockAmount: I,
          /** ShopRgnPercentage: restock chance: `genrnd(1,100) < chance`. */
          restockChance: I,
        },
      },
    },
  },
  messages: {
    kind: "messages",
    file: "messages.json",
    shape: "list",
    optionalFile: true,
    idOf: byId,
    idFields: ["id"],
    fields: {
      id: { type: "int" },
      line1: { type: "string" },
      line2: { type: "string" },
      line3: { type: "string" },
    },
  },
  textblocks: {
    kind: "textblocks",
    file: "textblocks.json",
    shape: "list",
    optionalFile: true,
    idOf: byId,
    idFields: ["id"],
    fields: {
      id: I,
      linkTo: ref(I, toOr("textblocks", "combat/narration.ts:resolveTextBlock", "the chain ends there: nothing is shown or run")),
      text: S,
      parts: I,
      /**
       * Per-record text in part order, present only when `parts > 1`. The script runners scan one Btrieve record at a time
       * (`_GET_TEXT_BLOCK(id, part)`), so a script line never spans a part boundary (F-167). `text` is their concatenation.
       */
      partTexts: opt({ type: "stringList" }),
    },
  },
  actions: {
    kind: "actions",
    file: "actions.json",
    shape: "list",
    optionalFile: true,
    idOf: (r) => String(r.name),
    idFields: ["name"],
    fields: {
      name: S,
      singleToUser: S,
      singleToRoom: S,
      userToUser: S,
      userToOtherUser: S,
      userToRoom: S,
      monsterToUser: S,
      monsterToRoom: S,
      inventoryToUser: S,
      inventoryToRoom: S,
      floorItemToUser: S,
      floorItemToRoom: S,
      /** Record +0x38e: the forms the action has (1 single, 2 player, 4 monster, 8 carried item, 0x10 room item). */
      flags: I,
    },
  },
  spawnmonsters: {
    kind: "spawnmonsters",
    file: "spawnmonsters.json",
    shape: "list",
    optionalFile: true,
    idOf: byId,
    idFields: ["id"],
    fields: {
      id: I,
      monsterTemplateId: I,
      spawnQuantity: I,
      zoneId: I,
      roomId: I,
      variantName: S,
      equippedArmor: I,
      weaponNumber: I,
      drops: { type: "objectList", fields: { itemId: I, uses: I } },
      currency: CURRENCY,
      maxHp: I,
      maxEnergy: I,
      alignment: I,
      follow: I,
      defense: I,
      ac: I,
      experience: I,
      hpRegen: I,
      group: I,
      monsterType: I,
      /** The instance's HOME room (WCCACMSR 283 / 0x11b): the room that generated it (F-172). */
      homeRoom: opt(I),
    },
  },
  helptopics: {
    kind: "helptopics",
    file: "helptopics.json",
    shape: "list",
    optionalFile: true,
    idOf: byIndex,
    fields: { keywords: S, body: S },
  },
  maps: {
    kind: "maps",
    file: "maps.json",
    shape: "list",
    optionalFile: true,
    idOf: (r) => String(r.name),
    idFields: ["name"],
    fields: { name: S, content: S },
  },
  abilitynames: {
    kind: "abilitynames",
    file: "abilitynames.json",
    shape: "strings",
    optionalFile: true,
    idOf: byIndex,
    fields: { value: { type: "nullableString" } },
  },
  config: {
    kind: "config",
    file: "WCCMMUD.ini",
    shape: "ini",
    optionalFile: true,
    idOf: (r) => String(r.key),
    idFields: ["key"],
    fields: { key: S, value: S },
  },
  world: {
    kind: "world",
    file: "world.json",
    shape: "singleton",
    optionalFile: true,
    idOf: () => "world",
    fields: {
      startRoom: opt(ref(S, { kind: "rooms", idOf: worldRoomToRoomId, consumer: "data/worldData.ts:checkWorldAnchors" })),
      recallRoom: opt(ref(S, { kind: "rooms", idOf: worldRoomToRoomId, consumer: "data/worldData.ts:checkWorldAnchors" })),
      evilRecallRoom: opt(ref(S, { kind: "rooms", idOf: worldRoomToRoomId, consumer: "data/worldData.ts:checkWorldAnchors" })),
      deathDropRoom: opt(ref(S, { kind: "rooms", idOf: worldRoomToRoomId, consumer: "data/worldData.ts:checkWorldAnchors" })),
      tournamentStartRoom: opt(ref(S, { kind: "rooms", idOf: worldRoomToRoomId, consumer: "data/worldData.ts:checkWorldAnchors" })),
      disabledMaps: opt({ type: "intList", mapNumbers: true }),
      maxMap: opt(I),
      // The creation form's appearance words (SYS-platform-beta/appearance-words-editable): absent or empty = the game text's list.
      hairLengths: opt({ type: "stringList" }),
      hairColors: opt({ type: "stringList" }),
      eyeColors: opt({ type: "stringList" }),
      // The word before a critical hit's verb (SYS-platform-beta/example-crit-word-pick, owner s729): absent = the game text's line.
      critWord: opt({ type: "string", choices: CRIT_WORDS }),
    },
  },
} as const satisfies Record<ContentKind, KindSchema>;

export const SCHEMAS: Record<ContentKind, KindSchema> = SCHEMA_DEFS;

/** The value type a field spec holds in a raw record. */
type RawValue<F> = F extends { type: "int" | "number" }
  ? number
  : F extends { type: "string" }
    ? string
    : F extends { type: "bool" }
      ? boolean
      : F extends { type: "intList" }
        ? number[]
        : F extends { type: "stringList" }
          ? string[]
          : F extends { type: "nullableString" }
            ? string | null
            : F extends { type: "object"; fields: infer N }
              ? RawFields<N>
              : F extends { type: "objectList"; fields: infer N }
                ? RawFields<N>[]
                : unknown; // "json": its own loader validates it

type OptionalKeys<Fs> = { [K in keyof Fs]: Fs[K] extends { optional: true } ? K : never }[keyof Fs];

/** A record of `fields`: `opt` fields become optional properties (key remapping keeps each field's JSDoc on hover). */
export type RawFields<Fs> = {
  -readonly [K in keyof Fs as K extends OptionalKeys<Fs> ? never : K]: RawValue<Fs[K]>;
} & {
  -readonly [K in keyof Fs as K extends OptionalKeys<Fs> ? K : never]?: RawValue<Fs[K]>;
} extends infer R
  ? { [K in keyof R]: R[K] }
  : never;

/**
 * A kind's RAW record type (the JSON import shape), derived from its schema: the one source ADR-0033 rule 2 asks for.
 * The engine's `GameData` templates (engine/src/types/templates.ts) are built on it. A `strings` kind (abilitynames) is
 * `{ value }` per entry; config is `{ key, value }` per ini line.
 */
export type RawRecord<K extends ContentKind> = RawFields<(typeof SCHEMA_DEFS)[K]["fields"]>;

/**
 * Puts the cited ranges, list limits, string limits and enum table names (fieldTables.ts, keyed by "kind.field[].sub") onto copies of the
 * field specs. Copies: the helper specs (`I`, `EXIT_FIELDS`, ...) are shared between fields and kinds.
 */
function attachTables(fields: Record<string, FieldSpec>, prefix: string, enumOf: Map<string, string>): Record<string, FieldSpec> {
  const out: Record<string, FieldSpec> = {};
  for (const [name, spec] of Object.entries(fields)) {
    const path = `${prefix}${name}`;
    const valuePath = spec.type === "intList" || spec.type === "stringList" ? `${path}[]` : path;
    const next: FieldSpec = { ...spec };
    const range = FIELD_RANGES[valuePath];
    const span = ADVISORY_RANGES[valuePath];
    if (spec.type === "int" || spec.type === "intList") {
      if (range) next.range = range;
      if (span) next.advisory = span;
    }
    const limit = LIST_LIMITS[path];
    if (limit && (spec.type === "intList" || spec.type === "objectList" || spec.type === "stringList")) next.maxItems = limit;
    const text = STRING_LIMITS[valuePath];
    if (text && (spec.type === "string" || spec.type === "nullableString" || spec.type === "stringList")) next.text = text;
    const table = enumOf.get(valuePath);
    if (table) next.enum = table;
    if (path in STARTING_VALUES) next.start = STARTING_VALUES[path];
    if (spec.fields) next.fields = attachTables(spec.fields, spec.type === "objectList" ? `${path}[].` : `${path}.`, enumOf);
    out[name] = next;
  }
  return out;
}

{
  const enumOf = new Map<string, string>();
  for (const [name, t] of Object.entries(ENUM_TABLES)) for (const f of t.fields) enumOf.set(f, name);
  for (const kind of CONTENT_KINDS) SCHEMAS[kind].fields = attachTables(SCHEMAS[kind].fields, `${kind}.`, enumOf);
}

/**
 * A kind some `RefSpec.fixedTable` field points at (abilitynames): its ids exist in the engine whether or not the world has a
 * record for them, so the editor shows a missing one as an unnamed id with its Used By (editor-ability-used-by).
 */
export function isFixedTableKind(kind: string): boolean {
  const hit = (fields: Record<string, FieldSpec>): boolean =>
    Object.values(fields).some((f) => refSpecs(f).some((r) => r.fixedTable === true && r.kind === kind) || (f.fields !== undefined && hit(f.fields)));
  return CONTENT_KINDS.some((k) => hit(SCHEMAS[k].fields));
}

/** A field's ref alternatives (none, one, or one per kind it may read). */
export function refSpecs(spec: FieldSpec | undefined): readonly RefSpec[] {
  const r = spec?.ref;
  return r === undefined ? [] : Array.isArray(r) ? r : [r as RefSpec];
}

/**
 * The ref spec behind a stored field path ("drops[].itemId", "destination") for a target kind, or undefined (script refs,
 * unknown). Without `refKind`, a field's only (or first) spec.
 */
export function refSpecAt(kind: ContentKind, field: string, refKind?: ContentKind): RefSpec | undefined {
  let fields: Record<string, FieldSpec> | undefined = SCHEMAS[kind]?.fields;
  let spec: FieldSpec | undefined;
  for (const part of field.split(".")) {
    if (!fields) return undefined;
    spec = fields[part.replace(/\[\]$/, "")];
    fields = spec?.fields;
  }
  const all = refSpecs(spec);
  return refKind === undefined ? all[0] : all.find((r) => r.kind === refKind);
}
