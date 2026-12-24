import { createInitialState, type GameState, type KnownSpell } from "@lazarus/automation/model/stream/game-state";

/**
 * Synthetic game states for the fixture page (client-ui-spec §8.1). Invented names only: game
 * content is never committed (BYO data). `worst` is the most space-hungry case the registry
 * sizes are measured against: a caster with stealth, in combat, with every list populated.
 */
export const FIXTURE_STATES: Record<string, () => GameState> = {
  empty: () => createInitialState(),
  worst: () => ({
    ...createInitialState(),
    sessionStartTime: Date.now() - 5_400_000, // 1h 30m played
    hp: 61,
    maxHp: 88,
    ma: 17,
    maxMa: 40,
    poolLabel: "MA",
    caps: ["stealth", "spells"],
    characterName: "Wilhelmina Thistledown",
    race: "Half-Ogre",
    className: "Missionary",
    level: 27,
    xpTotal: 1000,
    xpPercent: 64,
    xpNeeded: 500,
    xpLevelTotal: 1500,
    // The `? exp` table the time-to-level card reads (vellum-gap-exp-time-to-level).
    expTable: { 28: 1500, 29: 2400, 30: 3600, 31: 5200, 32: 7300, 33: 9900 },
    roomName: "Fixture Hall, Long Eastern Gallery Beneath The Old Tower",
    exits: ["north", "south", "east", "west", "sealed hatch northeast", "northwest", "southeast", "southwest", "hidden stair up", "down"],
    monstersInRoom: [],
    occupants: { players: ["Brannoc", "Ysolde"], monsters: ["training golem", "training golem", "lantern wisp"] },
    itemsOnGround: ["12 silver coins", "7 copper coins", "bent tin spoon", "coil of rope"],
    currentRoomId: null,
    inCombat: true,
    combatTarget: "training golem",
    enemyCondition: "badly wounded",
    enemyHealthPercent: 34,
    inventory: [
      { name: "practice sword", slot: "Weapon Hand", quantity: 1 },
      { name: "padded vest", slot: "Torso", quantity: 1 },
      { name: "lantern", slot: null, quantity: 1 },
      { name: "waterskin", slot: null, quantity: 2 },
      { name: "rations", slot: null, quantity: 5 },
    ],
    wealth: "3 gold, 41 silver",
    encumbrance: { current: 412, max: 1320, label: "Light", percent: 31 },
    playersOnline: [
      { name: "Brannoc", title: "Journeyman" },
      { name: "Ysolde", title: "Adept" },
      { name: "Wilhelmina", title: "Missionary" },
    ],
    sessionXp: 12345,
    sessionKills: 17,
    sessionGoldGain: 3.4,
    // A slow recent rate, so the bar shows its longest time to level.
    sessionEvents: [{ time: Date.now() - 600_000, xp: 70, kill: true }],
  }),
  /** The worst case in a full party: the Party panel's longest rows (client-group-panel). */
  grouped: () => ({
    ...FIXTURE_STATES.worst(),
    party: {
      following: "Brannoc",
      members: [
        { name: "Brannoc Ironhand", className: "Warrior", invited: false, hpPct: 34, mana: null, poisoned: true, state: null, rank: 1 },
        { name: "Ysolde Marchetti", className: "Priest", invited: false, hpPct: 100, mana: { kind: "M", pct: 100 }, poisoned: false, state: "M", rank: 2 },
        { name: "Wilhelmina Featherstonehaugh", className: "Missionary", invited: false, hpPct: 7, mana: { kind: "K", pct: 12 }, poisoned: true, state: "R", rank: 0 },
        { name: "Corvin Ashdown", className: "Ninja", invited: true, hpPct: null, mana: null, poisoned: false, state: null, rank: 0 },
      ],
    },
  }),
  /** v15-party-verbs: a leader with members and a waiting invitee (Your Rank, Disband Party, Cancel Invite). */
  partyLeader: () => ({ ...FIXTURE_STATES.grouped(), party: { ...FIXTURE_STATES.grouped().party!, following: null, rank: 1 } }),
  /** v15-party-verbs: following Brannoc (a follower's PARTY lists the leader only; the way out is Leave Party). */
  partyFollower: () => ({ ...FIXTURE_STATES.grouped(), party: { following: "Brannoc", members: [], rank: 2 } }),
  /** party-tab-no-menu: `partyLeader` in a crowded room, so Invite to Party folds. The party itself stands here too. */
  partyCrowd: () => ({
    ...FIXTURE_STATES.partyLeader(), characterName: "Maren Holt", inCombat: false, combatTarget: "", enemyCondition: null, enemyHealthPercent: null,
    occupants: { players: ["Brannoc", "Ysolde", "Wilhelmina", "Corvin", "Odalys", "Tamsin", "Hollis", "Pip", "Wren", "Dunstan", "Mirelle", "Kell", "Garrick", "Sunniva", "Aldous"], monsters: [] },
  }),
  /** v15-party-verbs: a leader whose only invitee hasn't joined (Lazarus shows the view, for Cancel Invite). */
  partyInvitedOnly: () => ({ ...FIXTURE_STATES.grouped(), party: { following: null, members: FIXTURE_STATES.grouped().party!.members.filter((m) => m.invited) } }),
  /** v15-party-verbs: not in a party, Brannoc's invite waiting (Lazarus shows his invite waiting, with Join). */
  partyInviteWaiting: () => ({
    ...FIXTURE_STATES.grouped(), party: null, invitesReceived: { brannoc: 1 },
    playersOnline: [...FIXTURE_STATES.grouped().playersOnline, { name: "Brannoc Vale", title: "" }],
  }),
  /** The worst case out of a fight: the phone strip shows experience, not the target. */
  idle: () => ({ ...FIXTURE_STATES.worst(), inCombat: false, combatTarget: "", enemyCondition: null, enemyHealthPercent: null }),
  /** A full Exp bar: "2 levels to train" (copy-glossary-banked-time, owner pick L1 s707). */
  levelsToTrain: () => ({ ...FIXTURE_STATES.idle(), xpPercent: 209, xpBanked: 2 }),
  /** `levelsToTrain` with no monster here, so the phone strip shows Exp, not Attack (original-exp-time-to-level-card). */
  levelsToTrainQuiet: () => ({ ...FIXTURE_STATES.levelsToTrain(), occupants: { players: ["Brannoc", "Ysolde"], monsters: [] } }),
  /** `idle` after an `i` with heal and cure items carried: the Healing card's Heal Items / Cure Items lists (automation-item-use). */
  items: () => {
    const w = FIXTURE_STATES.idle();
    return {
      ...w,
      inventory: [
        ...w.inventory,
        { name: "weak healing potion", slot: null, quantity: 3 },
        { name: "healing potion", slot: null, quantity: 1 },
        { name: "amulet of cleansing", slot: "Neck", quantity: 1 },
      ],
      inventorySeen: 1,
    };
  },
  /**
   * `items` leading a party, as a caster knowing a member heal, a poison cure, and a spell that frees and one that cures sight
   * (invented names): the Healing card's Cure Held and Blind, Cure Party Members and Heal Party Members (U47 picks 2 D + 3 F)
   * (automation-cures-beyond-poison-review).
   */
  cures: () => {
    const w = FIXTURE_STATES.items();
    const g = FIXTURE_STATES.grouped();
    const sp = (short: string, name: string, extra: Partial<KnownSpell>): KnownSpell => ({
      short, name, mana: 8, heals: false, attack: null, heal: null, selfCast: true, onUser: true, ...extra,
    });
    return {
      ...w,
      party: { ...g.party!, following: null },
      spells: [
        sp("mend", "Mending Touch", { heals: true, heal: { min: 8, max: 20 }, healAmount: { min: 8, max: 20 } }),
        sp("purg", "Purge Venom", { cures: true }),
        sp("lbon", "Loosen Bonds", { frees: true }),
        sp("clsi", "Clear Sight", { clearsSight: true }),
      ],
      inventory: [...w.inventory, { name: "ring of loosening", slot: "Finger", quantity: 1 }, { name: "clear-eye drops", slot: null, quantity: 2 }],
    };
  },
  // s319 layout-sizing measurements (client-layout-sizing-measure): avatars drawn, so the avatar rows are sized as played.
  /** `worst` plus the player's own avatar and one per other player (a caster: pool bar shown). */
  looked: () => {
    const w = FIXTURE_STATES.worst();
    const look = { race: "Lanternfolk", className: "Wayfarer", hairLength: "cropped", hairColor: "ash", eyeColor: "grey", gender: "male" as const };
    return { ...w, look, occupants: { ...w.occupants!, looks: w.occupants!.players.map(() => look) } };
  },
  /** A non-caster alone: no pool bar, one monster, one ground item, avatars drawn. */
  solo: () => {
    const w = FIXTURE_STATES.looked();
    return {
      ...w, caps: [], ma: null, maxMa: null, poolLabel: null, inCombat: false, combatTarget: "", enemyCondition: null, enemyHealthPercent: null,
      exits: ["north", "south", "east"], itemsOnGround: ["bent tin spoon"],
      occupants: { players: [], monsters: ["lantern wisp"], looks: [] },
    } as GameState;
  },
  /** The `grouped` party at the cap of 5 (leader plus four others), avatars drawn. */
  party5: () => {
    const g = FIXTURE_STATES.grouped();
    const l = FIXTURE_STATES.looked();
    return {
      ...g, look: l.look, occupants: l.occupants,
      party: { ...g.party!, members: [...g.party!.members, { name: "Odalys Brightwater", className: "Mystic", invited: false, hpPct: 80, mana: { kind: "K", pct: 50 }, poisoned: false, state: null, rank: 0 }] },
    } as GameState;
  },
  /** A full party of 6 (the cap of the Party panel's rows), buffs unreported; the party-panel-layout-space renders and measures. */
  party6: () => {
    const g = FIXTURE_STATES.party5();
    const more = { name: "Tamsin Reedwater", className: "Rogue", invited: false, hpPct: 61, mana: null, poisoned: false, state: null, rank: 1 };
    const last = { name: "Hollis Vane", className: "Thief", invited: false, hpPct: 90, mana: null, poisoned: false, state: null, rank: 0 };
    // Invented `st` lines the lengths of common ones (the panel's sizing case; no game text in the bundle).
    const tags = ["You feel guarded!", "You feel happy!", "You feel stout!", "You feel warded from frost!"];
    const at = 0;
    return {
      ...g,
      party: { ...g.party!, members: [...g.party!.members.filter((m) => !m.invited), more, last] },
      partyBuffs: { brannoc: { up: tags.slice(0, 2), at }, ysolde: { up: tags, at }, odalys: { up: tags.slice(1, 3), at } },
    } as GameState;
  },
  /**
   * buff-strip-server-names: spells on you as the server names them, invented words (no game text): two spells sharing one line, one
   * you know, one you don't, an item effect with no short name. Brannoc's report carries his server's names.
   */
  spellson: () => {
    const g = FIXTURE_STATES.grouped();
    const upSpells = [
      { line: "You feel stout!", short: "hymn", name: "Hymn of Mettle" },
      { line: "You feel stout!", short: "brac", name: "Bracing Word" },
      { line: "You are warded.", short: "ward", name: "Warding Light" },
      { line: "You feel clear-headed.", short: null, name: "copper circlet" },
    ];
    return {
      ...g,
      spells: [{ short: "hymn", name: "Hymn of Mettle", mana: 10, heals: false, attack: null, heal: null, onParty: true, upLine: "You feel stout!" }],
      upLines: upSpells.map((s) => s.line),
      upSpells,
    } as GameState;
  },
  /** A busy room: 6 other players, 15 monsters, 32 ground items, avatars drawn. */
  crowd: () => {
    const l = FIXTURE_STATES.looked();
    const players = ["Brannoc", "Ysolde", "Corvin", "Odalys", "Tamsin", "Hollis"];
    return {
      ...l,
      occupants: { players, monsters: Array.from({ length: 15 }, (_, i) => (i % 2 ? "training golem" : "lantern wisp")), looks: players.map(() => l.look!) },
      itemsOnGround: Array.from({ length: 32 }, (_, i) => `bent tin spoon number ${i + 1}`),
    } as GameState;
  },
  // s320 layout-sizing measurements (client-layout-sizing-measure-rest): many spells, many players, a full pack, long names.
  /** `looked` knowing `n` self-cast spells (the Actions panel's Spells group). */
  spells30: () => ({ ...FIXTURE_STATES.looked(), spells: fixtureSpells(30) }),
  spells100: () => ({ ...FIXTURE_STATES.looked(), spells: fixtureSpells(100) }),
  /** `looked` with 20 / 256 players online (256 = the MAXUSERS default). */
  online20: () => ({ ...FIXTURE_STATES.looked(), playersOnline: fixtureOnline(20) }),
  online256: () => ({ ...FIXTURE_STATES.looked(), playersOnline: fixtureOnline(256) }),
  /** `looked` carrying 100 items (MAX_INVENTORY_SLOTS). */
  pack100: () => ({
    ...FIXTURE_STATES.looked(),
    inventory: Array.from({ length: 100 }, (_, i) => ({ name: `bent tin spoon number ${i + 1}`, slot: null, quantity: 1 })),
  }),
  /** Long names everywhere: a 30-character monster as target, long item, player and title text. */
  longnames: () => {
    const l = FIXTURE_STATES.looked();
    const players = ["Wilhelmina Featherstonehaugh", "Bartholomew Quillfeather-Ashdown"];
    return {
      ...l,
      combatTarget: "Gargantuan Lantern Wisp Of Dusk",
      itemsOnGround: ["a very long gilded ceremonial bent tin spoon of the northern gallery", "12 silver coins"],
      inventory: [
        { name: "a very long gilded ceremonial bent tin spoon of the northern gallery", slot: null, quantity: 1 },
        { name: "practice sword", slot: "Weapon Hand", quantity: 1 },
      ],
      occupants: { players, monsters: ["Gargantuan Lantern Wisp Of Dusk"], looks: players.map(() => l.look!) },
      playersOnline: players.map((name) => ({ name, title: "Grand Archmagister Of The Seventh Circle" })),
    } as GameState;
  },
};

function fixtureSpells(n: number): KnownSpell[] {
  return Array.from({ length: n }, (_, i) => ({
    short: `sp${i + 1}`, name: `Fixture Spell ${i + 1}`, mana: 3, heals: false, attack: null, heal: null, selfCast: true,
  }));
}

function fixtureOnline(n: number): { name: string; title: string }[] {
  return Array.from({ length: n }, (_, i) => ({ name: `Player${i + 1}`, title: "Journeyman" }));
}
