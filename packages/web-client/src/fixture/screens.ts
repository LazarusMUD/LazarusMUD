import type { CreationStartData } from "../components/CharacterCreationWizard.js";
import type { StatEditorData } from "../components/StatEditor.js";
import type { AvatarLook } from "@lazarus/automation/model/avatar/look";
import type { FormFieldValues } from "../stream/form-detector.js";
import type { Landmark, LayoutRoom } from "@lazarus/automation/model/stream/rooms-layout";
import type { NavCatalog } from "@lazarus/automation/nav/catalog";
import type { RouteStep } from "@lazarus/automation/nav/route";

/**
 * Synthetic data for the fixture's `?screen=` views (client-ui-spec §5.5.6): the creation wizard,
 * the stat editor and the legacy character form, rendered with no engine. Invented names and
 * numbers only: game content is never committed (BYO data).
 */
const stats = (base: number) => ({ str: base, int: base + 10, wil: base - 5, agi: base + 15, hea: base, chr: base - 10 });
const lorem = "An invented people for the layout fixture, described at the length a real entry runs to so the cards clamp and wrap as they would.";
/** The detail panel's lore (a help page's paragraph in a real data set): long enough to wrap, one entry with two paragraphs. */
const lore = (name: string, two: boolean) =>
  `The ${name} are an invented folk for the layout fixture. Their story runs to about the length a real page does, so the detail panel wraps it the way it would wrap a real one, line after line, with no clamp and no More button anywhere in sight.`
  + (two ? "\n\nA second paragraph, so the panel shows how a break between paragraphs reads." : "");
/** Abilities as a help page prints them: signed, bracketed, an asterisk with its footnote, "None.", and one entry with none sent (an older server). */
const RACE_ABILITIES: (string[] | undefined)[] = [
  ["Lamp Sight", "Ember Ward+10", "Quiet Step*"],
  ["None."],
  ["Heat Skin", "FireRes(+10%)", "ColdRes(-10%)", "Night Eyes", "Tracking(+10)"],
  ["Swim+20"],
  undefined,
  ["Racial Stealth", "Glide"],
];
const CLASS_ABILITIES: (string[] | undefined)[] = [
  ["Stealth", "Tracking."],
  ["None."],
  ["Stealth", "Dodge", "Bell Ringing", "Traps", "Lockpicking", "Tracking."],
  undefined,
  ["Tinkering", "Traps."],
  ["None."],
];

/**
 * `kinds=1`: an invented world's own words for some stats and magic, armour and weapon kinds (SYS-platform-beta/world-kind-names-client),
 * so the wizard, the stat editor and the stat sheet can be seen with a world's words. Never game text.
 */
export const FIXTURE_KIND_NAMES = {
  magic: [{ value: 1, name: "Ember" }, { value: 3, name: "Grove" }],
  armour: [{ value: 1, name: "Cloth Wraps" }, { value: 8, name: "Brigandine" }],
  weapons: [{ value: 1, name: "Great Mauls" }],
  stats: [{ value: 1, name: "Might", short: "Mgt" }, { value: 4, name: "Wits", short: "Wit" }, { value: 6, name: "Presence", short: "Pre" }],
};

export const FIXTURE_CREATION: CreationStartData = {
  type: "creationStart",
  accountName: "Fixture",
  races: ["Lanternfolk", "Moss Wardens", "Cinderkin", "Tidewalkers", "Hollow Ones", "Skylark Clan"].map((name, i) => ({
    id: i + 1,
    name,
    description: lorem,
    baseStats: stats(30 + i * 5),
    maxStats: stats(80 + i * 5),
    statPointPool: 100,
    hpPerLevel: 3 + i,
    expModifier: 100 + i * 10,
    ...(RACE_ABILITIES[i] ? { abilities: RACE_ABILITIES[i], lore: lore(name, i === 0) } : {}),
    ...(i === 0 ? { abilitiesNote: "*see the text" } : {}),
  })),
  classes: ["Wayfarer", "Lamplighter", "Bellringer", "Warden of the Long Road", "Tinker", "Scrivener"].map((name, i) => ({
    id: i + 1,
    name,
    description: lorem,
    hpPerLevel: 4 + i,
    combatMultiplier: 1 + (i % 3),
    expModifier: 100 + i * 15,
    castingType: i % 2,
    spellMultiplier: i,
    weaponType: i % 4,
    armourType: i % 5,
    available: i !== 5,
    ...(CLASS_ABILITIES[i] ? { abilities: CLASS_ABILITIES[i], lore: lore(name, false) } : {}),
  })),
  appearance: { hairLength: ["cropped", "braided"], hairColor: ["ash", "ember"], eyeColor: ["grey", "amber"] },
};

const range = (current: number, min: number, max: number) => ({ current, min, base: min, max });

export const FIXTURE_STAT_EDITOR: StatEditorData = {
  mode: "creation",
  givenName: "Wilhelmina",
  familyName: "Thistledown",
  gender: 1,
  race: "Lanternfolk",
  class: "Wayfarer",
  cpLeft: 12,
  stats: {
    str: range(40, 30, 80),
    int: range(52, 40, 90),
    wil: range(25, 25, 75),
    agi: range(70, 45, 95),
    hea: range(33, 30, 80),
    chr: range(20, 20, 70),
  },
  appearance: FIXTURE_CREATION.appearance,
};

/** `train stats` at a level-up: each floor is the stat walked in with, tiers still count from the racial base. */
/** The train screen's avatar (avatar-train-stats): invented words, so the sprite draws its fallbacks. */
export const FIXTURE_TRAIN_LOOK: AvatarLook = { race: "Lanternfolk", className: "Wayfarer", hairLength: "cropped", hairColor: "ash", eyeColor: "grey", gender: "male" };

export const FIXTURE_TRAIN_EDITOR: StatEditorData = {
  ...FIXTURE_STAT_EDITOR,
  mode: "train",
  cpLeft: 10,
  familyRules: { blankAllowed: false, minLength: 3 }, // the last name stays editable in train (train-stats-last-name)
  // the saved looks the form opens on: not the first word of each list (SYS-character-creation/train-stats-looks)
  appearance: { ...FIXTURE_STAT_EDITOR.appearance, current: { hairLength: "braided", hairColor: "ember", eyeColor: "amber" } },
  stats: {
    str: { current: 40, min: 40, base: 30, max: 80 },
    int: { current: 52, min: 52, base: 40, max: 90 },
    wil: { current: 25, min: 25, base: 25, max: 75 },
    agi: { current: 70, min: 70, base: 45, max: 95 },
    hea: { current: 33, min: 33, base: 30, max: 80 },
    chr: { current: 20, min: 20, base: 20, max: 70 },
  },
};

const formRange =(current: number, min: number, max: number) => ({ current, min, max });

export const FIXTURE_FORM: FormFieldValues = {
  givenName: "Wilhelmina",
  familyName: "Thistledown",
  race: "Lanternfolk",
  className: "Wayfarer",
  stats: {
    str: formRange(40, 30, 80),
    int: formRange(52, 40, 90),
    wil: formRange(25, 25, 75),
    agi: formRange(70, 45, 95),
    hea: formRange(33, 30, 80),
    cha: formRange(20, 20, 70),
  },
  hairLength: "cropped",
  hairColour: "ash",
  eyeColour: "grey",
  cpLeft: 12,
};

/** Invented picker slots and realm text for the `picker` fixtures (no game content). */
export const FIXTURE_PICKER = {
  slots: 3,
  characters: [
    { slot: 1, name: "Fixture Lamplighter", race: "Lanternfolk", className: "Wayfarer", level: 7, room: "The Mossy Landing", retained: false },
    { slot: 3, retained: true },
  ],
};
/** Seven invented characters with looks for `picker-full` (client-picker-desktop-layout: seven rows and the banner fit 1280 x 800). */
const fixtureLook = (race: string, className: string, hairColor: string) => ({ race, className, hairLength: "short", hairColor, eyeColor: "blue" });
export const FIXTURE_PICKER_FULL = {
  slots: 7,
  characters: [
    { slot: 1, name: "Fixture Lamplighter", race: "Lanternfolk", className: "Wayfarer", level: 34, room: "The Mossy Landing", retained: false, look: fixtureLook("Lanternfolk", "Wayfarer", "brown") },
    { slot: 2, name: "Sample Thornwick", race: "Burrower", className: "Tinker", level: 21, room: "A Quiet Lane", retained: false, look: fixtureLook("Burrower", "Tinker", "black") },
    { slot: 3, name: "Placeholder Vey", race: "Lanternfolk", className: "Scribe", level: 17, room: "The Paper Mill", retained: false, look: fixtureLook("Lanternfolk", "Scribe", "red") },
    { slot: 4, name: "Invented Holloway", race: "Burrower", className: "Wayfarer", level: 12, room: "Hollow Steps", retained: false, look: fixtureLook("Burrower", "Wayfarer", "grey") },
    { slot: 5, name: "Madeup Quill", race: "Lanternfolk", className: "Tinker", level: 9, room: "The Mossy Landing", retained: false, look: fixtureLook("Lanternfolk", "Tinker", "blonde") },
    { slot: 6, name: "Example Brae", race: "Burrower", className: "Scribe", level: 4, room: "A Quiet Lane", retained: false, look: fixtureLook("Burrower", "Scribe", "brown") },
    { slot: 7, retained: true },
  ],
};
/** A stand-in 720 x 240 sysop banner for `banner=1` (an SVG drawn here; the server never accepts SVG uploads). */
export const FIXTURE_BANNER =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="240" viewBox="0 0 720 240"><rect width="720" height="240" fill="#2a3a5a"/><rect x="6" y="6" width="708" height="228" fill="none" stroke="#e0c060" stroke-width="4" stroke-dasharray="14 8"/><text x="360" y="135" text-anchor="middle" font-family="Georgia, serif" font-size="44" fill="#e0c060">Fixture Sysop Banner 720 x 240</text></svg>',
  );
/**
 * A stand-in 480 x 128 pixel-art banner for `banner=pixel` (sysop-banner-ansi-scale): the size of a 60 x 8-cell .ANS upload,
 * drawn on a canvas in 8 x 16 cells with 1-px stripes and 2-px blocks, so an uneven scale shows. Browser only.
 */
export function fixturePixelBanner(): string {
  const c = document.createElement("canvas");
  c.width = 480;
  c.height = 128;
  const g = c.getContext("2d");
  if (!g) return FIXTURE_BANNER;
  g.fillStyle = "#000";
  g.fillRect(0, 0, 480, 128);
  for (let x = 0; x < 480; x++) {
    g.fillStyle = x % 2 ? "#0000aa" : "#5555ff"; // 1-px columns, top cell row
    g.fillRect(x, 0, 1, 16);
    g.fillStyle = x % 2 ? "#aa00aa" : "#ff55ff"; // and the bottom one
    g.fillRect(x, 112, 1, 16);
  }
  for (let y = 24; y < 88; y += 2) for (let x = 40; x < 440; x += 2) if (((x >> 4) + (y >> 3)) % 2 === 0) {
    g.fillStyle = "#ffff55"; // 2-px blocks in 16 x 8 checks
    g.fillRect(x, y, 1, 1);
  }
  for (let y = 92; y < 108; y++) {
    g.fillStyle = y % 2 ? "#00aaaa" : "#000"; // 1-px rows, like a font's strokes
    g.fillRect(40, y, 400, 1);
  }
  return c.toDataURL("image/png");
}
/** Invented realm-view rows for the `picker-realm` / `picker-gangs` / `picker-who` fixtures (no game content). */
export const FIXTURE_REALM_ROWS = {
  topten: {
    view: "topten" as const,
    rows: [
      { rank: 1, name: "Fixture Lamplighter", className: "Invented", gang: "The Placeholders", edited: false },
      { rank: 2, name: "An Invented Hero With A Long Name", className: "Madeup", gang: "None", edited: true },
      { rank: 4, name: "Third", className: "Sample", gang: "None", edited: false, bot: true as const },
    ],
  },
  gangs: {
    view: "gangs" as const,
    showExp: true,
    rows: [
      { rank: 1, name: "The Placeholders", leader: "Lamplighter", members: 4, created: "05/11/26", exp: "4294967295", times: 2, overexp: "1200" },
      { rank: 2, name: "Sample Crew", leader: "Hero", members: 1, created: "01/10/26", exp: "900" },
    ],
  },
  who: {
    view: "who" as const,
    rows: [
      { word: "", level: 0, name: "Fixture", title: "Invented Title", gossipOff: false, gang: "", edited: false },
      { word: "Notorious", level: 5, name: "Hero", title: "Madeup Rank", gossipOff: true, gang: "The Placeholders", edited: true, bot: true as const },
    ],
  },
};

/** Invented help text in the overview's shape (topic lines, a list, an aligned table) for the `picker-help` fixture. */
export const FIXTURE_HELP_TEXT = [
  "Type a topic below for help on that topic. This first line is long enough to show how hard-wrapped prose reflows on",
  "a narrow screen instead of keeping its terminal line breaks.",
  "",
  "Alpha    - The first invented topic",
  "Beta     - A second invented topic with a longer description to wrap",
  "Gamma    - A third",
  "",
  "Pick one:",
  "",
  "Ember",
  "Frost Giant",
  "",
  "Column  Value   Note",
  "one     1       aligned columns keep a table",
].join("\n");

export const FIXTURE_REALM_TEXT =
  "\x1b[79D\x1b[K\x1b[1;30m#  Name                Level\x1b[0m\n\x1b[31m1. Fixture Lamplighter   7\x1b[0m\n\x1b[32;40m2. An Invented Hero      6\x1b[0m";

/** Invented account data for the `picker-account` / `picker-deleting` / `contact-sysop` fixtures (no game content). */
export const FIXTURE_ACCOUNT = {
  name: "Fixture",
  createdAt: "2026-10-01T09:00:00.000Z",
  lastSignInAt: "2026-11-05T18:30:00.000Z",
  slots: 3,
  characters: [{ slot: 1, name: "Fixture Lamplighter", level: 7, minutes: 385 }],
  hasRecoveryCode: true,
  deletingAt: null,
  devices: [
    { id: "d1", label: "Firefox on macOS", createdAt: "2026-10-01T09:00:00.000Z", lastUsedAt: "2026-11-05T18:30:00.000Z", current: true },
    { id: "d2", label: "Safari on iOS", createdAt: "2026-10-12T20:10:00.000Z", lastUsedAt: "2026-11-02T07:45:00.000Z", current: false },
  ],
};
export const FIXTURE_DELETING = { ...FIXTURE_PICKER, deletingAt: "2026-11-12T18:30:00.000Z" };
export const FIXTURE_REQUESTS = [
  { id: 12, kind: "password" as const, text: "Lost my code", createdAt: "2026-11-04T10:00:00.000Z", status: "open" as const, closedAt: null },
  { id: 9, kind: "player" as const, text: "Rude chat", createdAt: "2026-10-30T21:15:00.000Z", status: "closed" as const, closedAt: "2026-10-31T08:00:00.000Z" },
];

/** Four invented deaths for the Deaths section (SYS-platform-beta/death-history), relative to `FIXTURE_DEATHS_NOW`. */
export const FIXTURE_DEATHS_NOW = Date.UTC(2026, 10, 22, 12, 0, 0);
export const FIXTURE_DEATHS = [
  { at: FIXTURE_DEATHS_NOW - 12 * 60_000, cause: "a gnoll marauder", roomName: "Gnoll Warrens, Guard Post", level: 7 },
  { at: FIXTURE_DEATHS_NOW - 3 * 3_600_000, cause: "Poison", roomName: "The Mossy Landing", level: 7 },
  { at: FIXTURE_DEATHS_NOW - 2 * 86_400_000, cause: "Sample Thornwick", roomName: "A Quiet Lane", level: 6 },
  { at: FIXTURE_DEATHS_NOW - 30 * 86_400_000, cause: "Unknown", roomName: "The Paper Mill, Upper Floor, Drafty Loft Beside the Long Narrow Stair", level: 4 },
];
/** The characters panel's list for `deaths-characters`. */
export const FIXTURE_PICKER_PANEL = { slots: 3, onlineCap: 2, characters: [{ slot: 1, name: "Fixture Lamplighter", race: "Lanternfolk", className: "Wayfarer", level: 7, room: "The Mossy Landing", retained: false }] };

/**
 * An invented town and wilds for the `travel` / `automation` / `loop-confirm` fixtures (the Travel overlay, Settings →
 * Automation and a loop's run confirmation, drawn with no engine): the map the room tracker places the character on, and
 * the `/data/nav.json` catalogue the overlay lists. Invented names only (BYO data).
 *   3 Wayfarers' Hall - 1 Lantern Square - 2 Copperleaf Bank;  1 - 4 Market Lane - 5 Old Mill Road - 6 Mill Gate - 7 Fern Hollow
 *   7 - 8 Fern Hollow Deep - 9 Fern Hollow End;  7 - 10 Ashen Ridge - 11 Ashen Crest;  12 Lonely Isle (nothing leads there)
 */
const fixtureRoom = (n: number, name: string, x: number, y: number, links: [string, number][], mark?: Landmark): LayoutRoom => ({
  map: 1, room: n, name, x, y, z: 0, ...(mark ? { mark } : {}),
  exits: links.map(([direction, destRoom]) => ({ direction, destRoom, destMap: 0, exitType: 0 })),
});
export const FIXTURE_TRAVEL_LAYOUT: LayoutRoom[] = [
  fixtureRoom(1, "Lantern Square", 0, 0, [["East", 2], ["West", 3], ["South", 4]], "square"),
  fixtureRoom(2, "Copperleaf Bank", 1, 0, [["West", 1]], "bank"),
  fixtureRoom(3, "Wayfarers' Hall", -1, 0, [["East", 1]], "trainer"),
  fixtureRoom(4, "Market Lane", 0, 1, [["North", 1], ["South", 5]]),
  fixtureRoom(5, "Old Mill Road", 0, 2, [["North", 4], ["South", 6]]),
  fixtureRoom(6, "Mill Gate", 0, 3, [["North", 5], ["South", 7]]),
  fixtureRoom(7, "Fern Hollow", 0, 4, [["North", 6], ["East", 8], ["West", 10]]),
  fixtureRoom(8, "Fern Hollow Deep", 1, 4, [["West", 7], ["East", 9]]),
  fixtureRoom(9, "Fern Hollow End", 2, 4, [["West", 8]]),
  fixtureRoom(10, "Ashen Ridge", -1, 4, [["East", 7], ["West", 11]]),
  fixtureRoom(11, "Ashen Crest", -2, 4, [["East", 10]]),
  fixtureRoom(12, "Lonely Isle", 5, 5, []),
];
/** Where the fixture character stands: Market Lane, one room south of the square. */
export const FIXTURE_TRAVEL_ROOM = "1:4";
const walk = (from: number, to: number, command: string): RouteStep => ({ from: `1:${from}`, to: `1:${to}`, command, kind: "walk"  });
export const FIXTURE_NAV: NavCatalog = {
  destinations: [
    { id: "bank", name: "Copperleaf Bank", area: "Lanternholt", kind: "bank", rooms: ["1:2"] },
    { id: "hall", name: "Wayfarers' Hall", area: "Lanternholt", kind: "trainer", forClass: "Missionary", min: 1, max: 50, rooms: ["1:3"] },
    { id: "square", name: "Lantern Square", area: "Lanternholt", kind: "square", rooms: ["1:1"] },
    { id: "market", name: "Market Lane", area: "Lanternholt", kind: "shop", rooms: ["1:4"] },
    { id: "mill", name: "Mill Gate", area: "Lanternholt", kind: "other", rooms: ["1:6"] },
    { id: "hollow", name: "Fern Hollow", area: "The Fernwild", kind: "other", rooms: ["1:7"] },
    { id: "ridge", name: "Ashen Ridge, a Long Windswept Shelf Above the Fernwild", area: "The Fernwild", kind: "other", rooms: ["1:10"] },
    { id: "isle", name: "Lonely Isle", area: "Far Shoals", kind: "other", rooms: ["1:12"] },
  ],
  loops: [
    { id: "hollow", name: "Fern Hollow Circuit", file: "hollow.mp", area: "The Fernwild", level: null, estimate: 24, monsters: ["Moss Hound", "Bramble Imp"],
      steps: [walk(7, 8, "e"), walk(8, 9, "e"), walk(9, 8, "w"), walk(8, 7, "w")], source: "starter"  },
    { id: "ridge", name: "Ashen Ridge Walk", file: "ridge.mp", area: "The Fernwild", level: null, estimate: 30, monsters: ["Cinder Wolf"],
      steps: [walk(7, 10, "w"), walk(10, 11, "w"), walk(11, 10, "e"), walk(10, 7, "e")], source: "starter"  },
    { id: "isle", name: "Isle Shoreline", file: "isle.mp", area: "Far Shoals", level: null, estimate: 60, monsters: ["Glass Crab"],
      steps: [walk(12, 12, "search")], source: "starter"  },
  ],
  trainers: [{ room: "1:3", forClass: "Missionary", min: 1, max: 50, markup: 100 }],
  items: [{ name: "lantern oil", weight: 1 }, { name: "fern bundle", weight: 2 }, { name: "practice sword", weight: 4, weapon: true },
    { name: "hide work gloves", weight: 2, armour: true }, { name: "weak healing potion", weight: 1 }, { name: "healing potion", weight: 1 }, { name: "amulet of cleansing", weight: 1 }],
};
/** The loop the `loop-confirm` fixture opens on. */
export const FIXTURE_CONFIRM_LOOP = "hollow";
