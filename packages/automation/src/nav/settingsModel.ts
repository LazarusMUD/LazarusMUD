import type { KnownSpell } from "../model/stream/game-state.js";
import { inParty, type Party } from "../model/party.js";
import { woundTierWords } from "../model/woundTiers.js";
import { statName } from "./kindNames.js";
import type { WorldKindNames } from "@lazarus/protocol/messages";
import { attackSpellsInUse, attackSpellsKnown, trainAfterLevels, type MartialVerb } from "../automation/profile.js";
import type { MonsterRule, TravelSettings } from "./travel.js";
import { curesParty } from "../automation/partyCure.js";
import { healListSet } from "../automation/healList.js";
import { currencies, type Denomination } from "../model/currency.js";

/**
 * The loop and travel settings as summary cards (`SYS-platform-beta/nav-settings-redesign`, spec
 * `mmud/docs/systems/client-navigation.md` "Settings redesign", owner pick A 2026-11-01). Client presentation only
 * (ADR-0021): which settings show for this character, the sentence each card reads as, how the HP and mana markers
 * stay in order, and the presets. Nothing here changes what a runner does: a hidden setting keeps its value.
 */

export type PartyRole = "none" | "lead" | "follow";

/** What the settings know of the character. */
export interface SettingsContext {
  /** The character's name ("" before the `Name:` stat line). */
  name: string;
  /** The prompt's pool once it carries one: mana or kai; null = no pool. */
  pool: "mana" | "kai" | null;
  /** The spellbook (`self` push); null before it. */
  spellbook: readonly KnownSpell[] | null;
  /** Max HP and max mana/kai once known (the HP lines show their HP, the heal keep its percent); null/absent = not yet. */
  maxHp?: number | null;
  maxMa?: number | null;
  /** The engine's `stealth` capability: sneak and `bs` (actions/catalog.ts gates Backstab on it too). */
  canSneak: boolean;
  /** The class fights with martial arts (`isMartialClass`, the `martial` capability; Mystic in vanilla): only then is the martial-arts group offered at all (owner s472). */
  martialClass?: boolean;
  party: PartyRole;
  /** The server's cap on untrained levels (`serverOptions.levelBank`; vanilla 3): "train after" can't wait past it. */
  levelBank?: number;
  /** The world's stat words (`serverOptions.kindNames`); absent = vanilla's. */
  kindNames?: WorldKindNames;
  /** A loop run (laps, pickups, banking, training); false for a destination's confirmation. */
  loop: boolean;
}

export function partyRole(party: Party | null): PartyRole {
  if (!inParty(party)) return "none";
  return party!.following !== null ? "follow" : "lead";
}

/** The spellbook's spells, by what the settings offer them for (the same tests as each picker). */
export const spellsFor = {
  /** Quick heals only (owner s750 pick f, automation-rest-time-heal-spells): a lasting heal (`combat.ts` instantHeal) is a buff, never a heal-list spell. */
  heal: (b: readonly KnownSpell[]) => b.filter((k) => k.heals && !k.lasting),
  attack: (b: readonly KnownSpell[]) => b.filter((k) => k.attack === "monster"),
  room: (b: readonly KnownSpell[]) => b.filter((k) => k.attack === "room"),
  buff: (b: readonly KnownSpell[]) => b.filter((k) => k.lasting && k.attack === null),
  /** What partySupport.ts casts at a member: a heal with an amount, or a cure, that reaches another player or the party. */
  memberHeal: (b: readonly KnownSpell[]) => b.filter((k) => k.healAmount && (k.onUser || k.onParty)),
  memberCure: (b: readonly KnownSpell[]) => b.filter((k) => k.cures && (k.onUser || k.onParty)),
  /** What combat.ts `selfCure` casts on a poisoned you: an instant cure that `c <spell>` alone aims at the caster. */
  selfCure: (b: readonly KnownSpell[]) => b.filter((k) => k.cures && k.selfCast && !k.lasting),
};

export type GroupId =
  | "leave" | "hpbar" | "manabar" | "heals"
  | "sneak" | "backstab" | "martial" | "weapons" | "attacked" | "deadly" | "crowd" | "monsters"
  | "attackSp" | "roomSp" | "buffs"
  | "laps" | "pickup" | "bank"
  | "train"
  | "partyWait" | "partyShare" | "partyTrain" | "partyAccept";

export type SectionId = "health" | "fight" | "spells" | "loop" | "level" | "party";

export interface Section {
  id: SectionId;
  title: string;
  groups: GroupId[];
  /** Loop runs only: left out of a destination's confirmation (not "hidden": they don't apply to that run). */
  loopOnly?: boolean;
}

export const SECTIONS: readonly Section[] = [
  { id: "health", title: "Health & Recovery", groups: ["leave", "hpbar", "manabar", "heals"] },
  { id: "fight", title: "Fighting", groups: ["sneak", "backstab", "martial", "weapons", "attacked", "deadly", "crowd", "monsters"] },
  { id: "spells", title: "Spells", groups: ["attackSp", "roomSp", "buffs"] },
  { id: "loop", title: "The Loop", groups: ["laps", "pickup", "bank"], loopOnly: true },
  { id: "level", title: "Levelling Up", groups: ["train"], loopOnly: true },
  { id: "party", title: "Party", groups: ["partyWait", "partyShare", "partyTrain", "partyAccept"] },
];

export const GROUP_TITLE: Record<GroupId, string> = {
  leave: "Leave the Fight", hpbar: "HP", manabar: "Mana", heals: "Healing", sneak: "Sneaking", backstab: "Backstab", martial: "Martial Arts", weapons: "Weapons",
  attacked: "Attacked on the Way", deadly: "Deadly Rooms", crowd: "Crowds", monsters: "Monsters", attackSp: "Attack Spells", roomSp: "Room Spell", buffs: "Buffs",
  laps: "Laps", pickup: "Picking Up", bank: "Banking", train: "Training", partyWait: "Waiting", partyShare: "Coins", partyTrain: "Trainer Trips",
  partyAccept: "Invites",
};

/**
 * Where every setting lives. Typed over every key of TravelSettings, so a new setting without a home fails to compile:
 * nothing is dropped (owner 2026-11-01). Monster rules and item limits are the `monsters` and `pickup` groups.
 */
export const FIELD_GROUP: Record<keyof TravelSettings, GroupId> = {
  restBelow: "hpbar", restUntil: "hpbar", fightHealBelow: "hpbar",
  // Leave the Fight (owner pick U47 S2): both leave marks sit in their own first group; the bars keep their order (HP_ORDER, MANA_ORDER).
  runBelow: "leave", runBelowSet: "leave", manaRestSet: "manabar", buffsSet: "buffs", runManaBelow: "leave", manaBelow: "manabar", manaUntil: "manabar", recoverWith: "manabar", recoverWithV: "manabar",
  // Each mana limit sits with the spells it holds back (owner pick U47 S2): the attack floor in Attack Spells, the buff wait in Buffs.
  // The s679 M1a one-Mana-card layout is superseded; healKeep moved to Healing with the heal list (U47 healing layout A).
  healKeep: "heals", attackManaFloor: "attackSp", buffManaBelow: "buffs",
  healSpells: "heals", healList: "heals", healListSeeded: "heals", restHealBelow: "heals", fightCure: "heals", cureHeldBlind: "heals", healItems: "heals", healItemBelow: "heals", cureItems: "heals",
  aroundDeadly: "deadly",
  stealth: "sneak", backstab: "backstab", backstabWeapon: "backstab", martial: "martial",
  fightWeapon: "weapons", altWeapon: "weapons", afterFight: "weapons", attacked: "attacked",
  attackSpells: "attackSp", attackSpellsSet: "attackSp", openerSpell: "attackSp", openerCasts: "attackSp", attackCasts: "attackSp", spellStopTier: "attackSp", monsterSpells: "attackSp", monsterOrder: "monsters", noBackstab: "monsters", roomSpell: "roomSp", roomMin: "roomSp", roomCasts: "roomSp", roomKeep: "roomSp", crowdCap: "crowd", buffs: "buffs", buffsMode: "buffs",
  laps: "laps", pickupLimit: "pickup", overLimit: "pickup", leaveCoins: "pickup", bankAt: "bank", bankWithin: "bank", bankKeep: "bank",
  trainOnLevel: "train", trainAfter: "train", statGoals: "train",
  partyWaitHp: "partyWait", partyWaitMana: "partyWait", partyWaitResting: "partyWait", partyWaitMinutes: "partyWait", partySignal: "partyWait",
  partyBankAsks: "partyShare", partyShare: "partyShare", partyTrain: "partyTrain", partyHealBelow: "heals", partyFightHealBelow: "heals", partyHeal: "heals", partyCure: "heals",
  // Aid a member who is down sits in Healing, under Members Down (U47 healing layout A); it is a command, not a spell.
  partyAid: "heals",
  partyAcceptFrom: "partyAccept", partyJoinNow: "partyAccept",
  // Set per offline run on the run's chip (`OfflineSession.onAttack`), never on this page; the tab's runs always stop.
  playerAttacked: "attacked",
  // Set only by the server for a bot's run (SYS-platform-beta/bots-governor), never on this page; a player's runs leave it 0.
  trainCap: "train",
  // The starter kit (SYS-platform-beta/bots-starter-kit): set only by the server for a bot's run, never on this page.
  kit: "train",
  // Set only by the server for a bot's run (owner s510, bots-l2-cave-bear-deaths), never on this page.
  runBeforeHardestHit: "hpbar", heavyStart: "hpbar",
  // The settings' version stamp (automation-healing-redesign `SETTINGS_V`): never shown, saved with every profile.
  settingsV: "hpbar",
};

/** Why a group can't apply to this character, or null when it shows. */
export function hiddenWhy(g: GroupId, c: SettingsContext): string | null {
  const book = c.spellbook;
  const knowsNone = (what: string) => (book === null ? "the spellbook isn't loaded yet" : `no ${what}`);
  const party = c.party === "none" ? "not in a party" : null;
  switch (g) {
    case "manabar": return c.pool ? null : "no mana or kai";
    // Heal Items and Cure Items (automation-item-use, owner picks H-A + C-A, s684) live in this card, so it shows for every
    // character; the spell parts inside it show only with a heal spell.
    case "heals": return null;
    case "sneak":
    case "backstab": return c.canSneak ? null : g === "sneak" ? "can't sneak" : "can't backstab";
    case "martial": return c.martialClass ? null : "doesn't use martial arts";
    case "attackSp": return book && spellsFor.attack(book).length ? null : knowsNone("attack spells");
    case "roomSp": return book && spellsFor.room(book).length ? null : knowsNone("room spells");
    case "buffs": return book && spellsFor.buff(book).length ? null : knowsNone("lasting spells");
    // One Waiting group for a leader and a follower alike (owner pick U47 S2): it shows in any party.
    case "partyWait":
    case "partyShare":
    case "partyTrain": return party;
    default: return null;
  }
}

const sectionsFor = (c: SettingsContext) => SECTIONS.filter((s) => c.loop || !s.loopOnly);
/**
 * Whether a group is offered to this character at all. The martial-arts group is for a Mystic only, and any other class never
 * sees it, not even on the "Hidden for" line (owner s472). Every other group is offered, and shows or is listed as hidden.
 */
const offered = (g: GroupId, c: SettingsContext) => g !== "martial" || !!c.martialClass;
export const visibleGroups = (s: Section, c: SettingsContext): GroupId[] => s.groups.filter((g) => hiddenWhy(g, c) === null);
export const visibleSections = (c: SettingsContext): Section[] => sectionsFor(c).filter((s) => visibleGroups(s, c).length > 0);

/**
 * The "Hidden for <name>" line's entries: [title, why]. A section hidden whole for one reason is one entry (a Party section hidden because the character has no party), else each hidden group is.
 */
export function hiddenList(c: SettingsContext): [string, string][] {
  const out: [string, string][] = [];
  for (const s of sectionsFor(c)) {
    const groups = s.groups.filter((g) => offered(g, c));
    const why = groups.map((g) => hiddenWhy(g, c));
    if (why.every((w) => w !== null) && new Set(why).size === 1) {
      out.push([s.title, why[0]!]);
      continue;
    }
    // Most of a section hidden for one reason (Party out of a party: only Invites shows) is one entry, not one per group.
    const hid = why.filter((w): w is string => w !== null);
    if (hid.length > 1 && new Set(hid).size === 1) {
      out.push([`${s.title}, apart from ${and(groups.filter((_, i) => why[i] === null).map((g) => GROUP_TITLE[g]))}`, hid[0]]);
      continue;
    }
    groups.forEach((g, i) => why[i] !== null && out.push([GROUP_TITLE[g], why[i]!]));
  }
  return out;
}

export function hiddenLine(c: SettingsContext): string | null {
  const h = hiddenList(c);
  if (!h.length) return null;
  return `Hidden for ${c.name || "this character"}: ${h.map(([t, w]) => `${t} (${w})`).join("; ")}. Values kept.`;
}

// ---------- summaries ----------

/** What a summary reads besides the settings: the account's lists and the spellbook's names. */
export interface SummaryExtra {
  monsters: Readonly<Record<string, MonsterRule>>;
  loot: readonly string[];
  lootLimits: Readonly<Record<string, number>>;
}

/** How the martial summary names each verb (`profile.ts` `MARTIAL_VERBS`). */
export const MARTIAL_LABEL: Record<Exclude<MartialVerb, "">, string> = { punch: "punches", kick: "kicks", jumpkick: "jumpkicks" };

const and = (xs: string[]) => (xs.length <= 1 ? xs[0] ?? "" : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const thenList = (xs: string[]) => xs.join(", then ");
/** Heal Items and Cure Items (automation-item-use, owner picks H-A + C-A, s684), one sentence each, "" when the list is empty. */
const healItemsLine = (s: TravelSettings) =>
  (s.healItems.length ? ` In a fight below ${s.healItemBelow}%, uses ${thenList(s.healItems)}.` : "") +
  (s.cureItems.length ? ` Cures ${s.cureHeldBlind ? "" : "poison "}with ${thenList(s.cureItems)}${s.fightCure ? ", in fights too" : " between fights"}.` : "") +
  // automation-cures-beyond-poison-review (b), owner pick 1A (s686): said only when on (off = the s648 wait, as before).
  (s.cureHeldBlind ? ` Cures being held or blind${s.fightCure ? ", in fights too" : " between fights"}.` : "");
/**
 * Heal Party Members (U47 pick 3 F): said in a party when a heal you know reaches members. Members follow the same list and its
 * marks. Out of a party nothing is said for members (fewer words, U47).
 */
const members = (s: TravelSettings, c: SettingsContext): string =>
  c.party === "none" ? "" : !spellsFor.memberHeal(c.spellbook ?? []).length ? memberCures(s, c) : (s.partyHeal ? " Heals members too, each by their own HP." : " Doesn't heal members.") + memberCures(s, c);
/**
 * Cure Party Members (U47 pick 2 D): a member's poison, and with Cure Held and Blind a held or blind member (ADR-0032 amendment
 * s686). A leader asks a member who can for what it can't cast itself.
 */
const memberCures = (s: TravelSettings, c: SettingsContext): string => {
  if (c.party === "none") return "";
  const book = c.spellbook ?? [];
  const knows = spellsFor.memberCure(book).length > 0;
  const known = curesParty(true, book);
  const any = knows || known.frees || known.clearsSight;
  if (!any && c.party !== "lead") return "";
  if (!s.partyCure) return any ? " Doesn't cure members." : "";
  // member-cure-needs-heal-spells (owner s856): Heal With Spells off = it casts no cure at members; a leader still asks.
  const poison = s.healSpells && knows;
  const can = s.healSpells ? known : { frees: false, clearsSight: false };
  if (!s.healSpells && !(s.cureHeldBlind && c.party === "lead")) return any ? " Doesn't cure members." : "";
  const parts: string[] = [];
  if (poison) parts.push(`a member's poison${s.fightCure ? ", in fights too" : " between fights"}`);
  if (s.cureHeldBlind) {
    if (can.frees) parts.push("a held member");
    if (can.clearsSight) parts.push("a blind member");
  }
  const cures = parts.length ? ` Cures ${and(parts)}.` : "";
  const ask = s.cureHeldBlind && c.party === "lead" && !(can.frees && can.clearsSight)
    ? ` Asks a member who can to ${can.frees ? "cure a blind one" : can.clearsSight ? "free a held one" : "free a held member or cure a blind one"}.`
    : "";
  return cures + ask;
};
const orList = (xs: string[]) => (xs.length <= 1 ? xs[0] ?? "" : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/**
 * The coins a loop picks up, for a summary (loop-coin-pickup-leave-coins): "coins", "coins except copper and silver", or
 * "no coins" when every type is left. The game's short coin words (`currencies`), copper .. runic.
 */
export function coinsTaken(leave: readonly Denomination[]): string {
  const left = currencies().filter((c) => leave.includes(c.key));
  if (left.length === 0) return "coins";
  if (left.length === currencies().length) return "no coins";
  return `coins except ${and(left.map((c) => c.short))}`;
}

/** The Coins to Leave section's closed header (P32, owner s694): the coins left by their short names, or "none". */
export function coinsLeft(leave: readonly Denomination[]): string {
  const left = currencies().filter((c) => leave.includes(c.key));
  return left.length === 0 ? "none" : left.map((c) => c.short).join(", ");
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const spellName = (c: SettingsContext, short: string) =>
  c.spellbook?.find((k) => k.short.toLowerCase() === short.toLowerCase())?.name ?? short;

const SUMMARY: Record<GroupId, (s: TravelSettings, c: SettingsContext, x: SummaryExtra) => string> = {
  leave: (s, c) => {
    const pool = c.pool === "kai" ? "kai" : "mana";
    const hp = s.runBelow > 0;
    const ma = c.pool !== null && s.runManaBelow > 0;
    if (hp && ma) return `Leaves below ${s.runBelow}% HP or ${s.runManaBelow}% ${pool}.`;
    if (hp) return `Leaves below ${s.runBelow}% HP.`;
    if (ma) return `Leaves below ${s.runManaBelow}% ${pool}.`;
    return "Never leaves.";
  },
  hpbar: (s, c) =>
    `${s.restBelow > 0 ? `Rests below ${s.restBelow}% HP until ${s.restUntil}%` : "Never rests for HP"}` +
    `${s.healSpells && !healListSet(s) && s.fightHealBelow > 0 && spellsFor.heal(c.spellbook ?? []).length > 0 ? `, heals in a fight below ${s.fightHealBelow}%` : ""}.`,
  manabar: (s, c) => {
    const pool = c.pool === "kai" ? "kai" : "mana";
    // The heal keep is said in Healing (U47 healing layout A); the attack floor and buff wait with their own spells.
    return s.manaBelow > 0
      ? `Recovers ${pool} below ${s.manaBelow}% until ${s.manaUntil}%, by ${s.recoverWith === "rest" ? "resting" : "meditating when it can, else resting"}.`
      : `Doesn't stop for ${pool}.`;
  },
  heals: (s, c) => {
    const items = healItemsLine(s);
    // Aid a member who is down (party-auto-aid-downed) sits here since U47 healing layout A: said in a party only.
    const aid = c.party === "none" ? "" : s.partyAid ? " Aids downed members." : " Doesn't aid downed members.";
    if (!spellsFor.heal(c.spellbook ?? []).length) return (items.trim() || "No heal spells or heal items.") + memberCures(s, c) + aid;
    if (!s.healSpells) return `Never heals with spells.${memberCures(s, c)}${items}${aid}`;
    const pool = c.pool === "kai" ? "kai" : "mana";
    const keep = s.healKeep > 0 ? ` Keeps ${pool} for ${plural(s.healKeep, "heal")}.` : ` Keeps no ${pool} back for heals.`;
    const cure = spellsFor.selfCure(c.spellbook ?? []).length ? ` Cures your poison${s.fightCure ? ", in fights too after the heals" : " between fights"}.` : "";
    // Before the carry-over to a list (U47 healing layout A, the spellbook not yet seen): the automatic heals.
    if (!healListSet(s)) return `Chooses the heal for you, in fights and between them.${members(s, c)}${keep}${cure}${items}${aid}`;
    // Each row by its two boxes: In Fights and Resting (between fights); neither = it never casts.
    const when = (h: TravelSettings["healList"][number]) => {
      const f = h.inCombat !== false, r = h.resting !== false;
      return f && r ? "" : f ? " (in fights only)" : r ? " (resting only)" : " (never)";
    };
    const list = s.healList.length ? `Heals with ${thenList(s.healList.map((h) => `${spellName(c, h.spell)} below ${h.below}%${when(h)}`))}.` : "No heals on your list.";
    return `${list}${members(s, c)}${keep}${cure}${items}${aid}`;
  },
  sneak: (s) => (s.stealth ? "Sneaks between rooms." : "Walks openly."),
  backstab: (s) => {
    if (!s.stealth) return "No backstab (sneaking is off).";
    const w = s.backstabWeapon.trim();
    return s.backstab ? `Opens with a backstab${w ? ` with ${w}` : ""}.` : "Opens with a plain attack.";
  },
  martial: (s) => (s.martial ? `Attacks with ${MARTIAL_LABEL[s.martial]}${s.backstab && s.stealth ? " after any backstab" : ""}.` : "Attacks normally."),
  weapons: (s) => {
    const w = s.fightWeapon.trim();
    return `Fights with ${w || "what you hold"}${s.afterFight === "restore" ? ", then swaps back" : ""}.`;
  },
  crowd: (s) =>
    s.crowdCap > 0
      ? `Fights up to ${plural(s.crowdCap, "monster")}, +1 per party member.`
      : "Fights any number of monsters.",
  deadly: (s) => (s.aroundDeadly ? "Goes around deadly rooms." : "Walks through deadly rooms."),
  attacked: (s) =>
    s.attacked === "all" ? "On trips, fights every hostile monster."
      : s.attacked === "fight" ? "On trips, fights back." : "On trips, walks away.",
  monsters: (_s, _c, x) => {
    const rules = Object.values(x.monsters);
    const n = (r: MonsterRule) => rules.filter((v) => v === r).length;
    const verb: Record<MonsterRule, (k: number) => string> = { attack: (k) => `attacks ${k}`, avoid: (k) => `avoids ${k}`, leave: (k) => `leaves ${k} on sight`, ignore: (k) => `ignores ${k}` };
    const parts = (["attack", "avoid", "leave", "ignore"] as const).filter((r) => n(r)).map((r) => verb[r](n(r)));
    return parts.length ? `${cap(and(parts))} by name, and fights other hostile monsters.` : "Fights hostile monsters.";
  },
  // Owner pick 5b (s679): the ladder as it runs (opener, then the first main spell the mana covers, then the weapon), plus the stops.
  attackSp: (s, c) => {
    const opener = s.openerSpell.trim();
    const main = attackSpellsInUse(s, c.spellbook).map((n) => spellName(c, n));
    if (!opener && !main.length) return "Fights with the weapon only.";
    const steps: string[] = [];
    if (opener) steps.push(`${spellName(c, opener)} ${times(Math.max(1, s.openerCasts))}`);
    if (main.length) {
      const or = main.length > 1 ? ` (or ${orList(main.slice(1))} when the mana is short)` : "";
      steps.push(`${main[0]}${or}${s.attackCasts > 0 ? ` up to ${plural(s.attackCasts, "cast")}` : ""}`);
    }
    steps.push("the weapon");
    const stopWord = s.spellStopTier ? woundTierWords()?.[s.spellStopTier] : undefined;
    const stops = [stopWord ? `at a ${stopWord} foe` : "", s.attackManaFloor > 0 ? `below ${s.attackManaFloor}% ${c.pool === "kai" ? "kai" : "mana"}` : ""].filter(Boolean);
    return `Opens with ${thenList(steps)}.${stops.length ? ` Stops spells ${stops.join(" or ")}.` : ""}`;
  },
  roomSp: (s, c) => {
    const room = s.roomSpell.trim();
    if (!room) return "No room spell.";
    const known = c.spellbook?.find((k) => k.short.toLowerCase() === room.toLowerCase());
    // A spell that prints nothing when it lands can't be counted (owner pick 2a): its cap is greyed out and not said.
    const cap = s.roomCasts > 0 && known?.castLine !== null ? `, up to ${plural(s.roomCasts, "cast")}` : "";
    const keep = s.roomKeep > 0 ? ` while ${s.roomKeep} or more are left` : "";
    const floor = s.attackManaFloor > 0 ? ` Stops below ${s.attackManaFloor}% ${c.pool === "kai" ? "kai" : "mana"}.` : "";
    return `Casts ${spellName(c, room)} at ${s.roomMin} or more monsters${cap}${keep}.${floor}`;
  },
  buffs: (s, c) => (s.buffs.length
    ? `Keeps ${and(s.buffs.map((b) => spellName(c, b.spell) + (b.kind === "light" ? " (when too dark)" : b.target === "members" ? " (on party members)" : "")))} up.`
      + (s.buffsMode === "off" ? " Paused." : s.buffsMode === "between" ? " Between fights only." : "")
      + (s.buffManaBelow > 0 ? ` Waits below ${s.buffManaBelow}% ${c.pool === "kai" ? "kai" : "mana"}.` : "")
    : "Keeps no buffs up."),
  laps: (s) => (s.laps > 0 ? `Stops after ${plural(s.laps, "lap")}.` : "Loops until stopped."),
  pickup: (s, _c, x) =>
    `Picks up ${coinsTaken(s.leaveCoins)}${x.loot.length ? ` and ${plural(x.loot.length, "listed item")}` : ""} up to ${s.pickupLimit}% carried${s.overLimit === "stop" ? ", then stops the loop" : ""}.`,
  bank: (s) =>
    s.bankAt > 0
      ? `Banks coins at ${s.bankAt}% carried${s.bankWithin > 0 ? ` if a bank is within ${s.bankWithin} steps` : ""}${s.bankKeep > 0 ? `, keeping ${s.bankKeep} gold` : ""}.`
      : "Never banks.",
  train: (s, c) =>
    s.trainOnLevel
      ? `Trains when ${s.trainAfter > 1 ? `you have ${trainAfterLevels(s.trainAfter, c.levelBank)} levels to train` : "the next level is in"}${!s.statGoals.length ? "" : s.statGoals.some((g) => g.above !== undefined || g.carry !== undefined) ? ", then spends its points by its class's plan" : `, then raises ${thenList(s.statGoals.map((g) => `${statName(c.kindNames, g.stat)} to ${g.target > 0 ? g.target : "the race's cap"}`))}`}.`
      : "Doesn't train on its own.",
  // One Waiting group (owner pick U47 S2): what a leader waits for, then what a follower asks of it, then how long a wait lasts.
  partyWait: (s, c) => {
    const why: string[] = [];
    if (s.partyWaitHp > 0) why.push(`below ${s.partyWaitHp}% HP`);
    if (s.partyWaitMana > 0) why.push(`below ${s.partyWaitMana}% mana`);
    if (s.partyWaitResting) why.push("resting");
    const or = why.length <= 1 ? why[0] ?? "" : `${why.slice(0, -1).join(", ")} or ${why[why.length - 1]}`;
    const lead = why.length ? `When you lead, waits for a member ${or}.` : "When you lead, never waits for members.";
    const signal = s.partySignal ? " Asks the leader to wait while recovering." : " Recovers without telling the leader.";
    return `${lead}${signal} A wait lapses after ${s.partyWaitMinutes} min.`;
  },
  partyShare: (s, c) => {
    const share = !s.partyShare ? "Keeps its coin pickups."
      : c.party === "lead" ? "Shares coins each lap."
      : "Shares coins when asked.";
    const asks = s.partyBankAsks > 0 ? `Takes up to ${s.partyBankAsks} bank ${s.partyBankAsks === 1 ? "request" : "requests"} an hour.` : "Takes no bank requests.";
    return `${share} ${asks}`;
  },
  partyTrain: (s, c) => (!s.partyTrain ? "No trainer trips."
    : c.party === "lead" ? "Takes members to train."
    : "Asks to train when it can level."),
  // party-auto-accept-invite-list: shown in or out of a party (it acts only out of one, between runs).
  partyAccept: (s) => {
    const now = s.partyAcceptFrom.filter((n) => s.partyJoinNow.includes(n));
    const free = s.partyAcceptFrom.filter((n) => !s.partyJoinNow.includes(n));
    const said = [now.length ? `Joins ${and(now)} immediately.` : "", free.length ? `Accepts invites from ${and(free)} when you're free.` : ""];
    return said.filter(Boolean).join(" ") || "Accepts no invites by itself.";
  },
};

export const groupSummary = (g: GroupId, s: TravelSettings, c: SettingsContext, x: SummaryExtra): string => SUMMARY[g](s, c, x);
export const sectionSummary = (sec: Section, s: TravelSettings, c: SettingsContext, x: SummaryExtra): string =>
  visibleGroups(sec, c).map((g) => SUMMARY[g](s, c, x)).join(" ");

// ---------- markers ----------

export type HpMarker = "runBelow" | "fightHealBelow" | "restBelow" | "restUntil";
export type ManaMarker = "runManaBelow" | "manaBelow" | "manaUntil";
type Marker = HpMarker | ManaMarker;
type Marks = Pick<TravelSettings, Marker>;

/** The HP bar's lines, low to high (automation-healing-redesign): run ≤ fight heal ≤ rest below < rest until. */
export const HP_ORDER: readonly HpMarker[] = ["runBelow", "fightHealBelow", "restBelow", "restUntil"];
/** The mana bar's lines, low to high: run ≤ recover below < recover until (automation-run-low-mana). */
export const MANA_ORDER: readonly ManaMarker[] = ["runManaBelow", "manaBelow", "manaUntil"];

/** Each bar: its lines low to high, the "below" line that keeps a gap of 1 under its "until" line (the top line). */
const BARS = [
  { order: HP_ORDER as readonly Marker[], below: "restBelow" as Marker, until: "restUntil" as Marker },
  { order: MANA_ORDER as readonly Marker[], below: "manaBelow" as Marker, until: "manaUntil" as Marker },
];
const barOf = (f: Marker) => BARS.find((b) => b.order.includes(f))!;

/** The space two neighbouring lines keep: below stays under until, every other pair may meet. */
const gap = (lo: Marker, hi: Marker) => (BARS.some((b) => b.below === lo && b.until === hi) ? 1 : 0);

/** A line that is on: 0 is "never" for every line but the until lines, and a line at 0 is left out of the order. */
const isOn = (k: Marker, s: Marks) => BARS.some((b) => b.until === k) || s[k] > 0;

/**
 * A marker moved to `v`, kept in order against the others on its bar: run ≤ fight heal ≤ rest < until on the HP bar,
 * run ≤ below < until on the mana bar. 0 is "never" for every line but the until lines (always allowed, and a line at 0 is
 * out of the order); the "until" markers stay at 1 or more. Only a moved marker is clamped, so a stored order the old panel
 * allowed still loads and runs as it did.
 */
export function clampMarker(f: Marker, v: number, s: Marks): number {
  // cap: budget a percent of HP or mana, 0 to 100; the 99 and 2 keep a rest or mana line under its 'until' line
  const n = Math.max(0, Math.min(100, Math.round(Number.isFinite(v) ? v : 0)));
  const bar = barOf(f);
  if (f !== bar.until && n === 0) return 0;
  const i = bar.order.indexOf(f);
  let lo = f === bar.until ? 1 : 0;
  let hi = 100;
  bar.order.forEach((k, j) => {
    if (j === i || !isOn(k, s)) return;
    if (j < i) lo = Math.max(lo, s[k] + gap(k, f));
    else hi = Math.min(hi, s[k] - gap(f, k));
  });
  return Math.min(Math.max(n, lo), hi);
}

/**
 * A number typed for a marker (`SYS-platform-beta/rest-mark-field-fill`): the typed value is kept and the neighbours move
 * along to keep the order (run ≤ fight heal ≤ rest < until, run ≤ below < until). Dragging still stops at a neighbour
 * (`clampMarker`); a typed number is an exact wish, so a Rest below of 99 typed while Rest until is 95 moves Rest until to
 * 100 instead of saving 94. Only a value the order can't hold at all is trimmed (Rest below 100 is 99). A line at 0 is out
 * of the order and never moved. Returns every marker that changed.
 */
export function placeMarker(f: Marker, v: number, s: Marks): Partial<Marks> {
  // cap: budget a percent of HP or mana, 0 to 100; the 99 and 2 keep a rest or mana line under its 'until' line
  const n = Math.max(0, Math.min(100, Math.round(Number.isFinite(v) ? v : 0)));
  const out: Partial<Marks> = {};
  const put = (k: Marker, x: number) => {
    if (x !== s[k]) out[k] = x;
  };
  const bar = barOf(f);
  if (f !== bar.until && n === 0) {
    put(f, 0);
    return out;
  }
  const i = bar.order.indexOf(f);
  const m: Marks = { ...s };
  // The below line always leaves room for until; a line under an active below line does too.
  // cap: budget a percent of HP or mana, 0 to 100; the 99 and 2 keep a rest or mana line under its 'until' line
  if (f === bar.until) m[f] = Math.max(n, s[bar.below] > 0 ? 2 : 1);
  // cap: budget a percent of HP or mana, 0 to 100; the 99 and 2 keep a rest or mana line under its 'until' line
  else m[f] = f === bar.below || s[bar.below] > 0 ? Math.min(n, 99) : n;
  let prev: Marker = f;
  for (let j = i + 1; j < bar.order.length; j++) {
    const k = bar.order[j];
    if (!isOn(k, m)) continue;
    m[k] = Math.max(m[k], m[prev] + gap(prev, k));
    prev = k;
  }
  let next: Marker = f;
  for (let j = i - 1; j >= 0; j--) {
    const k = bar.order[j];
    if (!isOn(k, m)) continue;
    m[k] = Math.min(m[k], m[next] - gap(k, next));
    next = k;
  }
  for (const k of bar.order) put(k, m[k]);
  return out;
}

/**
 * The stretches the HP bar colours: red up to leave below, the fight line's colour from leave below to it, yellow from rest
 * below to rest until. Widths in %.
 */
export function hpZones(s: Pick<TravelSettings, HpMarker>): { run: [number, number]; fight: [number, number]; rest: [number, number] } {
  return {
    run: [0, s.runBelow],
    fight: s.fightHealBelow > 0 ? [s.runBelow, Math.max(0, s.fightHealBelow - s.runBelow)] : [0, 0],
    rest: s.restBelow > 0 ? [s.restBelow, Math.max(0, s.restUntil - s.restBelow)] : [0, 0],
  };
}

// ---------- presets ----------

export type PresetId = "solo" | "caster" | "follower";

export interface Preset {
  id: PresetId;
  label: string;
  applies: (c: SettingsContext) => boolean;
  /** The settings it sets; everything else (weapons, stat goals, banking, lists) is left as it is. */
  patch: (c: SettingsContext) => Partial<TravelSettings>;
}

export const PRESETS: readonly Preset[] = [
  {
    id: "solo", label: "Solo Melee", applies: () => true,
    patch: (c) => ({
      restBelow: 60, restUntil: 95, runBelow: 25, runBelowSet: true, manaRestSet: true, fightHealBelow: 50, attacked: "fight", attackSpells: [], attackSpellsSet: true, roomSpell: "", manaBelow: 0,
      ...(c.canSneak ? { stealth: true, backstab: true } : {}),
    }),
  },
  {
    id: "caster", label: "Caster", applies: (c) => c.pool !== null,
    patch: (c) => {
      const book = c.spellbook ?? [];
      // Only those a cast alone puts on you (automation-caster-preset-foe-spells): slow, mute or flash goes on a foe and is never cast here.
      const buffs = spellsFor.buff(book).filter((k) => k.selfCast !== false);
      return {
        restBelow: 60, restUntil: 95, runBelow: 30, runBelowSet: true, manaRestSet: true, fightHealBelow: 50, attacked: "fight", manaBelow: 30, manaUntil: 90, healSpells: true,
        // automation-healing-redesign: the heal keep (1 of the costliest heal) is held only by a caster that knows a heal.
        // A caster with no attack spell yet has set no list: the first one it learns is cast.
        attackSpells: attackSpellsKnown(book), attackSpellsSet: spellsFor.attack(book).length > 0, healKeep: 1,
        // automation-spell-mana-priority: a caster with heals or attack spells keeps the bottom 40% for them.
        buffManaBelow: spellsFor.heal(book).length || spellsFor.attack(book).length ? 40 : 0,
        // A spell that lights goes on as a light rule (client-illumination-buffs): cast only when the game says too dark.
        buffsSet: buffs.length > 0,
        buffs: buffs.map((k) => (k.lights ? { spell: k.short, every: 0, kind: "light" as const } : { spell: k.short, every: 0 })),
      };
    },
  },
  {
    id: "follower", label: "Party Follower", applies: () => true,
    patch: (c) => ({
      restBelow: 55, restUntil: 95, runBelow: 30, runBelowSet: true, fightHealBelow: 50, attacked: "fight", partySignal: true, partyWaitMinutes: 5,
      partyHealBelow: 60, partyFightHealBelow: 50, partyCure: true, fightCure: true, partyAid: true, ...(c.pool ? { manaBelow: 25, manaUntil: 90, manaRestSet: true } : {}),
    }),
  },
];

export const presetsFor = (c: SettingsContext): Preset[] => PRESETS.filter((p) => p.applies(c));

export const applyPreset = (s: TravelSettings, p: Preset, c: SettingsContext): TravelSettings => ({ ...s, ...p.patch(c) });

/** Whether the settings still hold everything the preset set (so its chip reads "unchanged"). */
export function presetIntact(s: TravelSettings, p: Preset, c: SettingsContext): boolean {
  return Object.entries(p.patch(c)).every(([k, v]) => JSON.stringify(s[k as keyof TravelSettings]) === JSON.stringify(v));
}

/**
 * SYS-platform-beta/automation-monster-priority-flee, owner picks 1a / 2d / 3g (main s710): one menu per monster row with six
 * choices. Attack First / Attack Last are the `attack` rule plus `monsterOrder`; Leave on Sight is the `leave` rule.
 */
export type MonsterChoice = "first" | "attack" | "last" | "avoid" | "leave" | "ignore";

export const MONSTER_CHOICES: readonly { id: MonsterChoice; label: string }[] = [
  { id: "first", label: "Attack First" }, { id: "attack", label: "Attack" }, { id: "last", label: "Attack Last" },
  { id: "avoid", label: "Avoid" }, { id: "leave", label: "Leave on Sight" }, { id: "ignore", label: "Ignore" },
];

const attacks = (c: MonsterChoice) => c === "first" || c === "attack" || c === "last";

/** The character can sneak: the engine's `stealth` capability, from its race and class abilities (game data, never a list). */
export function canSneakWith(caps: readonly string[] | null | undefined): boolean {
  return caps?.includes("stealth") ?? false;
}

/** A row's menu choice from its stored rule and order. */
export function monsterChoice(name: string, rule: MonsterRule, s: Pick<TravelSettings, "monsterOrder">): MonsterChoice {
  if (rule !== "attack") return rule;
  return s.monsterOrder[name.toLowerCase()] ?? "attack";
}

/**
 * The rules and settings after a row's choice changes (`null` = the row removed), as one change: order and backstab entries
 * stay only on an Attack row.
 */
export function withMonsterChoice<S extends Pick<TravelSettings, "monsterOrder" | "noBackstab">>(
  monsters: Readonly<Record<string, MonsterRule>>, s: S, name: string, choice: MonsterChoice | null,
): { monsters: Record<string, MonsterRule>; settings: S } {
  const n = name.trim().toLowerCase();
  const { [n]: _rule, ...others } = monsters;
  const { [n]: _order, ...order } = s.monsterOrder;
  const fights = choice !== null && attacks(choice);
  return {
    monsters: choice === null ? others : { ...others, [n]: fights ? "attack" : (choice as MonsterRule) },
    settings: {
      ...s,
      monsterOrder: choice === "first" || choice === "last" ? { ...order, [n]: choice } : order,
      noBackstab: fights ? s.noBackstab : s.noBackstab.filter((m) => m !== n),
    },
  };
}

/** The settings with the Backstab box ticked (`on`) or unticked for one monster. */
export function withBackstab<S extends Pick<TravelSettings, "noBackstab">>(s: S, name: string, on: boolean): S {
  const n = name.trim().toLowerCase();
  const rest = s.noBackstab.filter((m) => m !== n);
  return { ...s, noBackstab: on ? rest : [...rest, n] };
}

/**
 * The Backstab box on a monster row (pick 3g, owner condition s710): shown on Attack rows while the character can sneak and
 * Backstab While Sneaking (and sneaking) is on; ticked by default, unticked once the player lists the monster in `noBackstab`.
 */
export function backstabBox(
  c: Pick<SettingsContext, "canSneak">, s: Pick<TravelSettings, "stealth" | "backstab" | "noBackstab">, name: string, choice: MonsterChoice,
): { shown: boolean; ticked: boolean } {
  // Backstab While Sneaking is greyed out (and does nothing) while sneaking is off, so the box goes with it.
  const shown = c.canSneak && s.stealth && s.backstab && attacks(choice);
  return { shown, ticked: shown && !s.noBackstab.includes(name.toLowerCase()) };
}
