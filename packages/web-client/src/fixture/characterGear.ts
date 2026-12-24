import type { GameState, KnownSpell } from "@lazarus/automation/model/stream/game-state";
import type { PackItemNumbers } from "@lazarus/protocol/messages";

/** `gear=knight|mage|empty` (vellum-character-tab-look): a whole character in full gear, or with an empty pack. Invented names only. */
type Pack = NonNullable<GameState["pack"]>;
type Sheet = NonNullable<GameState["statSheet"]>;
const w = (name: string, slot: string, wornOn?: number) => ({ name, slot, count: 1, ...(wornOn !== undefined ? { wornOn } : {}) });
const c = (name: string, count = 1) => ({ name, slot: null, count });

const knightPack = {
  items: [
    w("burnished greathelm", "Head", 2), w("studded war gauntlets", "Hands", 3), w("ring of the old oath", "Finger", 4), w("heavy iron sabatons", "Feet", 5),
    w("burnished vambraces", "Arms", 6), w("wolfskin mantle", "Back", 7), w("silver watchman's torc", "Neck", 8), w("burnished legplates", "Legs", 9),
    w("wide leather war belt", "Waist", 10), w("burnished breastplate", "Torso", 11), w("oaken wall shield", "Off-Hand", 12), w("garnet signet ring", "Finger", 13),
    w("braided steel bracer", "Wrist", 14), w("hooked iron earring", "Ears", 15), w("rune-cut broadsword", "Weapon Hand"), w("brass storm lantern", "Readied/80"),
  ],
  coins: [{ count: 3, name: "platinum bars" }, { count: 212, name: "gold marks" }, { count: 48, name: "silver shillings" }, { count: 17, name: "copper bits" }],
  keys: [{ name: "black iron key", count: 2 }, { name: "crypt key", count: 1 }],
  wealth: 51697,
  burden: { carried: 2874, max: 5280, tier: "Medium", percent: 54 },
};
const knightCarried = [
  c("healing draught", 6), c("antidote vial", 3), c("strong healing draught", 2), c("coil of silk rope"), c("trail rations", 8), c("waterskin", 2),
  c("flask of lamp oil", 4), c("spiked mace"), c("riveted mail coat"), c("bone-handled dagger"), c("ogre tusk", 5), c("scroll of returning"), c("letter to the abbot"),
];
const mageCarried = [
  c("mana draught", 5), c("healing draught", 3), c("scroll of returning", 2), c("trail rations", 4), c("waterskin"), c("bundle of dried herbs", 7),
  c("carved rowan wand"), c("torn spellbook page", 3), c("moonstone shard", 2),
];
const magePack = {
  items: [
    w("starwoven circlet", "Head", 2), w("soft kid gloves", "Hands", 3), w("blue glass ring", "Finger", 4), w("felted slippers", "Feet", 5),
    w("midnight blue cloak", "Back", 7), w("moonstone pendant", "Neck", 8), w("pale silk breeches", "Legs", 9), w("corded sash", "Waist", 10),
    w("starwoven robes", "Torso", 11), w("plain silver ring", "Finger", 13), w("knotwork bracelet", "Wrist", 14), w("gnarled rowan staff", "Two handed"), w("everburning candle", "Readied/200"),
  ],
  coins: [{ count: 64, name: "gold marks" }, { count: 121, name: "silver shillings" }, { count: 9, name: "copper bits" }],
  keys: [{ name: "tower key", count: 1 }],
  wealth: 7619,
  burden: { carried: 611, max: 2160, tier: "Light", percent: 28 },
};
const sheets: Record<"knight" | "mage", Sheet> = {
  knight: {
    name: "Aldric Thornwood", race: "Half-Ogre", cls: "Warrior", lives: 9, cp: 15, exp: "18402377", level: 34,
    hp: 412, maxHp: 486, ac: 78, dr: 19, magic: "none", manaMarked: false, sp: null, maxSp: null, spellcasting: null,
    perception: 41, stealth: 0, thievery: 0, traps: 0, picklocks: 0, tracking: 0, martialArts: 22, magicRes: 48,
    stats: { str: 125, int: 40, wil: 50, agi: 65, hea: 110, chr: 45 },
    marked: { str: true, int: false, wil: false, agi: false, hea: true, chr: false },
    lines: ["Test effect one is on you.", "Test effect two is on you."],
  } as Sheet,
  mage: {
    name: "Ysolde Marchetti", race: "Gaunt One", cls: "Mage", lives: 7, cp: 0, exp: "9120455", level: 29,
    hp: 118, maxHp: 131, ac: 24, dr: 3, magic: "mana", manaMarked: true, sp: 203, maxSp: 248, spellcasting: 187,
    perception: 66, stealth: 0, thievery: 0, traps: 0, picklocks: 0, tracking: 0, martialArts: 14, magicRes: 92,
    stats: { str: 45, int: 115, wil: 95, agi: 60, hea: 55, chr: 50 },
    marked: { str: false, int: true, wil: false, agi: false, hea: false, chr: false },
    lines: ["Test effect three is on you."],
  } as Sheet,
};
const numbers: PackItemNumbers[] = [
  ...knightCarried.map((i) => ({ name: i.name, weight: 10 })),
].map((n, i) => ({ ...n, weight: [4, 3, 6, 30, 5, 12, 9, 10, 10, 18, 22, 1, 1][i] ?? 5 })).map((n) => (n.name === "spiked mace" ? { ...n, weight: 120, changes: {} } : n.name === "riveted mail coat" ? { ...n, weight: 350, changes: { ac: [78, 66], dr: [19, 14] } as Record<string, [number, number]> } : n));

/** The mage's Spell Book (spellbook-cast-choose-target): each kind of target, and enough rows to scroll. */
const spell = (short: string, name: string, mana: number, over: Partial<KnownSpell>): KnownSpell =>
  ({ short, name, mana, heals: false, attack: null, heal: null, selfCast: true, onUser: false, onMonster: false, ...over }) as KnownSpell;
const mageSpells = [
  spell("fxmd", "fixture mending", 6, { onUser: true }),
  spell("fxgf", "fixture gift", 8, { onUser: true, selfCast: false }),
  spell("fxhx", "fixture hex", 9, { onUser: true, harmful: true }),
  spell("fxlt", "fixture lantern", 4, {}),
  spell("fxbd", "fixture band", 12, { onParty: true }),
  spell("fxbt", "fixture bolt", 5, { attack: "monster", onMonster: true, selfCast: false }),
  spell("fxst", "fixture storm", 900, { attack: "room", selfCast: false }),
  ...Array.from({ length: 14 }, (_, i) => spell(`fx${i + 10}`, `fixture ward ${i + 1}`, 10 + i, { onUser: true })), // cap: fixture size
];

export function characterGear(s: GameState, ask: string | null): GameState {
  if (ask !== "knight" && ask !== "mage" && ask !== "empty") return s;
  const k = ask === "mage" ? "mage" : "knight";
  const sheet = sheets[k];
  const base = k === "mage" ? { ...magePack, items: [...magePack.items, ...mageCarried] } : { ...knightPack, items: [...knightPack.items, ...knightCarried] };
  const pack = (ask === "empty" ? { items: [], coins: [], keys: [], wealth: 0, burden: { carried: 0, max: 5280, tier: "None", percent: 0 } } : base) as unknown as Pack;
  return {
    ...s, pack, statSheet: sheet, packNumbers: numbers,
    characterName: sheet.name, race: sheet.race, className: sheet.cls, level: sheet.level,
    hp: sheet.hp, maxHp: sheet.maxHp, ma: sheet.sp, maxMa: sheet.maxSp, poolLabel: k === "mage" ? "MA" : null,
    xpPercent: k === "mage" ? 71 : 38, xpBanked: 0, xpTotal: Number(sheet.exp),
    ...(k === "mage" ? { spells: mageSpells, spellBook: { kind: "spells" as const, rows: mageSpells.map((x, i) => ({ level: i + 1, cost: x.mana, short: x.short, name: x.name })) } } : {}),
    inCombat: false, combatTarget: "", enemyCondition: null, enemyHealthPercent: null,
    roomName: "Old Watchtower, Upper Landing", exits: ["north", "east", "down"], itemsOnGround: [],
    occupants: { players: ["Brannoc", "Ysolde"], monsters: [] },
  } as GameState;
}
