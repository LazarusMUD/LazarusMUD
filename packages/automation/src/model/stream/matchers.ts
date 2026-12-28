import { GameState, TimestampedEvent, InventoryItem, Encumbrance, PlayerOnline, type QuitState } from "./game-state.js";
import { RATE_WINDOW_MS } from "./rates.js";
import { gameNow } from "../gameClock.js";
import { groundEntry } from "../../nav/loot.js";
import { castLandedBy } from "../../automation/castLands.js";
import { isSpellNoEffect, isWeaponNoEffect } from "../../automation/noEffect.js";
import { withoutMonster } from "../occupants.js";
import { formatToRegExp, fromOriginals, roleEnding, roleLine, roleLines, roleList } from "../originals.js";
import type { OriginalsClientRole } from "@lazarus/protocol/originalsClient";
import { BAND_MID, readFoeCondition } from "../woundTiers.js";
import { coinEntry, coinName, coinPrefix, copperValue, moneyDrop, type Denomination } from "../currency.js";
import { givenName } from "../party.js";

// ─── Matchers built from the login set (client-originals-matcher-regexes) ───
// A game line is read by the world's own text (originals roles; ids in @lazarus/protocol/originalsClient), never a bundled
// copy. A role the world did not send leaves its matcher off (null): never a guess.
/** A printf format as RegExp source with each conversion replaced by the next of `slots` (formatToRegExp's own where none given). */
function formatWith(text: string, ...slots: string[]): string {
  let i = 0;
  return formatToRegExp(text).replace(/\(\.\*\?\)|\(-\?\\d\+\)/g, (m) => slots[i++] ?? m);
}
/** An anchored matcher of a role's line (trimmed), its conversions filled by `slots`; null while the role is not sent. */
function lineRe(role: OriginalsClientRole, ...slots: string[]): () => RegExp | null {
  return fromOriginals(() => {
    const l = roleLine(role)?.trim();
    return l ? new RegExp(`^${formatWith(l, ...slots)}$`) : null;
  });
}
/** A matcher built from a role's line: `build` gets its RegExp source (trimmed, conversions filled by `slots`). */
function lineRe2(role: OriginalsClientRole, build: (src: string) => string, ...slots: string[]): () => RegExp | null {
  return fromOriginals(() => {
    const l = roleLine(role)?.trim();
    return l ? new RegExp(build(formatWith(l, ...slots))) : null;
  });
}
/** A role's words (a group) as one alternation source, or null when none was sent. */
function wordsSrc(role: OriginalsClientRole): string | null {
  const words = [...roleLines(role)].map((w) => formatToRegExp(w.trim()));
  return words.length ? `(?:${words.join("|")})` : null;
}

// ─── Prompt ───
// Matches [HP=35]:, [HP=-7]:, [HP=26/MA=12]:, [HP=40/KAI=3]:, and the same with the rest or meditate tag before the bracket's
// close — the engine's `formatPrompt` (statline.ts) joins the pool with "/" and names it MA or KAI. The tag is read by its
// shape here (a bracketed word); which tag it is, by the world's own words (roles restingTag, meditatingTag).
const PROMPT_RE = /\[HP=(-?\d+)(?:[\s/]+(MA|KAI)=(-?\d+))?(?:\s+\([^)\]]*\))?\s*\]:/;

// ─── Room ───
const obviousExitsRe = lineRe2("exits", (src) => `^${src}\\s*(.+)$`);
/** The room's exits line (role `exits`), the room text the exits follow; false while the role is not sent. */
export function exitsLine(line: string): boolean {
  return obviousExitsRe()?.test(line.trim()) ?? false;
}
/** The occupant line (role `alsoHere`, its lead): the names before the closing period; null while the role is not sent. */
const alsoHereRe = lineRe2("alsoHere", (src) => `^${src}\\s*(.+)\\.$`);
/** The ground line (role `itemsOnGround`, lead and close): the item list between them; null while either is not sent. */
/** The party-follow line (role `followMove`, %s = the direction): the follower's room display comes next, unasked. */
const followMoveRe = lineRe("followMove", "(.+)");
/** Another player entering or leaving the game (roles realmEnter, realmLeave): a game-wide line, never a room's name. */
const realmEnterRe = lineRe("realmEnter", ".+");
const realmLeaveRe = lineRe("realmLeave", "(\\S+)");
/** automation-party-vanish: the game-wide hang-up line and a follower's let-go line (roles hungUp, stopFollowing), each naming the player. */
const hungUpRe = lineRe("hungUp", "(\\S+)");
const stopFollowingRe = lineRe("stopFollowing", "(\\S+)");
/** SYS-platform-beta/left-party-invited-back: the leader's own UNINVITE line (role uninvited), naming the member put out. */
const uninvitedRe = lineRe("uninvited", "(\\S+)");
const itemsOnGroundRe = fromOriginals((): RegExp | null => {
  const [lead, close] = roleList("itemsOnGround").map((l) => l?.trim());
  return lead && close ? new RegExp(`^${formatToRegExp(lead)}\\s+(.+)\\s+${formatToRegExp(close)}$`) : null;
});
/** What the "You notice ... here." line names; null for any other line. */
export function floorItems(line: string): string[] | null {
  const m = itemsOnGroundRe()?.exec(line.trim());
  return m ? m[1]!.split(",").map((s) => s.trim()).filter(Boolean) : null;
}

/**
 * SYS-platform-beta/automation-look-silent: how hurt the foe is, from a silent `woundRead`, as its health line in a look tells it. Null = it
 * tells nothing: no health line, no fight, or another monster than the one being fought.
 */
export function woundOf(state: GameState, name: string, line: string): Partial<GameState> | null {
  const cond = state.inCombat ? readFoeCondition(line.trim()) : null;
  const foe = roomMonsterIn(state.combatTarget, state);
  if (!cond || (foe && foe.toLowerCase() !== name.toLowerCase())) return null;
  return foeCondition(state, cond, name);
}

const foeCondition = (state: GameState, cond: { word: string; rank: number }, of: string | null): Partial<GameState> => ({
  enemyCondition: cond.word, enemyTier: cond.rank, enemyHealthPercent: BAND_MID[cond.rank] ?? null, enemyConditionOf: of,
  conditionLines: state.conditionLines + 1,
});

// ─── Combat ───
const combatEngagedRe = lineRe("combatEngaged");
const combatOffRe = lineRe("combatOff");
/**
 * The player's own landed blow (role `ownHit`): verb, target and damage in the line's own order. `d` gives the groups' places, so
 * the verb-to-target span reads the same whatever the world puts between them. Vanilla's DAT spell lines of the same shape
 * (line 1 and its kin) count as hits too, as they always have.
 */
const ownHitRe = fromOriginals((): RegExp | null => {
  const l = roleLine("ownHit")?.trim();
  return l ? new RegExp(`^${formatWith(l, "(.+?)", "(.+)", "(\\d+)")}$`, "d") : null;
});
/** A critical hit's verb form (role `critVerb`, the plain verb in its one conversion). */
const critVerbRe = lineRe("critVerb", "(.+)");
const MOB_HIT_RE = /^The (.+?) (?:whips|hits|strikes|slashes|lunges at|lashes at|bites|claws|stabs|smashes|bashes|kicks|punches|flails at|snaps at|swings at|attacks) .+ for (\d+) damage!$/;
const MOB_MISS_RE = /^The (.+?) (?:lunges at|lashes at|flails at|snaps at|swings at|attacks) you.+!$/;
/** A monster's swing this character dodged: the dodge lines' shared ending (originals role `dodgedYou`). */
const playerDodgeRe = fromOriginals((): RegExp | null => {
  const tail = roleEnding("dodgedYou");
  return tail ? new RegExp(`${formatToRegExp(tail)}$`) : null;
});
const xpGainRe = lineRe("xpGain", "(\\d+)");
const MONSTER_ENTERS_RE = /^(?:An? )?(.+?) (?:sneaks|creeps|oozes|moves|slithers|crawls|walks|shambles|lumbers|flies|floats) into the room/;
// the line's first two conversions are an article and the name: one group (the name as the room lists it), then the direction
const monsterLeavesRe = lineRe("monsterLeaves", "(.+?)", "", "(.+)");
const monsterArrivesRes = fromOriginals(() => roleList("monsterArrives").map((l) => (l ? new RegExp(`^${formatWith(l.trim(), "(.+?)", "", "(.+)")}$`) : null)));
/** A monster's arrival line: its name, and the way it came from ("west", "down", "up"); null for any other line. */
export function monsterArrival(line: string): { name: string; from: string } | null {
  const [side, below, above] = monsterArrivesRes();
  const text = line.trim();
  const m = side?.exec(text);
  if (m) return { name: m[1], from: m[2] };
  const [up, down] = [below?.exec(text), above?.exec(text)];
  return up ? { name: up[1], from: "down" } : down ? { name: down[1], from: "up" } : null;
}
const EXTRA_DAMAGE_RE = /^(.+) burns you for (\d+) damage!$/;
const playerKilledRe = lineRe("killed");
/**
 * A spent life's respawn (engine `playerDeath.ts`: combat's miracle line, suicide's lives line): the character is in its
 * recall room, which vanilla doesn't show (F-068), so the room is unknown until a look (SYS-platform-beta/client-death-save-room).
 */
const respawnedRe = fromOriginals((): RegExp | null => {
  const saved = roleLine("savedMiracle")?.trim();
  const lives = roleLine("livesLeft")?.trim();
  const parts = [saved ? formatToRegExp(saved) : null, lives ? formatWith(lives, "\\d+") : null].filter((x) => x !== null);
  return parts.length ? new RegExp(`^(?:${parts.join("|")})$`) : null;
});
/** One line of game text is a respawn (`respawnedRe`): StreamCore arms the one look after it (client-respawn-auto-look). */
export function respawnedLine(line: string): boolean {
  return respawnedRe()?.test(line.trim()) ?? false;
}
// the game rings the bell after the line (knock_out_user), and the strip leaves it
const playerDropsRe = lineRe2("dropsToGround", (src) => `^${src}\\x07?$`, "(\\w+)");
/** Engine `inviteCommand` (172d): the line the invitee sees. */
/** `_MOVE_USER` (engine move.ts): over 100% encumbered at a move; at the leader's move it also ends the follow. */
const tooHeavyRe = lineRe("tooHeavy");
// SYS-platform-beta/client-matchers-from-server: the condition lines below are the world's text, sent at sign-in
// (../originals.ts; ids and sources in @lazarus/protocol/originalsClient). Undefined / empty until the set arrives.
/** `_MOVE_USER`'s held refusal (ability 74, engine commands/move.ts). */
export const heldLine = (): string | undefined => roleLine("held");
/**
 * A hold's wear-off lines (ability 115 of the spells carrying ability 74; engine world/timedEffects.ts `wearOffText`, printed on
 * expiry and on a freedom or dispel cure alike). A missed line, or a world's own spell, falls back to a time lapse (`HeavyRejoin`).
 */
export const holdEndLines = fromOriginals(() => roleLines("holdEnd"));
const holdUpLines = fromOriginals(() => roleLines("holdUp"));
/** A hold shows among the status lines the game lists now (`GameState.upLines`); null = no list yet. */
export const holdUp = (upLines: readonly string[] | null): boolean | null => upLines && upLines.some((l) => holdUpLines().has(l.trim()));
/** SYS-platform-beta/automation-fear-refusal: the fear refusal and the fear spells' wear-off (`GameState.afraid`). */
const afraidLine = fromOriginals(() => roleLine("afraid")?.trim() || null);
const fearEndLines = fromOriginals(() => roleLines("fearEnd"));
/** Blind's line (`can_see` on ST_BLIND, engine commands/light.ts BLIND_LINE) and its wear-off (ability 115 msg 8534). */
export const blindLine = (): string | undefined => roleLine("blind");
export const seeAgainLine = (): string | undefined => roleLine("seeAgain");
/**
 * Every ability-107 spell's own wear-off (its ability 115 message, line1; automation-cures-beyond-poison-review). Left out:
 * msg 8537 and 161, which other effects share (a missed end still clears on the next room shown, `BlindWatch`'s look).
 */
export const blindEndLines = fromOriginals(() => new Set([...roleLines("seeAgain"), ...roleLines("blindEnd")]));
/**
 * SYS-platform-beta/automation-cannot-act-hold: `_CHECK_CONFUSION`'s refusals (engine player/confusion.ts, F-156). Ability 71
 * eats the typed command and prints its ability 101 message's line1, or the DLL default with no message row. The room's line2
 * names the player and is never ours.
 */
export const cannotActLines = fromOriginals(() => roleLines("cannotAct"));
/** The ability-71 spells' wear-off lines (ability 115, line1). */
export const canActLines = fromOriginals(() => roleLines("canAct"));
const invitedRe = lineRe("invited", "(\\w+)", ".+?");
const restingRe = lineRe("resting");
/** The prompt's tag for `role` (its world's words, trimmed), or undefined while not sent. */
const promptTag = (role: "restingTag" | "meditatingTag") => fromOriginals(() => roleLine(role)?.trim() || undefined);
const restingTag = promptTag("restingTag");
const meditatingRe = lineRe("meditating");
const meditatingTag = promptTag("meditatingTag");
/** Whether the prompt line carries the tag (the tag sits inside the prompt's brackets). */
const hasTag = (line: string, tag: () => string | undefined): boolean => {
  const t = tag();
  return t !== undefined && line.includes(t);
};

// ─── Enemy Condition ───
/**
 * LOOK at a monster ends with its health line (engine commands/look.ts `getMonsterHealthText`, seven tiers by HP percent:
 * 100 / 85 / 70 / 50 / 30 / 20 / below). SYS-platform-beta/client-enemy-condition-matcher-dead; the line and its tiers come from
 * the login set (../woundTiers.ts, client-originals-wound-tiers). The line names no monster, so it is read only in combat, as
 * the foe's condition: the tier word (shown), its rank (the spell stop) and the bar width of its band.
 */

// ─── Pickup ───
/** The character's own DROP (engine `commands/drop.ts`: the dropped-item and dropped-coins lines). */
const ownDropRe = lineRe("ownDrop", "(.+)");
// the coin pickup's "<amount> <currency>" is one group: the line up to its first conversion, then the rest
const pickedUpRe = fromOriginals((): RegExp | null => {
  const l = roleLine("pickedUp");
  const at = l?.indexOf("%") ?? -1;
  return l && at > 0 ? new RegExp(`^${formatToRegExp(l.slice(0, at))}(.+)$`) : null;
});
/**
 * SYS-platform-beta/session-wealth-not-counting: SHARE as a receiver and as the sharer read it. GIVE's lines for the four fixed
 * currencies have the same shape but a bare metal word ("5 copper"), so only the full coin name (`coinEntry`) is a share.
 */
const sharedToYouRe = lineRe("sharedToYou", "(\\S+)", "(\\d+)", "(.+)");
const youSharedRe = lineRe("youShared", "(\\S+)", "(\\d+)", "(.+)");
/** GET's own line (role `took`): the item taken; null while the role is not sent. */
const tookRe = lineRe("took", "(.+)");
/**
 * SYS-platform-beta/nav-pickup-stale-coins: another player's GET, as the room hears it (engine `commands/get.ts`,
 * `_TELL_ROOM` level 20, heard at SET MESSAGES HIGH, the default; oracle `aplusBatch6.oracle.test.ts`): the picks-up-some-coins line (no count) or the picks-up-an-item line. Group 1 is the given name.
 */
const otherPicksUpRe = lineRe("otherPicksUp", "([A-Z][A-Za-z]*)", "(.+)");
const otherPicksUpSomeRe = lineRe("otherPicksUpSome", "([A-Z][A-Za-z]*)", "(.+)");
/** A coin GET's refusal names the currency: the not-here lines /, one with an any-word and one with a count (get.ts). */
const coinNoMatchRes = fromOriginals(() => {
  const [amount, any] = roleList("coinNoMatch").map((l) => l?.trim());
  return {
    amount: amount ? new RegExp(`^${formatWith(amount, "(\\d+)", "(.+)")}$`) : null,
    any: any ? new RegExp(`^${formatWith(any, "(.+)")}$`) : null,
  };
});
/** A coin GET's refusal: the amount asked for (undefined for the "any" form) and the currency name, or null. */
function coinNoMatch(line: string): { count: string | undefined; name: string } | null {
  const re = coinNoMatchRes();
  const a = re.amount?.exec(line);
  if (a) return { count: a[1], name: a[2]! };
  const b = re.any?.exec(line);
  return b ? { count: undefined, name: b[1]! } : null;
}
/**
 * The shop's quote to this character (SYS-platform-beta/loop-yield-loot-value): APPRAISE (the would-get quote) and SELL (the sold line) (engine `commands/shop.ts`, DLL; the price is always in copper, the
 * currency name as the sysop set it). The loop row values looted items at it.
 */
const appraiseRe = lineRe("appraise", "(\\d+)", ".+?", "(.+)");
/** SELL's own line (role `sold`): the item, the copper price, then the currency name. */
const soldRe = lineRe("sold", "(.+)", "(\\d+)", ".+?");
const noBackstabRe = lineRe("noBackstab");
/** SYS-platform-beta/client-backstab-weapon-swap: the weapon in hand (`commands/equip.ts` `_READY_WEAPON`). */
const holdingRe = lineRe("holding", "(.+)");
const noWeaponRe = lineRe("noWeapon");
const shieldBlockRe = lineRe("shieldBlock", "(.+)");
/** client-buffs: a cast that fizzled (`commands/castItemTarget.ts`, and every cast path's fail line). */
const castFailRe = lineRe("castFail", "(.+)");

/** The round lock's refusal (`commands/cast.ts`; invoke has its own). */
/** The cast gate (after user_can_use_spell): the lead only for the level gate, bare for magery or alignment. */
const castRefusedRe = fromOriginals((): RegExp | null => {
  const lead = roleLine("castPower");
  const l = roleLine("castRefused")?.trim();
  return l ? new RegExp(`^${lead ? `(?:${formatToRegExp(lead)})?` : ""}${formatToRegExp(l)}$`) : null;
});
/** REST refused while poisoned (engine `commands/rest.ts`). */
const tooSickRe = lineRe("tooSick");
/** The slow tick's poison damage line (engine `world/playerTicks.ts` poisonTickText; originals role `ill`). */
// automation-item-use: `use` replies (engine commands/consume.ts cmdUse; castNoTarget).
const itemEmptyRe = lineRe("itemEmpty", "(.+)");
const itemMissingRe = lineRe("itemMissing", "(.+)");
const useRefusedRe = fromOriginals((): RegExp | null => {
  const lines = [...roleLines("useRefused")].map((l) => formatToRegExp(l.trim()));
  return lines.length ? new RegExp(`^(?:${lines.join("|")})$`) : null;
});
/** `train stats` with a stat-altering spell up (engine commands/train.ts). */
// The line's two sentences may be spaced differently once trimmed: any run of spaces between them.
const statsAlteredRe = lineRe2("statsAltered", (src) => `^${src.replace(/ +/g, "\\s+")}$`);
/**
 * GET's answers when no takeable room item matched the line (`commands/get.ts`; DLL `cmd_get`, after
 * `remove_item_from_room` skips a non-gettable item): the coin path's syntax line for 2+ words, the not-here line for one.
 */
// Coins: the not-here lines / with a count or an any-word (engine commands/get.ts, no trailing here; s363 live).
const getNoMatchRe = fromOriginals((): RegExp | null => {
  const [bare, withAmount, item] = roleList("getNoMatch").map((l) => l?.trim());
  const parts = [bare ? formatToRegExp(bare) : null, withAmount ? formatWith(withAmount, "\\d+") : null, item ? formatWith(item, ".+") : null].filter((x) => x !== null);
  return parts.length ? new RegExp(`^(?:${parts.join("|")})$`) : null;
});
/** One of GET's no-match answers (the item, the syntax echo or a coin pile short). */
function getNoMatch(line: string): boolean {
  return (getNoMatchRe()?.test(line) ?? false) || coinNoMatch(line) !== null;
}
/** GET's carry refusal (no free slot or over the weight; engine commands/get.ts). */
const carryRefusedRe = lineRe("carryRefused");
/** `_CAN_SEE`'s too-dark refusal (engine `commands/look.ts` displayRoom); the too-bright is not it. */
const tooDarkRe = fromOriginals((): RegExp | null => {
  const l = roleLine("tooDark")?.trim();
  const words = wordsSrc("darkWords");
  return l && words ? new RegExp(`^${formatWith(l, words)}$`) : null;
});
const castLockRe = fromOriginals((): RegExp | null => {
  const l = roleLine("castLocked")?.trim();
  const words = wordsSrc("castLockWords");
  return l && words ? new RegExp(`^${formatWith(l, words)}$`) : null;
});
/**
 * The player's own attack lines (`combat/narration.ts` formatPlayerAttack): a hit or crit ends with the damage tail, a miss is the plain-miss line, a glance is /, a dodge is. Other "You...!" lines a fight can print are left out by their first word.
 */
const ownSwingRe = fromOriginals((): RegExp => {
  // The generic "You {verb} {monster}!" miss is code, not game text; the glance and dodge lines come from the login set.
  const alts = [String.raw`You (?!have |are |cannot |can't |may |make |hear |notice |gain |feel |don't |must )\S.*!`];
  for (const role of ["ownGlance", "ownDodged"] as const) {
    const l = roleLine(role)?.trim();
    if (l) alts.push(formatToRegExp(l));
  }
  return new RegExp(`^(?:${alts.join("|")})$`);
});
/** The `i` slot labels of a weapon in hand (`commands/inventory.ts`). */
const WEAPON_SLOTS = new Set(["Weapon Hand", "Two handed"]);

// ─── Experience ───
// the format's conversions are its colour codes (gone from the line the client reads) around the five numbers (engine commands/exp.ts)
const expLineRe = lineRe("expLine", "", "", "(\\d+)", "", "", "(\\d+)", "", "", "(\\d+)", "(\\d+)", "(\\d+)");

// ─── Stats ───
// The `st` screen rows (engine commands/status.ts `_SHOW_STATUS`), each read by its world's format: every conversion is a group,
// in the format's order (colour codes first, gone from the line the client reads; a stat's off-base mark is one of them).
// A row's fields are its groups by place: the same in every world, whose lines keep vanilla's conversions.
/** Name, lives/CP: the name is group 3 (`%-29.29s`). */
const statNameRe = lineRe("statName");
/** Race, exp, perception: race group 3 (`%-11.11s`), exp group 6 (`%-15.15s`). */
const statRaceRe = lineRe("statRace");
/** Class, level, stealth: class group 3, level group 6. */
const statClassRe = lineRe("statClass");
/** Hits, armour, thievery: hits groups 3 and 4. */
const statHitsRe = lineRe("statHits");
/** Strength, agility, tracking: agility group 6 (its mark is group 5). */
const statStrengthRe = lineRe("statStrength");
/** The stat screen's strength-and-agility row's current Agility, or null (not that row, or the role not sent). */
export function statAgility(line: string): number | null {
  const m = statStrengthRe()?.exec(line.trim());
  return m ? parseInt(m[6]!) : null;
}

// ─── Who ───
/** `who`'s title line (role `whoTitle`), the list's start. */
const whoHeaderRe = lineRe2("whoTitle", (src) => `^\\s*${src}\\s*$`);
/** The who rule by shape: a run of = (vanilla) or - (the example world). */
const WHO_SEPARATOR_RE = /^\s*(?:=+|-+)\s*$/;
const WHO_ENTRY_RE = /^\s*(.+?)\s{2,}-\s{2,}(.+?)\s*$/;
/** `who`'s reputation words (role `whoWords`: engine `commands/who.ts`'s legal-level table and the lawful word), ahead of a name. */
const whoWordRe = fromOriginals((): RegExp | null => {
  const words = wordsSrc("whoWords");
  return words ? new RegExp(`^(${words})\\s+(\\S.*)$`) : null;
});

// ─── Inventory ───
const inventoryStartRe = lineRe2("carrying", (src) => `^${src}\\s+(.*)$`);
/** The inventory's coin total (role `wealth`): the copper count and the currency name (colour codes first). */
const wealthRe = lineRe("wealth", "", "", "(.+?)", "(.+)");
/** The inventory's empty-pack word (role `emptyPack`), trimmed. */
const emptyPack = fromOriginals(() => roleLine("emptyPack")?.trim() || undefined);
/** `bankbook` in a bank: the on-deposit line (a copper count and a bracketed gold figure) (engine `commands/bank.ts` bankBalanceText). */
const depositRe = fromOriginals((): RegExp | null => {
  const head = /^[^%]*%s /.exec(roleLine("deposit") ?? "")?.[0];
  return head ? new RegExp(`^${formatWith(head, "(\\d+)")}`) : null;
});
// colour codes are the format's first, second, fifth and last conversions (engine commands/inventory.ts)
const encumbranceRe = lineRe("encumbrance", "", "", "(\\d+)", "(\\d+)", "", "(\\w+)", "(\\d+)", "");
const noKeysRe = lineRe2("noKeys", (src) => `^${src}\\.$`);
/** The key ring (engine `commands/items.ts` keysLine, `_DISPLAY_USERS_KEYS`): "N names" for a stack, ". " at the end. */
const keysRe = lineRe2("keysHeader", (src) => `^${src}\\s*(.*)$`);

// ─── Currency conversion (to gold) ───
/** Gold per coin: 1 gold = 10 silver = 100 copper (engine `commands/currency.ts` MULTIPLIERS). */
const GOLD_MULTIPLIER: Record<Denomination, number> = {
  copper: 0.01,
  silver: 0.1,
  gold: 1,
  platinum: 100,
  runic: 10_000,
};

/**
 * Adds `delta` coins of one type to the ground list, as one pile per type: the floor holds one count per
 * currency (a drop adds to it: 17 coins dropped on 23 make 40), and the notice line prints it that way.
 * A pile that reaches 0 is removed. Names come from `currency.ts` (the fifth is the server's USRCURNM name).
 */
export function addGroundCoins(items: readonly string[], amount: number, denomination: Denomination): string[] {
  const out = [...items];
  const i = out.findIndex((item) => coinEntry(item)?.key === denomination);
  const total = (i === -1 ? 0 : coinEntry(out[i])!.count) + amount;
  const entry = `${total} ${coinName(total, denomination)}`;
  if (i === -1) {
    if (total > 0) out.push(entry);
  } else if (total > 0) out[i] = entry;
  else out.splice(i, 1);
  return out;
}

/** The ground list without its pile of one currency. */
export function withoutCoins(items: readonly string[], denomination: Denomination): string[] {
  return items.filter((item) => coinEntry(item)?.key !== denomination);
}

/** The ground list after one item lands: a same-named entry stacks ("club" -> "2 club", as `look` lists it), else a new one. */
export function addOneToGround(items: readonly string[], name: string): string[] {
  const out = [...items];
  const idx = out.findIndex((item) => !coinEntry(item) && groundEntry(item).name.toLowerCase() === name.toLowerCase());
  if (idx === -1) out.push(name);
  else out[idx] = `${groundEntry(out[idx]).count + 1} ${groundEntry(out[idx]).name}`;
  return out;
}

/**
 * The ground list after one item is taken: a counted stack (item 119, `commands/look.ts` F-002) loses one,
 * a single entry goes. An exact name first, then the old loose match.
 */
export function takeOneFromGround(items: readonly string[], name: string): string[] {
  const out = [...items];
  const taken = name.toLowerCase();
  let idx = out.findIndex((item) => groundEntry(item).name.toLowerCase() === taken);
  if (idx === -1) {
    idx = out.findIndex((item) => {
      const lower = item.toLowerCase();
      return lower === taken || taken.includes(lower) || lower.includes(taken);
    });
  }
  if (idx === -1) return out;
  const { name: n, count } = groundEntry(out[idx]);
  if (count > 2) out[idx] = `${count - 1} ${n}`;
  else if (count === 2) out[idx] = n;
  else out.splice(idx, 1);
  return out;
}

function toGold(amount: number, denomination: Denomination): number {
  return amount * GOLD_MULTIPLIER[denomination];
}

/**
 * The session's coin tallies after `count` coins came in (a pickup, a share received) or went out (negative: the part of a pickup
 * shared with the party). Never below zero: sharing coins held from before the session is no loss of the session's gain.
 */
function coinGain(state: GameState, count: number, key: Denomination): Partial<GameState> {
  const event: TimestampedEvent = { time: gameNow(), gold: toGold(count, key) };
  return {
    sessionGoldGain: Math.max(0, state.sessionGoldGain + event.gold!),
    sessionEvents: pruneEvents([...state.sessionEvents, event]),
    sessionCopper: Math.max(0, state.sessionCopper + copperValue(count, key)),
  };
}

/**
 * A SHARE line's effect on the coin tallies, or null when the line is not one. The fifth currency's GIVE prints the very same line,
 * so those coins count only between party members.
 */
function shareGain(line: string, state: GameState): Partial<GameState> | null {
  const got = sharedToYouRe()?.exec(line);
  const m = got ?? youSharedRe()?.exec(line);
  const coins = m ? coinEntry(`${m[2]} ${m[3]}`) : null;
  if (!m || !coins) return null;
  const who = m[1].toLowerCase();
  if (coins.key === "runic" && !state.party?.members.some((x) => !x.invited && givenName(x.name).toLowerCase() === who)) return null;
  return coins.count > 0 ? coinGain(state, got ? coins.count : -coins.count, coins.key) : null;
}

/** An item pickup ("4 star gems", "club") added to the session's loot tally by lower-case name. */
function addLoot(loot: Readonly<Record<string, number>>, entry: string): Record<string, number> {
  const { name, count } = groundEntry(entry.trim().replace(/\.$/, ""));
  const key = name.toLowerCase();
  return { ...loot, [key]: (loot[key] ?? 0) + count };
}

function pruneEvents(events: TimestampedEvent[]): TimestampedEvent[] {
  const cutoff = gameNow() - RATE_WINDOW_MS;
  return events.filter((e) => e.time >= cutoff);
}

/**
 * The Pack's wealth from the engine's `purse` message, worded as `i` prints it: the whole purse as one copper count
 * (engine `commands/inventory.ts`, the wealth line, a copper count of 100000 for 10 platinum). Null for a malformed message.
 */
/**
 * What a sneak line tells a player about sneaking (`commands/sneak.ts`, `commands/move.ts`; originals roles `sneak*`): the
 * attempt alone reads as on (a total failure prints the same: the next move shows it), the near miss and the refusal as
 * off, a move made sneaking as on, and the noise line (that hop failed, which clears it) as off. Null for any other line.
 */
export function sneakLine(line: string): { sneaking: boolean; blocked?: true; moved?: true } | null {
  const t = line.trim();
  const attempt = roleLine("sneakAttempt");
  if (attempt === undefined) return null;
  if (t === attempt) return { sneaking: true };
  const failed = roleLine("sneakFailed");
  if (failed !== undefined && t.startsWith(attempt + failed)) return { sneaking: false };
  if (t === roleLine("sneakRefused")) return { sneaking: false, blocked: true };
  if (t === roleLine("sneaking")) return { sneaking: true, moved: true };
  if (t === roleLine("sneakNoise")) return { sneaking: false };
  return null;
}

/**
 * What a line says about this character's quit (originals roles `quit*`, `downed`): the meditation starting, one of its
 * "..." beats, an attack interrupting it (which can follow the beats on the same line) or the HP < 1 refusal. Null for any
 * other line.
 */
export function quitLine(line: string): { quit: QuitState } | { beat: true } | { downed: true } | null {
  const t = line.trim();
  // The downed gate answers a typed quit (and any other command) before `_CMD_QUIT` runs (engine `commands/downedGate.ts`,
  // ): it is the quit's refusal only when it answers a quit, which the caller knows.
  if (t === roleLine("downed")) return { downed: true };
  if (t === roleLine("quitMeditating")) return { quit: "meditating" };
  const interrupted = roleLine("quitInterrupted");
  if (interrupted !== undefined && t.endsWith(interrupted)) return { quit: "interrupted" };
  if (t === roleLine("quitRefused")) return { quit: "refused" };
  if (/^\.+$/.test(t)) return { beat: true };
  return null;
}

type Purse = { copper?: unknown; silver?: unknown; gold?: unknown; platinum?: unknown; runic?: unknown };

/** The purse push's coins in copper, or null when it isn't a purse. */
export function purseCopper(msg: Purse): number | null {
  const coins = [msg.copper, msg.silver, msg.gold, msg.platinum, msg.runic];
  if (!coins.every((n) => Number.isInteger(n) && (n as number) >= 0)) return null;
  const [c, s, g, p, r] = coins as number[];
  return c + s * 10 + g * 100 + p * 10_000 + r * 1_000_000;
}

export function wealthLine(msg: Purse): string | null {
  const total = purseCopper(msg);
  if (total === null) return null;
  const name = coinName(total, "copper");
  return name ? `${total} ${name}` : null;
}

export function parseWealthToGold(wealth: string): number {
  let total = 0;
  const parts = wealth.split(",");
  for (const part of parts) {
    const coin = coinPrefix(part);
    if (coin) total += toGold(coin.count, coin.key);
  }
  return total;
}

/**
 * The line parser's own state (room detection, the `i` listing, the who list). One per character stream: several
 * characters in one tab (companions) each keep their own, or one's room lines blank another's exits
 * (SYS-platform-beta/companions-switch-exits-blank).
 */
export interface LineParser {
  expectingRoom: boolean;
  lastCommandWasMovement: boolean;
  candidateRoomName: string;
  roomDetectionActive: boolean;
  parsingInventory: boolean;
  inventoryBuffer: string;
  /** Inside the key-ring line, which the host may wrap onto more lines before Wealth. */
  parsingKeys: boolean;
  keysBuffer: string;
  parsingWho: boolean;
  whoBuffer: PlayerOnline[];
  /** The last command was `look <something>`: a too-dark line answering it is another room's (automation-light-late-recast). */
  lookingAway: boolean;
  /** The monster a look reply is about: its header line, the bare name (engine look.ts `displayMonsterDesc`), seen last
   *  (SYS-platform-beta/client-enemy-condition-look-attribution). The condition line names no one; this does. */
  lookedAt: string | null;
  /** The number of the bare Enter that armed the room parse (automation-ground-refresh-enter), or null: the answer's end with no
   *  display disarms it (`answerDone`), since short of a FULL status line the Enter shows only the prompt (party-pickup-kill-enter-parse). */
  enterLine: number | null;
}

export function createLineParser(): LineParser {
  return {
    expectingRoom: false, lastCommandWasMovement: false, candidateRoomName: "", roomDetectionActive: false,
    parsingInventory: false, inventoryBuffer: "", parsingKeys: false, keysBuffer: "", parsingWho: false, whoBuffer: [],
    lookingAway: false, lookedAt: null, enterLine: null,
  };
}

/** The parser for callers with a single stream (tests). */
const sharedParser = createLineParser();

const MOVEMENT_COMMANDS = new Set([
  "n", "s", "e", "w", "u", "d",
  "ne", "nw", "se", "sw",
  "north", "south", "east", "west", "up", "down",
  "northeast", "northwest", "southeast", "southwest",
]);

const ROOM_TRIGGER_COMMANDS = new Set([
  ...MOVEMENT_COMMANDS,
  "l", "look",
]);

function looksLikeRoomName(line: string): boolean {
  // Room names don't end with ! (action messages do)
  if (line.endsWith("!")) return false;
  // Room names don't start with "The " (combat messages do)
  if (line.startsWith("The ")) return false;
  // Room names don't start with "You " (player action feedback)
  if (line.startsWith("You ")) return false;
  // Room names don't start with "A " or "An " (monster enters)
  if (/^An? /.test(line)) return false;
  // Room names don't contain "you" (combat/action messages reference the player)
  if (/\byou\b/i.test(line)) return false;
  // Room names don't start with *  (system messages like *Combat Off*)
  if (line.startsWith("*")) return false;
  // Room names are typically short (under ~60 chars)
  if (line.length > 60) return false;
  return true;
}

/** `line`: the command's number on the connection; 0 when the caller has none (any `done` then answers it). */
export function notifyCommand(command: string, p: LineParser = sharedParser, line = 0): void {
  const cmd = command.trim().toLowerCase();
  p.lookingAway = /^(?:l|look)\s+\S/.test(cmd);
  const wasEnter = p.enterLine !== null;
  p.enterLine = null;
  if (ROOM_TRIGGER_COMMANDS.has(cmd)) {
    p.lastCommandWasMovement = true;
    p.expectingRoom = true;
  } else if (cmd === "") {
    // The bare Enter after a kill redraws the room under a FULL status line (automation-ground-refresh-enter): its display is the
    // floor the pickups read, for a member that was not the killer too (party-pickup-kill-enter-parse).
    p.lastCommandWasMovement = false;
    p.expectingRoom = true;
    p.enterLine = line;
  } else {
    p.lastCommandWasMovement = false;
    if (wasEnter && !p.roomDetectionActive) p.expectingRoom = false;
  }
}

/**
 * The server finished the lines up to number `finished` (`done`); an earlier line's end says nothing of the Enter. A bare Enter that showed no room by then showed the prompt alone. The prompt itself is
 * no sign of it: a regeneration's prompt can come between the Enter and its display, and the floor then went unread.
 */
export function answerDone(p: LineParser, finished: number): void {
  if (p.enterLine === null || finished < p.enterLine) return;
  p.enterLine = null;
  if (!p.roomDetectionActive) p.expectingRoom = false;
}

/**
 * A line that hurt the player: "... you/your ... for N damage!" (not the player's own "You ..." line). A monster's hit line is
 * its data message's text 1 (`formatMonsterAttack`): 354 of the 627 in the data use a verb `MOB_HIT_RE` lacks (a pounding verb, a thrusting one), and some end in a full stop (offline-dark-room-unseen-hits).
 */
const HURT_YOU_RE = /\byour?\b.* for (\d+) damage[!.]$/i;

/**
 * Who struck a blow that hurt the player (SYS-platform-beta/offline-killer-line): the room occupant (monster or player) named
 * earliest in the line, with the line's own words up to the name's end (a monster name with its article); null when it isn't a blow on the
 * player or no occupant is named. A monster's hit line is its data message's free text (`formatMonsterAttack`), so no fixed
 * verb list can parse it; the names come from the engine's `occupants` push (else the "Also here:" fallback).
 */
/**
 * A monster's blow on the player raises its hardest hit (`GameState.hardestHits`): keyed by the room list's name, so a
 * runner finds it from the hostile list. A player's blow (not in the monster list) and an unnamed one change nothing.
 */
function hardest(state: GameState, by: string | null, damage: number): Partial<GameState> {
  if (!by) return {};
  const name = by.replace(/^(?:the|an?)\s+/i, "").toLowerCase();
  const monsters = (state.occupants?.monsters ?? state.monstersInRoom).map((m) => m.toLowerCase());
  if (!monsters.includes(name) || (state.hardestHits[name] ?? 0) >= damage) return {};
  return { hardestHits: { ...state.hardestHits, [name]: damage } };
}

export function hitBy(line: string, state: GameState): string | null {
  if (/^you\b/i.test(line) || !HURT_YOU_RE.test(line)) return null;
  return namedFirst(line, [...(state.occupants?.monsters ?? state.monstersInRoom), ...(state.occupants?.players ?? [])]);
}

/**
 * A monster's line at the player naming an attacker no list here shows (SYS-platform-beta/autocombat-rest-under-unseen-attack:
 * a dark room lists no monsters, yet a lunge line names it). The name runs to the first word after it
 * that ends in "s" (the verb: lunges, darts, bites); a two-word name whose second word ends in "s" comes back as its first word,
 * which ATTACK still finds (`cmd_any_attack`, matches the start of a name and has no light check).
 * The words between are the ones the data's blow lines put before the verb (how the blow was struck), listed because a name can
 * end like one ("white jelly"): SYS-platform-beta/nav-attack-line-after-kill.
 */
const UNSEEN_BLOW_RE = /^The ((?:[a-z'-]+ )*?[a-z'-]+)(?: (?:all-out|savagely|critically|brutally|viciously|fiercely|surprise))? [a-z]+s\b.*\byou\b.*[!.]$/i;
/** The long room description's paragraph: exactly four spaces, then its text (see processLine). */
const ROOM_DESC_RE = /^\r? {4}(?! )/;
export function unseenBlow(line: string, state: GameState): { unseenAttacker: string; unseenBlows: number } | null {
  const m = line.match(UNSEEN_BLOW_RE);
  if (!m) return null;
  const name = m[1].toLowerCase();
  const seen = [...(state.occupants?.monsters ?? state.monstersInRoom), ...(state.occupants?.players ?? [])];
  if (seen.some((n) => n.trim().toLowerCase().includes(name) || name.includes(n.trim().toLowerCase()))) return null;
  return { unseenAttacker: name, unseenBlows: state.unseenBlows + 1 };
}

/**
 * A listed monster's blow at the player, hit or not (SYS-platform-beta/autocombat-fight-back-below-run: a monster striking
 * you has started its fight, so auto-combat answers it even below the run mark): the monster's list entry, named earliest
 * before the line's "you". Null for any other line, or one naming no listed monster (that is `unseenBlow`'s).
 */
export function blowFrom(line: string, state: GameState): { strikes: number; struckBy: string } | null {
  if (/^you\b/i.test(line) || !((playerDodgeRe()?.test(line) ?? false) || HURT_YOU_RE.test(line) || UNSEEN_BLOW_RE.test(line))) return null;
  const monsters = state.occupants?.monsters ?? state.monstersInRoom;
  const named = namedFirst(line, monsters)?.toLowerCase();
  if (!named) return null;
  const ends = monsters.filter((n) => n.trim() && named.endsWith(n.trim().toLowerCase()));
  const entry = ends.sort((a, b) => b.trim().length - a.trim().length)[0];
  return entry ? { strikes: state.strikes + 1, struckBy: entry } : null;
}

/** The occupant of `names` named earliest in `line` before its first "you" (anywhere when it has none), as the line words it. */
function namedFirst(line: string, names: readonly string[]): string | null {
  const lower = line.toLowerCase();
  const you = lower.search(/\byour?\b/);
  let best: { at: number; end: number } | null = null;
  for (const n of names) {
    const name = n.trim().toLowerCase();
    if (!name) continue;
    const m = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).exec(lower);
    if (!m || (you >= 0 && m.index >= you)) continue;
    const end = m.index + name.length;
    if (!best || m.index < best.at || (m.index === best.at && end > best.end)) best = { at: m.index, end };
  }
  return best ? line.slice(0, best.end) : null;
}

/** The victim's lines of a player's attack (engine `pvpRound.ts`: the engage, a hit, a deflect, a dodge); `$1` is the name. */
const playerAttackRes = fromOriginals((): RegExp[] =>
  [
    lineRe("attackedYou", "(\\S+)")(),
    /^(\S+) .+ you for \d+ damage!$/,
    lineRe("attackDeflected", "(\\S+)", ".+")(),
    lineRe("attackDodged", "(\\S+)", ".+", ".+", ".+")(),
  ].filter((re): re is RegExp => re !== null),
);

/**
 * A player in the room attacked the player (SYS-platform-beta/offline-pvp-response): the attacker's name as the room lists
 * it, or null. Only the attack lines count, so an emote or a gift naming the player is never read as an attack.
 */
export function playerAttacker(line: string, state: GameState): string | null {
  const players = state.occupants?.players ?? [];
  if (players.length === 0) return null;
  for (const re of playerAttackRes()) {
    const m = re.exec(line);
    if (!m) continue;
    const name = players.map((p) => p.replace(/\*$/, "")).find((p) => p.toLowerCase() === m[1].toLowerCase());
    if (name) return name;
  }
  return null;
}

/** The own-hit line's verb-to-target span and damage, or null (not an own hit, or the role not sent). */
function ownHitPhrase(line: string): { phrase: string; damage: number } | null {
  const m = ownHitRe()?.exec(line);
  if (!m?.indices?.[1] || !m.indices[2]) return null;
  return { phrase: line.slice(m.indices[1][0], m.indices[2][1]), damage: parseInt(m[3]!) };
}

/**
 * The room monster that `words` name: the one they are, else the longest one they end with, else null. A spell's hit line
 * leaves the spell's own words before the name, where a weapon's leaves only the verb (SYS-platform-beta/client-combat-target-spell-words).
 */
function roomMonsterIn(words: string, state: GameState): string | null {
  const t = words.toLowerCase();
  if (!t) return null;
  const names = state.occupants?.monsters ?? state.monstersInRoom;
  return names.find((n) => t === n.toLowerCase())
    ?? [...names].sort((a, b) => b.length - a.length).find((n) => t.endsWith(` ${n.toLowerCase()}`)) ?? null;
}

export function processLine(line: string, state: GameState, p: LineParser = sharedParser): Partial<GameState> | null {
  const trimmed = line.trim();
  if (trimmed.length === 0) return null;

  // Detect typed room-trigger commands from echo
  const lowerTrimmed = trimmed.toLowerCase();
  if (ROOM_TRIGGER_COMMANDS.has(lowerTrimmed)) {
    p.lastCommandWasMovement = true;
    p.expectingRoom = true;
    return null;
  }
  // A follower's move (SYS-platform-beta/party-member-item-pickups): no command of its own armed the room parse, so the
  // display after this line (its ground, occupants and exits) was dropped. With Follow Blind no display comes: the floor
  // seen before is not this room's, so it is cleared here.
  const followMatch = followMoveRe()?.exec(trimmed);
  if (followMatch) {
    p.lastCommandWasMovement = true;
    p.expectingRoom = true;
    p.roomDetectionActive = false;
    p.candidateRoomName = "";
    // automation-party-vanish: the way this follow came in (the line's direction word), so a follower left alone knows the way back.
    const followMoves = { n: state.followMoves.n + 1, dir: followMatch[1].trim().toLowerCase() };
    return state.itemsOnGround.length > 0 ? { itemsOnGround: [], followMoves } : { followMoves };
  }

  // ─── Inventory multi-line accumulation ───
  if (p.parsingInventory) {
    // Wealth line signals end of inventory items
    const wealthMatch = wealthRe()?.exec(trimmed);
    if (wealthMatch) {
      const wealth = `${wealthMatch[1]} ${wealthMatch[2]}`;
      const snapshots = [...state.sessionWealthSnapshots, parseWealthToGold(wealth)];
      return { ...endInventory(state, p), wealth, sessionWealthSnapshots: snapshots };
    }
    if (noKeysRe()?.test(trimmed)) return null;
    const keysMatch = keysRe()?.exec(trimmed);
    if (keysMatch) {
      p.parsingKeys = true;
      p.keysBuffer = keysMatch[1];
      return null;
    }
    // Prompt ends inventory parsing if we haven't seen Wealth yet
    if (PROMPT_RE.test(trimmed)) return endInventory(state, p);
    // Otherwise accumulate
    if (p.parsingKeys) p.keysBuffer += " " + trimmed;
    else p.inventoryBuffer += " " + trimmed;
    return null;
  }

  // ─── Encumbrance: the `i` line after Wealth, which already ended the item list (engine `commands/inventory.ts`). Read
  // here, outside the item list, or it fell through to the room-name guess (SYS-platform-beta/companions-card-room-encumbrance).
  // party-toll-funds-partial-bank: the balance a `bankbook` printed; `count` tells a fresh reading from an old one.
  const depositMatch = depositRe()?.exec(trimmed);
  if (depositMatch) return { bankDeposit: { copper: parseInt(depositMatch[1]), count: (state.bankDeposit?.count ?? 0) + 1 } };

  const encMatch = encumbranceRe()?.exec(trimmed);
  if (encMatch) {
    const encumbrance: Encumbrance = {
      current: parseInt(encMatch[1]),
      max: parseInt(encMatch[2]),
      label: encMatch[3],
      percent: parseInt(encMatch[4]),
    };
    return { encumbrance };
  }

  // ─── Who list multi-line accumulation ───
  if (p.parsingWho) {
    if (WHO_SEPARATOR_RE.test(trimmed)) {
      return null;
    }
    const whoEntry = trimmed.match(WHO_ENTRY_RE);
    if (whoEntry) {
      // The alignment word leads the name column ("Seedy Hclrtmp Oak", engine `commands/who.ts`); kept apart, as the push has it.
      const lead = whoWordRe()?.exec(whoEntry[1]);
      // The typed text marks a server-played character " (bot)" after the name (game text, left as printed); the panel wants the
      // clean name and the flag, as the push has them.
      const raw = lead ? lead[2] : whoEntry[1];
      const isBot = / \(bot\)$/.test(raw);
      const name = isBot ? raw.slice(0, -" (bot)".length) : raw;
      p.whoBuffer.push({ name, title: whoEntry[2], word: lead ? lead[1] : "", ...(isBot ? { bot: true as const } : {}) });
      return null;
    }
    if (PROMPT_RE.test(trimmed)) {
      const players = p.whoBuffer;
      p.parsingWho = false;
      p.whoBuffer = [];
      const hp = parseInt(trimmed.match(PROMPT_RE)![1]);
      const updates: Partial<GameState> = { playersOnline: players, hp };
      if (hp > state.maxHp) updates.maxHp = hp;
      return updates;
    }
    return null;
  }

  // ─── Who header ───
  if (whoHeaderRe()?.test(trimmed)) {
    p.parsingWho = true;
    p.whoBuffer = [];
    return null;
  }

  // ─── Inventory start ───
  const invStart = inventoryStartRe()?.exec(trimmed);
  if (invStart) {
    p.parsingInventory = true;
    p.inventoryBuffer = invStart[1];
    p.parsingKeys = false;
    p.keysBuffer = "";
    return null;
  }

  // ─── Resting message ───
  if (restingRe()?.test(trimmed)) {
    return { resting: true };
  }
  if (meditatingRe()?.test(trimmed)) {
    return { meditating: true };
  }

  // ─── Prompt ───
  const promptMatch = trimmed.match(PROMPT_RE);
  if (promptMatch) {
    const hp = parseInt(promptMatch[1]);
    const ma = promptMatch[3] ? parseInt(promptMatch[3]) : state.ma;
    const resting = hasTag(trimmed, restingTag);
    const updates: Partial<GameState> = {
      hp, resting, meditating: hasTag(trimmed, meditatingTag), unreadBlowBy: "", promptHp: hp,
      promptDamage: state.sessionDamageTaken,
    };
    // HP lost past the damage counted since the last prompt, after a monster's line no matcher could read: that line's blow
    // (SYS-platform-beta/client-hit-lines-unreadable). Regen between prompts only makes the drop look smaller.
    const unseen = state.promptHp === null ? 0 : state.promptHp - hp - (state.sessionDamageTaken - state.promptDamage);
    if (state.unreadBlowBy && unseen > 0) {
      updates.sessionHitsTaken = state.sessionHitsTaken + 1;
      updates.sessionDamageTaken = updates.promptDamage = state.sessionDamageTaken + unseen;
      updates.lastHitBy = state.unreadBlowBy;
    }
    if (hp > state.maxHp) updates.maxHp = hp;
    if (promptMatch[2]) updates.poolLabel = promptMatch[2];
    if (ma !== null) {
      updates.ma = ma;
      if (state.maxMa === null || ma > state.maxMa) updates.maxMa = ma;
    }
    return updates;
  }

  // The long room description is prose, never a game event (SYS-platform-beta/client-blow-in-room-text: "The forest here
  // comes … at you" read as an unseen blow). It is the one line with a four-space indent (`display_long_room_desc`,
  // engine look.ts), so the guard is the line's own shape and can't outlive the room display.
  if (ROOM_DESC_RE.test(line)) return null;

  // A monster look's header: the monster's bare name alone on its line (engine look.ts `displayMonsterDesc`). Kept for the
  // condition line below, which names no one (SYS-platform-beta/client-enemy-condition-look-attribution); the line goes on.
  const named = (state.occupants?.monsters ?? state.monstersInRoom).find((n) => n.toLowerCase() === trimmed.toLowerCase());
  if (named) p.lookedAt = named;

  // ─── Combat state ───
  if (combatEngagedRe()?.test(trimmed)) {
    // A fight that starts is an attack the fear no longer refused (automation-fear-refusal: a silent fear's only end).
    return { inCombat: true, ...(state.afraid ? { afraid: false } : {}) };
  }

  if (combatOffRe()?.test(trimmed)) {
    return { inCombat: false, combatTarget: "", enemyCondition: null, enemyTier: null, enemyHealthPercent: null, enemyConditionOf: null };
  }

  // ─── Enemy condition ───
  // Whose condition it is comes from the look's header (`lookedAt`): a look at another monster than the one being fought is
  // not the foe's, so it is dropped (SYS-platform-beta/client-enemy-condition-look-attribution). No header seen: unknown, kept.
  const cond = state.inCombat ? readFoeCondition(trimmed) : null;
  if (cond) {
    const of = p.lookedAt;
    p.lookedAt = null;
    const foe = roomMonsterIn(state.combatTarget, state);
    if (of && foe && of.toLowerCase() !== foe.toLowerCase()) return null;
    return foeCondition(state, cond, of);
  }

  // A landed attack spell (automation-caster-attack-ladder): counted with whatever else the line is (a "for N damage!" line
  // is also a hit dealt).
  const landed = castLandedBy(state, trimmed);

  // ─── Player hits mob ───
  const playerHit = ownHitPhrase(trimmed);
  if (playerHit) {
    const { phrase, damage } = playerHit; // phrase: a verb plus a target name, or the critical form of it
    // The plain verb is one word: the target is what follows it (and the crit form round it, when there is one).
    const crit = critVerbRe()?.exec(phrase)?.[1];
    const isCrit = crit !== undefined;
    const rest = (crit ?? phrase).split(" ");
    const words = isCrit && rest.length > 1 ? rest.slice(1).join(" ") : phrase.split(" ").slice(1).join(" ");
    // A spell's line keeps its own words before the name: the target is the room monster they end with, when there is one.
    const target = roomMonsterIn(words, state) ?? words;
    const updates: Partial<GameState> = {
      combatTarget: target,
      sessionHitsDealt: state.sessionHitsDealt + 1,
      sessionDamageDealt: state.sessionDamageDealt + damage,
    };
    if (state.inCombat) updates.ownSwings = state.ownSwings + 1;
    if (isCrit) updates.sessionCrits = state.sessionCrits + 1;
    if (damage > state.sessionBestHit) updates.sessionBestHit = damage;
    return landed ? { ...updates, ...landed } : updates;
  }
  if (landed) return landed;

  // The player's other own swings: a miss ("You <weapon's miss verb> <target>!", engine combat/narration.ts formatPlayerSwing),
  // a glance, the monster's dodge.
  if (state.inCombat && ownSwingRe().test(trimmed)) return { ownSwings: state.ownSwings + 1 };

  // ─── Player dodge (must be checked before MOB_MISS_RE) ───
  const pk = playerAttacker(trimmed, state);
  const pkPatch = { ...(pk ? { playerAttacks: state.playerAttacks + 1, lastPlayerAttacker: pk } : {}), ...(pk ? {} : unseenBlow(trimmed, state) ?? {}) };
  // A listed monster's blow at the player (autocombat-fight-back-below-run), alongside whatever else the line counts.
  const hitPatch = { ...pkPatch, ...((pk ? null : blowFrom(trimmed, state)) ?? {}) };
  if (playerDodgeRe()?.test(trimmed)) {
    return {
      sessionDodges: state.sessionDodges + 1,
      ...hitPatch,
    };
  }

  // ─── Mob hits player (with damage) ───
  const by = hitBy(trimmed, state);
  const mobHit = trimmed.match(MOB_HIT_RE);
  if (mobHit) {
    // The room's view of a blow on someone else ("The orc hits Bob for 5 damage!", formatMonsterAttackRoom) is not the player's.
    if (!HURT_YOU_RE.test(trimmed)) return null;
    const damage = parseInt(mobHit[2]);
    return {
      sessionHitsTaken: state.sessionHitsTaken + 1,
      sessionDamageTaken: state.sessionDamageTaken + damage,
      ...hardest(state, by, damage),
      lastHitBy: by ?? "", // a blow from no one in sight (a dark room) is no earlier attacker's
      ...(state.unreadBlowBy ? { unreadBlowBy: "" } : {}), // a later blow than any unread one
      ...hitPatch,
    };
  }

  // ─── Mob misses player (non-dodge — dodge already returned above) ───
  if (MOB_MISS_RE.test(trimmed)) {
    return Object.keys(hitPatch).length ? hitPatch : null;
  }

  // ─── Extra damage (burns etc.) ───
  const extraDmg = trimmed.match(EXTRA_DAMAGE_RE);
  if (extraDmg) {
    const damage = parseInt(extraDmg[2]);
    return {
      sessionDamageTaken: state.sessionDamageTaken + damage,
      lastHitBy: by ?? "", // a blow from no one in sight (a dark room) is no earlier attacker's
      ...(state.unreadBlowBy ? { unreadBlowBy: "" } : {}), // a later blow than any unread one
      ...hitPatch,
    };
  }
  // Any other blow that hurt the player (a data message's own verb, another player's swing): who struck it; a player's
  // engage (the moves-to-attack line) or swing also counts as their attack.
  // A monster's blow in its data message's own words counts as damage too (a dark room names no monster: `by` is null).
  const blow = !pk && !/^you\b/i.test(trimmed) ? trimmed.match(HURT_YOU_RE) : null;
  if (blow) {
    return {
      sessionHitsTaken: state.sessionHitsTaken + 1,
      sessionDamageTaken: state.sessionDamageTaken + parseInt(blow[1]),
      ...(pk ? {} : hardest(state, by, parseInt(blow[1]))),
      lastHitBy: by ?? "", // a blow from no one in sight (a dark room) is no earlier attacker's
      ...(state.unreadBlowBy ? { unreadBlowBy: "" } : {}), // a later blow than any unread one
      ...hitPatch,
    };
  }
  if (by || Object.keys(pkPatch).length) return { ...(by ? { lastHitBy: by } : {}), ...hitPatch };
  // A monster's line that may be a blow naming no damage, no "you", or neither (the ancient willow's "sings a haunting
  // melody!"): it names the monster before any "you", or starts with its name. The next prompt's HP drop decides it
  // (SYS-platform-beta/client-hit-lines-unreadable, client-hit-line-names-neither).
  if (!/^you\b/i.test(trimmed)) {
    const monsters = state.occupants?.monsters ?? state.monstersInRoom;
    const unread = namedFirst(trimmed, monsters);
    const leads = !!unread && monsters.some((m) => unread.replace(/^(?:the|an?)\s+/i, "").toLowerCase() === m.trim().toLowerCase());
    if (unread && (leads || /\byour?\b/i.test(trimmed) || / for \d+ damage[!.]$/i.test(trimmed))) return { unreadBlowBy: unread, ...hitPatch };
  }
  if (Object.keys(hitPatch).length) return hitPatch;

  // ─── Player death ───
  if (playerKilledRe()?.test(trimmed)) {
    return {
      inCombat: false,
      combatTarget: "",
      enemyCondition: null, enemyConditionOf: null,
      enemyHealthPercent: null,
      monstersInRoom: [],
      sessionDeaths: state.sessionDeaths + 1,
      deathRoom: state.currentRoomId,
      deathRoomName: state.roomName,
      // A killing blow the client couldn't read lands before any prompt shows its HP: it names the killer.
      ...(state.unreadBlowBy ? { lastHitBy: state.unreadBlowBy, sessionHitsTaken: state.sessionHitsTaken + 1 } : {}),
      unreadBlowBy: "",
      promptHp: null,
    };
  }
  if (respawnedRe()?.test(trimmed)) return { currentRoomId: null, roomName: "" };
  const dropMatch = playerDropsRe()?.exec(trimmed);
  if (dropMatch) {
    // Anyone's drop is counted (party-auto-aid-downed-leaves-party); only this character's own ends its fight.
    const who = dropMatch[1].toLowerCase();
    const me = state.characterName.trim().split(/\s+/)[0]?.toLowerCase();
    return {
      playerDrops: { ...state.playerDrops, [who]: (state.playerDrops[who] ?? 0) + 1 },
      ...(who === me ? { inCombat: false, combatTarget: "" } : {}),
    };
  }
  // automation-party-vanish: who left the game (the quit and hang-up lines) and who let this character go, by lower-cased given name.
  const leftMatch = realmLeaveRe()?.exec(trimmed) ?? hungUpRe()?.exec(trimmed);
  if (leftMatch) {
    const who = leftMatch[1].toLowerCase();
    return { leftGame: { ...state.leftGame, [who]: (state.leftGame[who] ?? 0) + 1 } };
  }
  const letGo = stopFollowingRe()?.exec(trimmed);
  if (letGo) {
    const who = letGo[1].toLowerCase();
    return { letGo: { ...state.letGo, [who]: (state.letGo[who] ?? 0) + 1 } };
  }
  const kick = uninvitedRe()?.exec(trimmed);
  if (kick) {
    const who = kick[1].toLowerCase();
    return { kicked: { ...state.kicked, [who]: (state.kicked[who] ?? 0) + 1 } };
  }
  if (tooHeavyRe()?.test(trimmed)) return { heavyMoves: state.heavyMoves + 1 };
  if (trimmed === heldLine()) return { heldMoves: state.heldMoves + 1 };
  if (cannotActLines().has(trimmed)) return { cannotAct: true, refusals: state.refusals + 1 };
  if (trimmed === afraidLine()) return { afraid: true };
  if (fearEndLines().has(trimmed)) return { afraid: false };
  if (holdEndLines().has(trimmed) || blindEndLines().has(trimmed) || canActLines().has(trimmed)) {
    return {
      ...(holdEndLines().has(trimmed) ? { freedLines: state.freedLines + 1 } : {}),
      ...(blindEndLines().has(trimmed) ? { blind: false } : {}),
      ...(canActLines().has(trimmed) || holdEndLines().has(trimmed) ? { cannotAct: false } : {}),
      ...wornOffBy(state, trimmed),
    };
  }
  const inviteMatch = invitedRe()?.exec(trimmed);
  if (inviteMatch) {
    const who = inviteMatch[1].toLowerCase();
    return { invitesReceived: { ...state.invitesReceived, [who]: (state.invitesReceived[who] ?? 0) + 1 } };
  }

  // ─── XP gain (signals a kill — remove ONE instance of combat target from room) ───
  const xpMatch = xpGainRe()?.exec(trimmed);
  if (xpMatch) {
    const xp = parseInt(xpMatch[1]);
    const remaining = [...state.monstersInRoom];
    if (state.combatTarget) {
      const idx = remaining.findIndex(
        (m) => m.toLowerCase() === state.combatTarget.toLowerCase(),
      );
      if (idx !== -1) remaining.splice(idx, 1);
    }
    const event: TimestampedEvent = { time: gameNow(), xp, kill: true };
    const events = pruneEvents([...state.sessionEvents, event]);
    const updates: Partial<GameState> = {
      sessionXp: state.sessionXp + xp,
      sessionKills: state.sessionKills + 1,
      lastKill: { n: state.sessionKills + 1, monster: state.combatTarget, room: state.currentRoomId },
      monstersInRoom: remaining,
      xpTotal: state.xpTotal + xp,
      sessionEvents: events,
      // The blows before the kill are answered: read as new, the dead one's got an attack said aloud in the room
      // (SYS-platform-beta/nav-attack-line-after-kill). Another one out of sight is named again by its next blow.
      ...(state.unseenAttacker ? { unseenAttacker: "" } : {}),
    };
    // The engine's list still names the body until its next `occupants` message: drop the target (its `fighting` index, else
    // the first of that name) so nothing attacks it in between (client-stale-attack-speech).
    const occ = state.occupants;
    if (occ) {
      const target = state.combatTarget.toLowerCase();
      const i = occ.fighting ?? (target ? occ.monsters.findIndex((m) => m.toLowerCase() === target) : -1);
      if (i >= 0 && i < occ.monsters.length) updates.occupants = withoutMonster(occ, i);
    }
    // The bar's numbers (xpPercent, xpNeeded, xpBanked) come from the server's `exp` push alone, sent with the prompt after
    // the kill (SYS-platform-beta/client-exp-bar-banked: a second estimate here, capped at 100%, fought the push).
    return updates;
  }

  if (noBackstabRe()?.test(trimmed)) return { backstabRefused: state.backstabRefused + 1 };

  // A look that answered went through (automation-cannot-act-hold).
  if (trimmed === blindLine()) return { blindLooks: state.blindLooks + 1, blind: true, ...(state.cannotAct ? { cannotAct: false } : {}) };
  if (tooDarkRe()?.test(trimmed)) return { tooDark: state.tooDark + 1, ...(state.cannotAct ? { cannotAct: false } : {}), ...(p.lookingAway ? {} : { roomDark: true }) };
  if (castLockRe()?.test(trimmed)) return { castLocks: state.castLocks + 1 };
  if (trimmed === roleLine("roomNoEffect")) return { roomNoEffect: state.roomNoEffect + 1 };
  if (isWeaponNoEffect(trimmed)) return { weaponNoEffect: state.weaponNoEffect + 1 };
  if (isSpellNoEffect(trimmed)) return { spellNoEffect: state.spellNoEffect + 1 };
  if (castRefusedRe()?.test(trimmed)) return { castRefused: state.castRefused + 1 };
  if (tooSickRe()?.test(trimmed)) return { tooSick: state.tooSick + 1 };
  if (trimmed === roleLine("ill")) return { illLines: state.illLines + 1 };
  const empty = itemEmptyRe()?.exec(trimmed);
  if (empty) { const k = empty[1]!.toLowerCase(); return { itemEmpty: { ...state.itemEmpty, [k]: (state.itemEmpty[k] ?? 0) + 1 } }; }
  if (useRefusedRe()?.test(trimmed)) return { useRefused: state.useRefused + 1 };
  const missing = itemMissingRe()?.exec(trimmed);
  if (missing) { const k = missing[1]!.toLowerCase(); return { itemMissing: { ...state.itemMissing, [k]: (state.itemMissing[k] ?? 0) + 1 } }; }
  if (statsAlteredRe()?.test(trimmed)) return { statsAltered: state.statsAltered + 1 };
  if (carryRefusedRe()?.test(trimmed)) return { carryRefused: state.carryRefused + 1 };
  if (getNoMatch(trimmed)) {
    // nav-pickup-stale-coins: that pile is not what the ground list says (a taker this character did not hear: SET MESSAGES
    // MEDIUM or LOW). Its count is unknown now, so it comes off the list; the next look shows what is left.
    const coin = coinNoMatch(trimmed);
    const key = coin ? coinPrefix(`${coin.count ?? 2} ${coin.name}`)?.key : undefined;
    const left = key ? withoutCoins(state.itemsOnGround, key) : state.itemsOnGround;
    return { getNoMatch: state.getNoMatch + 1, ...(left.length !== state.itemsOnGround.length ? { itemsOnGround: left } : {}) };
  }

  const fail = castFailRe()?.exec(trimmed);
  if (fail) return { castFails: { ...state.castFails, [fail[1].toLowerCase()]: (state.castFails[fail[1].toLowerCase()] ?? 0) + 1 } };
  // Spells can share a wear-off line (song of might and song of force, ability 115 = 8551): the line can't say which
  // ended, so every spell in the book with that text counts it; a buff still up is only cast again
  // (SYS-platform-beta/buff-wearoff-shared-text).
  const worn = wornOffBy(state, trimmed);
  if (worn.wornOff) return worn;

  const holding = holdingRe()?.exec(trimmed);
  if (holding) return { weapon: holding[1], weaponKnown: true };
  if (noWeaponRe()?.test(trimmed)) return { weapon: null, weaponKnown: true };
  const block = shieldBlockRe()?.exec(trimmed);
  if (block) return { shieldBlocks: state.shieldBlocks + 1, blockingShield: block[1] };

  // ─── Money drop (add to ground items) ───
  const dropped = moneyDrop(trimmed);
  if (dropped) {
    return { itemsOnGround: addGroundCoins(state.itemsOnGround, dropped.count, dropped.key) };
  }

  // ─── Own drop: the room isn't redisplayed, so put it on the ground list (SYS-platform-beta/client-ground-own-drop) ───
  const ownDrop = ownDropRe()?.exec(trimmed);
  if (ownDrop) {
    const coins = coinPrefix(ownDrop[1]);
    if (coins) return { itemsOnGround: addGroundCoins(state.itemsOnGround, coins.count, coins.key) };
    // The item leaves what is carried at once, not at the next `i`: Travel reads keys from it (travel-key-stale-after-drop).
    return { itemsOnGround: addOneToGround(state.itemsOnGround, ownDrop[1]), ...withoutOneCarried(state, ownDrop[1]) };
  }

  // ─── Item pickup (remove from ground + track gold) ───
  const pickedUp = pickedUpRe()?.exec(trimmed);
  if (pickedUp) {
    const picked = pickedUp[1].toLowerCase();
    const coinMatch = coinPrefix(pickedUp[1]);
    let remaining = [...state.itemsOnGround];
    if (coinMatch) {
      // Coins come off their pile by count: `g 5 s` from 40 silver leaves 35.
      remaining = addGroundCoins(remaining, -coinMatch.count, coinMatch.key);
    } else {
      const idx = remaining.findIndex((item) => {
        const lower = item.toLowerCase();
        return lower === picked || picked.includes(lower) || lower.includes(picked);
      });
      if (idx !== -1) remaining.splice(idx, 1);
    }
    const updates: Partial<GameState> = { itemsOnGround: remaining };
    if (coinMatch) {
      Object.assign(updates, coinGain(state, coinMatch.count, coinMatch.key));
      updates.coinsPickedUp = { ...state.coinsPickedUp, [coinMatch.key]: (state.coinsPickedUp[coinMatch.key] ?? 0) + coinMatch.count };
    } else {
      updates.sessionLoot = addLoot(state.sessionLoot, pickedUp[1]);
    }
    return updates;
  }
  const shared = shareGain(trimmed, state);
  if (shared) return shared;
  // nav-pickup-stale-coins: someone else here picked up; the room is not redisplayed. "Some" coins: the count left is unknown (a
  // taker can be cut to what it carries), so the pile comes off the list until the next look; an item takes one off its stack.
  const some = otherPicksUpSomeRe()?.exec(trimmed);
  const other = some ?? otherPicksUpRe()?.exec(trimmed);
  if (other && !(state.characterName && other[1].toLowerCase() === state.characterName.split(" ")[0].toLowerCase())) {
    const key = some ? coinPrefix(`2 ${some[2]}`)?.key : undefined;
    if (key) return { itemsOnGround: withoutCoins(state.itemsOnGround, key) };
    return { itemsOnGround: takeOneFromGround(state.itemsOnGround, other[2]) };
  }
  const quote = appraiseRe()?.exec(trimmed);
  const sold = quote ? null : soldRe()?.exec(trimmed);
  if (quote || sold) {
    const [item, copper] = quote ? [quote[2], quote[1]] : [sold![1], sold![2]];
    return { priceQuotes: { ...state.priceQuotes, [item.trim().toLowerCase()]: parseInt(copper) } };
  }
  const took = tookRe()?.exec(trimmed);
  if (took) {
    const updates: Partial<GameState> = { itemsOnGround: takeOneFromGround(state.itemsOnGround, took[1]) };
    const coinMatch = coinPrefix(took[1]);
    if (coinMatch) {
      Object.assign(updates, coinGain(state, coinMatch.count, coinMatch.key));
    } else {
      updates.sessionLoot = addLoot(state.sessionLoot, took[1]);
    }
    return updates;
  }

  // ─── Experience line ───
  const expMatch = expLineRe()?.exec(trimmed);
  if (expMatch) {
    return {
      xpTotal: parseInt(expMatch[1]),
      level: parseInt(expMatch[2]),
      xpNeeded: parseInt(expMatch[3]),
      xpLevelTotal: parseInt(expMatch[4]),
      xpPercent: parseInt(expMatch[5]),
    };
  }

  // ─── Stats lines ───
  const nameMatch = statNameRe()?.exec(trimmed);
  if (nameMatch) {
    return { characterName: nameMatch[3]!.trim() };
  }
  const raceMatch = statRaceRe()?.exec(trimmed);
  if (raceMatch) {
    return { race: raceMatch[3]!.trim(), xpTotal: parseInt(raceMatch[6]!) };
  }
  const classMatch = statClassRe()?.exec(trimmed);
  if (classMatch) {
    return { className: classMatch[3]!.trim(), level: parseInt(classMatch[6]!) };
  }
  const hitsMatch = statHitsRe()?.exec(trimmed);
  if (hitsMatch) {
    return { hp: parseInt(hitsMatch[3]!), maxHp: parseInt(hitsMatch[4]!) };
  }
  // Agility, for a jump's odds on a trip (nav-sweep-unknown-ability-check): what `st` shows, its current value.
  const agility = statAgility(trimmed);
  if (agility !== null) {
    return { agility };
  }

  // ─── Obvious exits (confirms room detection) ───
  const exitsMatch = obviousExitsRe()?.exec(trimmed);
  if (exitsMatch) {
    if (!p.expectingRoom) return null;
    const exits = exitsMatch[1].split(",").map((e) => e.trim()).filter(Boolean);
    p.expectingRoom = false;
    p.roomDetectionActive = false;
    const updates: Partial<GameState> = { exits };
    if (p.candidateRoomName) {
      updates.roomName = p.candidateRoomName;
      // A room shown with its name is one you can see (automation-light-late-recast); `look <dir>` never shows here (no expectingRoom).
      updates.roomDark = false;
      // ...and so not blind: a blind player's room display is alone (automation-cure-blind-held).
      if (state.blind) updates.blind = false;
      // ...and a room shown means the command went through (automation-cannot-act-hold).
      if (state.cannotAct) updates.cannotAct = false;
    }
    p.candidateRoomName = "";
    return updates;
  }

  // ─── Also here ───
  const alsoHereMatch = alsoHereRe()?.exec(trimmed);
  if (alsoHereMatch) {
    if (!p.expectingRoom) return null;
    const monsters = alsoHereMatch[1].split(",").map((m) => m.trim()).filter(Boolean);
    return { monstersInRoom: monsters };
  }

  // ─── Items on ground ───
  const items = floorItems(trimmed);
  if (items) {
    if (!p.expectingRoom) return null;
    return { itemsOnGround: items };
  }

  // ─── Monster enters room ───
  const monsterEnters = trimmed.match(MONSTER_ENTERS_RE);
  if (monsterEnters) {
    const monster = monsterEnters[1];
    return { monstersInRoom: [...state.monstersInRoom, monster] };
  }

  // ─── Monster leaves room ───
  const monsterLeaves = monsterLeavesRe()?.exec(trimmed);
  if (monsterLeaves) {
    const monster = monsterLeaves[1];
    const remaining = state.monstersInRoom.filter(
      (m) => m.toLowerCase() !== monster.toLowerCase(),
    );
    return { monstersInRoom: remaining };
  }

  // ─── Room name detection ───
  // After movement/look, store candidate room names. Confirmed on.
  // Filter out lines that look like action messages rather than room names.
  if (p.expectingRoom && !state.inCombat && looksLikeRoomName(trimmed) && !realmEnterRe()?.test(trimmed) && !realmLeaveRe()?.test(trimmed)) {
    if (!p.roomDetectionActive) {
      p.roomDetectionActive = true;
      p.candidateRoomName = trimmed;
      return {
        monstersInRoom: [],
        itemsOnGround: [],
        floorRoom: null, // a display has begun: whose floor it is waits for the prompt (streamCore)
        exits: [],
        enemyCondition: null, enemyConditionOf: null,
        enemyHealthPercent: null,
      };
    } else if (!p.candidateRoomName) {
      p.candidateRoomName = trimmed;
    }
  }

  return null;
}

/**
 * One `name` (the item's own name, as DROP prints it) off the carried items, else off the key ring: a stack loses one,
 * a single goes. Neither list changes when no entry has that name (SYS-platform-beta/travel-key-stale-after-drop).
 */
function withoutOneCarried(state: GameState, name: string): Partial<GameState> {
  const take = (list: InventoryItem[]): InventoryItem[] | null => {
    const i = list.findIndex((it) => it.name.toLowerCase() === name.toLowerCase());
    if (i < 0) return null;
    const out = [...list];
    if (out[i].quantity > 1) out[i] = { ...out[i], quantity: out[i].quantity - 1 };
    else out.splice(i, 1);
    return out;
  };
  const inventory = take(state.inventory);
  if (inventory) return { inventory };
  const keys = take(state.keys);
  return keys ? { keys } : {};
}

/** The carried items and the key ring from one `i`, and a new `inventorySeen` (SYS-platform-beta/nav-loot-limits). */
function endInventory(state: GameState, p: LineParser): Partial<GameState> {
  const inventory = p.inventoryBuffer.trim() === emptyPack() ? [] : parseInventoryItems(p.inventoryBuffer);
  const keys = parseKeys(p.keysBuffer);
  p.parsingInventory = false;
  p.parsingKeys = false;
  p.inventoryBuffer = "";
  p.keysBuffer = "";
  return carriedNow(state, inventory, keys);
}

/** A whole listing of what is carried (an `i`, or the `pack` frame the stream asked for: streamCore.ts `askPack`), as state. */
export function carriedNow(state: Pick<GameState, "inventorySeen">, inventory: InventoryItem[], keys: InventoryItem[]): Partial<GameState> {
  const weapon = inventory.find((it) => it.slot !== null && WEAPON_SLOTS.has(it.slot))?.name ?? null;
  return { inventory, keys, inventorySeen: state.inventorySeen + 1, weapon, weaponKnown: true };
}

/** A comma list of keys ("iron key, 2 rusty keys.") -> names and counts; a stack prints its count and the name plus "s". */
function parseKeys(raw: string): InventoryItem[] {
  return raw.replace(/\.\s*$/, "").split(",").map((p) => p.trim()).filter(Boolean).map((part) => {
    const m = part.match(/^(\d+)\s+(.+?)s$/);
    return m ? { name: m[2], quantity: parseInt(m[1], 10), slot: null } : { name: part, quantity: 1, slot: null };
  });
}

function parseInventoryItems(raw: string): InventoryItem[] {
  const items: InventoryItem[] = [];
  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);

  for (const part of parts) {
    // Check for equipped slot: "padded vest (Torso)"
    const slotMatch = part.match(/^(.+?)\s+\(([^)]+)\)$/);
    const nameRaw = slotMatch ? slotMatch[1] : part;
    const slot = slotMatch ? slotMatch[2] : null;

    // Check for quantity prefix: a count before an item or coin name
    const qtyMatch = nameRaw.match(/^(\d+)\s+(.+)$/);
    if (qtyMatch) {
      items.push({ name: qtyMatch[2], quantity: parseInt(qtyMatch[1]), slot });
    } else {
      items.push({ name: nameRaw, quantity: 1, slot });
    }
  }

  return items;
}

/** The spells in the book a wear-off line names (they can share one: every match counts it); `{}` when none. */
function wornOffBy(state: GameState, trimmed: string): Partial<GameState> {
  const worn = state.spells?.filter((s) => s.wearOff && s.wearOff === trimmed) ?? [];
  if (!worn.length) return {};
  const next = { ...state.wornOff };
  for (const w of worn) next[w.short.toLowerCase()] = (next[w.short.toLowerCase()] ?? 0) + 1;
  return { wornOff: next };
}
