import { avatarsOn } from "../platform/avatarsFolder.js";
import { wornGear } from "../player/avatarGear.js";
import type { Player } from "../types/player.js";
import type { GameData, SpellTemplate } from "../types/templates.js";
import type { AvatarLook, SelfMessage, SpellAttack, SpellHeal } from "@lazarus/protocol/messages";
import { parseCosmetics } from "../player/avatarCosmetics.js";
import { carriedItemWeight, coinWeight } from "../player/encumbrance.js";
import { spellMagnitudeBounds, spellMatchType } from "../commands/spellMath.js";
import { AREA_TARGETS } from "../commands/castNoTarget.js";
import { wearOffText } from "../world/timedEffects.js";
import { statusSpellLine, statusSpells } from "../commands/status.js";
import { hasAbility } from "../player/abilities.js";
import { liveUserAbilities } from "../player/stats.js";
import { lastingSight } from "../commands/light.js";
import { ALTERED_STAT_ABILITIES } from "../commands/train.js";
import { abilityCacheChecking, inputsMatch, readInputs } from "./settleSweep.js";

/**
 * An attack spell's landed line to the caster, as a template (SYS-platform-beta/automation-caster-attack-ladder): the line
 * `_DISPLAY_SPELL_SUCCESS` (`displaySpellSuccess` in commands/castNoTarget.ts) prints first: `castMsgB` line 1, or
 * with no such message the built-in "You cast {name} on %s." (`displayDefaultLines`; the name filled in, so a buff's
 * built-in line can't count for an attack spell); a message with an empty line 1 prints
 * nothing, so null. Only text the player is shown when the cast lands (ADR-0021); no messages loaded = null.
 */
export function castLine(s: SpellTemplate, gameData: Partial<Pick<GameData, "messages">>): string | null {
  if (!gameData.messages) return null;
  const m = s.castMsgB ? gameData.messages.get(s.castMsgB) : undefined;
  if (!m) return `You cast ${s.name} on %s.`;
  return m.line1 || null;
}

/** DLL ability 18, HEAL (`world/monsterSpells.ts` ABILITY_HEAL; spells.json's first healing spell carries it). */
const ABILITY_HEAL = 18;
/** DLL ability 20, CURE POISON (`castUserTarget.ts` 8935, `world/monsterSpells.ts` ABILITY_CURE_POISON). */
const ABILITY_CURE_POISON = 20;
const ABILITY_FREEDOM = 81;
const ABILITY_REMOVES = 73;
const ABILITY_BLIND = 107;
/** DLL abilities 13 (the caster's own sight) and 14 (light the room), `commands/light.ts` getLightLevel. */
const LIGHT_ABILITIES = new Set([13, 14]);
/** What lessens the damage taken: AC 2, DR 7, shield 10, dodge 34, against evil / good 24 / 25, cold / fire / lightning 3 / 5 / 66, magic resistance 36. */
const DEFENCE_ABILITIES = new Set([2, 7, 10, 34, 24, 25, 3, 5, 66, 36]);
/** Casting the spell ends the one its value names (the dispel pre-pass, `castNoTarget.ts`). */
const ABILITY_ENDS_SPELL = 122;
/** `_CAST_USER_TARGET`'s target-code gate (`castUserTarget.ts`): only these reach another player. */
const USER_TARGETS = new Set([0, 2, 6, 8]);
/** The party kinds (`castNoTarget.ts` PARTY_TARGETS, `_IS_VALID_TARGET`): the caster, its leader, followers and group slots. */
const PARTY_KINDS = new Set([10, 13]);

/** Where a CAST of `s` can reach another player: named (`c <spell> <player>`), or the group with no target word. */
export function spellReach(s: SpellTemplate): { onUser: boolean; onParty: boolean } {
  return { onUser: USER_TARGETS.has(s.target), onParty: PARTY_KINDS.has(s.target) };
}

/** A HEAL spell's amount at `level`, wherever it lands (`spellHeal` without its self-cast test); null otherwise. */
function healAmount(s: SpellTemplate, level: number): SpellHeal {
  const a = s.abilities.find((x) => x.id === ABILITY_HEAL);
  if (!a) return null;
  return a.value !== 0 ? { min: a.value, max: a.value } : spellMagnitudeBounds(s, level);
}

/**
 * Whether a CAST of `s` starts a fight on it (`SpellAttack`). Both arms need an instant spell (duration 0) of type 0-2: a monster
 * target is one `_GET_SPELL_MATCH_TYPE` lets `_FIND_ACTION_TARGET` take as a monster (mask bit 0x01, `spellMatchType`), a room one
 * an area kind (`AREA_TARGETS`, `castNoTarget.ts:1480`).
 */
export function spellAttack(s: SpellTemplate): SpellAttack {
  if (s.spellType < 0 || s.spellType > 2 || s.duration !== 0) return null;
  if (AREA_TARGETS.has(s.target)) return "room";
  return spellMatchType(s) & 0x01 ? "monster" : null;
}

/**
 * The target kinds a CAST with no target word reaches the caster on: `_CAST_NO_TARGET` takes 1-3, 5, 6, 9-13
 * (`castNoTarget.ts` NO_TARGET_TYPES), and `is_valid_target` keeps the caster on 1/2 (self, self-or-single), 5 and 11 (areas
 * with you), 10 and 13 (the party); 6 lands on the caster; 3, 9 and 12 leave the caster out. Any other kind needs a target.
 */
const SELF_CAST_TARGETS = new Set([1, 2, 5, 6, 10, 11, 13]);

/**
 * SYS-platform-beta/automation-buffs-others-only-spells (owner s645): the spell's effect at `level` is negative (min below 0, max
 * not above it), so it is a debuff even though it lasts and can be named at a player: spells.json glitterdust (147: min/max -10)
 * and song of ugliness (1389: -5, ability 49 -5), against priestly benediction (1060: min 5, max 7, scaling up).
 */
export function spellHarmful(s: SpellTemplate, level: number): boolean {
  const { min, max } = spellMagnitudeBounds(s, level);
  return min < 0 && max <= 0;
}

/** Where a CAST of `s` can be aimed (protocol `selfCast` / `onMonster`; the Actions panel's Spells group, client-actions-editor). */
export function spellAim(s: SpellTemplate): { selfCast: boolean; onMonster: boolean } {
  return { selfCast: SELF_CAST_TARGETS.has(s.target), onMonster: (spellMatchType(s) & 0x01) !== 0 };
}

/**
 * What `c <spell>` alone heals the caster at `level` (`SpellHeal`): a HEAL (ability 18) spell of a kind that reaches the caster
 * with no target; its value when non-zero, else the magnitude's bounds. Null otherwise (godheal's type 4 needs a target).
 */
/**
 * The spell lights (ability 13 or 14 above 0; a darkening one is negative). A value of 0 carries the cast's power, its
 * magnitude roll (`player/stats.ts` live buff abilities, `castItemTarget.ts`): starlight is {14, 0} with min = max = 175
 * (s362 live: it was read as no light, so the client offered no light rule).
 */
export function spellLights(s: SpellTemplate, level: number): boolean {
  return s.abilities.some((a) => LIGHT_ABILITIES.has(a.id) && (a.value > 0 || (a.value === 0 && spellMagnitudeBounds(s, level).max > 0)));
}

/**
 * nav-caster-safe-defaults: a lasting spell that raises a defence at `level` and lowers none. A value of 0 carries the cast's
 * power, its magnitude (as `spellLights`).
 */
export function spellDefends(s: SpellTemplate, level: number): boolean {
  if (s.duration <= 0) return false;
  const { min, max } = spellMagnitudeBounds(s, level);
  const amounts = s.abilities.filter((a) => DEFENCE_ABILITIES.has(a.id)).map((a) => (a.value !== 0 ? a.value : min < 0 ? min : max));
  return amounts.some((n) => n > 0) && !amounts.some((n) => n < 0);
}

export function spellHeal(s: SpellTemplate, level: number): SpellHeal {
  const a = s.abilities.find((x) => x.id === ABILITY_HEAL);
  if (!a || !SELF_CAST_TARGETS.has(s.target)) return null;
  return a.value !== 0 ? { min: a.value, max: a.value } : spellMagnitudeBounds(s, level);
}

/**
 * The `self` push (SYS-platform-beta/nav-engine-push): state the engine already holds that the client's travel
 * runner needs and the terminal doesn't show on every change: the spells in the spellbook with their mana cost and
 * whether they carry the HEAL ability (and whether casting one starts a fight, `spellAttack`), so the runner heals with spells by the spell data rather than by name. Never
 * SNEAK's flag: a failed roll is hidden from a vanilla player (`commands/sneak.ts`, bug 8). The carried weight and the
 * most the player can carry are the figures `i` prints (the encumbrance line, `commands/inventory.ts`: items worn
 * wielded and carried plus `coinWeight`), for the loop runner's pickup limit (nav-loot-pickup). Reports state only.
 */
export function selfView(player: Player, gameData: Pick<GameData, "spells" | "items"> & Partial<Pick<GameData, "messages" | "classes" | "races">>): Omit<SelfMessage, "type"> {
  const spells: SelfMessage["spells"] = [];
  const endedBy = (s: SpellTemplate) => s.abilities.flatMap((a) =>
    a.id === ABILITY_ENDS_SPELL && a.value !== s.id && player.spellbook.includes(a.value) ? gameData.spells.get(a.value)?.shortName ?? [] : []);
  for (const id of player.spellbook) {
    const s = id === null ? undefined : gameData.spells.get(id);
    if (!s) continue;
    const heal = spellHeal(s, player.level);
    spells.push({
      short: s.shortName,
      name: s.name,
      mana: s.manaCost,
      heals: heal !== null,
      attack: spellAttack(s),
      heal,
      ...spellReach(s),
      ...spellAim(s),
      cures: s.abilities.some((a) => a.id === ABILITY_CURE_POISON),
      lasting: s.duration !== 0,
      ...(spellHarmful(s, player.level) ? { harmful: true as const } : {}),
      ...(s.abilities.some((a) => ALTERED_STAT_ABILITIES.includes(a.id)) ? { altersStats: true as const } : {}),
      // automation-cures-beyond-poison-review (b), client metadata: FREEDOM (81) ends a hold (74/75, castNoTarget.ts case 81);
      // REMOVES_SPELL_ABILITY (73) against BLIND USER (107) ends blindness (cure blindness 87, blue potion 181).
      ...(s.abilities.some((a) => a.id === ABILITY_FREEDOM) ? { frees: true as const } : {}),
      ...(s.abilities.some((a) => a.id === ABILITY_REMOVES && a.value === ABILITY_BLIND) ? { clearsSight: true as const } : {}),
      ...(spellDefends(s, player.level) ? { defends: true as const } : {}),
      ...(endedBy(s).length ? { ends: endedBy(s) } : {}),
      lights: spellLights(s, player.level),
      wearOff: (gameData.messages && wearOffText({ spells: gameData.spells, messages: gameData.messages }, s.id)) || null,
      upLine: (gameData.messages && statusSpellLine({ spells: gameData.spells, messages: gameData.messages }, s.id)) || null,
      healAmount: healAmount(s, player.level),
      ...(spellAttack(s) !== null ? { castLine: castLine(s, gameData) } : {}),
    });
  }
  const carried = carriedItemWeight(player, gameData as GameData) + coinWeight(player);
  const className = gameData.classes?.get(player.classId)?.name ?? "Unknown";
  // SYS-platform-beta/avatars-server-toggle: no look while avatars are off.
  // SYS-platform-beta/buff-recast-while-active: what `st` shows of the active spells, nothing more (ADR-0021).
  // SYS-platform-beta/buff-strip-server-names: and which spell prints each of those lines (names only, ADR-0021 amendment 2026-12-15).
  const upSpells = gameData.messages ? statusSpells(player, { spells: gameData.spells, messages: gameData.messages }) : [];
  const lasting = gameData.races && gameData.classes ? lastingCached(player, gameData as GameData) : {};
  return {
    name: player.name.trim(), className, spells, upLines: upSpells.map((s) => s.line), upSpells, weight: { carried, max: player.maxEncumbrance },
    str: player.stats.str, picklocks: player.picklocks, traps: player.traps, ...lasting,
    // SYS-platform-beta/lethal-warning-ignores-death-hp: as `st` prints them (commands/status.ts `ac`, `dr`, `magicRes`).
    ac: Math.trunc(Math.max(0, player.armorClass) / 10), dr: Math.trunc(player.absorption / 10), magicRes: player.spellAccuracy,
    // SYS-platform-beta/chat-fixed-channel-tabs: the gang `who` shows on the player's own row (" of <gang>"), nothing more.
    ...(player.gang ? { gang: player.gang } : {}),
    ...(avatarsOn() ? { look: avatarLook(player, gameData) } : {}),
  };
}

/**
 * A character's avatar look (SYS-platform-beta/avatar-compositor): the creation words `look` at them prints, the facial-hair pick (a
 * client cosmetic) and what they wear and wield (avatar-gear-live). The player's own panel, and others' through `othersLook`.
 */
export function avatarLook(player: Player, gameData: Pick<GameData, "items"> & Partial<Pick<GameData, "classes" | "races">>): AvatarLook {
  const look: AvatarLook = {
    race: gameData.races?.get(player.raceId)?.name ?? "",
    className: gameData.classes?.get(player.classId)?.name ?? "Unknown",
    hairLength: player.hairLength,
    hairColor: player.hairColor,
    eyeColor: player.eyeColor,
    gender: player.gender === 1 ? "female" : "male",
    ...parseCosmetics(player.avatarCosmetics),
  };
  const gear = wornGear(player, gameData.items);
  if (gear.length) look.gear = gear;
  return look;
}

/**
 * Another player's avatar as someone who can see them may be shown it (SYS-platform-beta/avatar-others-look): exactly what `look
 * <player>` prints (`_DISPLAY_USER_DESC`, commands/look.ts `displayPlayerDesc`, byte-proven by commands/lookPlayer.drivenTrace.test.ts).
 * That shows the race, class, hair, eyes and every worn item and the weapon, so the whole look goes, with the full name the header
 * prints (the sprite's seed, as on their own panel). Ability 9 replaces all of it with and a non-zero ability
 * 0xb2 with a text block, over every source (spells, race/class, worn items, weapon): then null, which the client draws as a
 * featureless silhouette. A readied light is not drawn (owner s296, SYS-platform-beta/avatar-held-light closed).
 */
export function othersLook(player: Player, gameData: GameData): (AvatarLook & { name: string }) | null {
  const abilities = liveUserAbilities(player, gameData);
  if (abilities.has(9) || (abilities.get(0xb2) ?? 0) !== 0) return null;
  return { ...avatarLook(player, gameData), name: player.name.trim() };
}

/** What `self` says of the live ability map: the lasting sight, and ability 51 (`combat/monsterHitSpell.ts` ABILITY_RESIST_GATE). */
type Lasting = Required<Pick<SelfMessage, "sight">> & Pick<SelfMessage, "antiMagic">;
const ABILITY_ANTI_MAGIC = 51;
const lastingCache = new WeakMap<Player, { inputs: number[]; lasting: Lasting }>();
const lastingOf = (player: Player, gameData: GameData): Lasting =>
  ({ sight: lastingSight(player, gameData), ...(hasAbility(liveUserAbilities(player, gameData), ABILITY_ANTI_MAGIC) ? { antiMagic: true as const } : {}) });

/**
 * `lastingOf`, kept per player while its ability inputs (`readInputs`) are unchanged: `self` is rebuilt on every prompt,
 * and the ability map behind it is the costly part (the `othersLookCached` pattern, perf-avatar-looks). Active spells are in
 * the inputs though `lastingSight` leaves them out, so a cast only costs a recompute. A dynamic-source hold bypasses it.
 */
function lastingCached(player: Player, gameData: GameData): Lasting {
  if (player.dynamicSources) return lastingOf(player, gameData);
  const c = lastingCache.get(player);
  if (c && inputsMatch(player, c.inputs)) {
    if (abilityCacheChecking()) {
      const fresh = lastingOf(player, gameData);
      if (fresh.sight !== c.lasting.sight || fresh.antiMagic !== c.lasting.antiMagic) throw new Error(`lastingCached: stale for ${player.name}: ${JSON.stringify(c.lasting)} vs ${JSON.stringify(fresh)}`);
    }
    return c.lasting;
  }
  const lasting = lastingOf(player, gameData);
  lastingCache.set(player, { inputs: readInputs(player), lasting });
  return lasting;
}

export type OthersLook = ReturnType<typeof othersLook>;
interface CachedLook {
  inputs: number[];
  extra: string;
  look: OthersLook;
}
const lookCache = new WeakMap<Player, CachedLook>();
/** The fields `avatarLook` reads besides the ability inputs (race, class, worn items and weapon are in `readInputs`). */
const lookExtra = (p: Player): string => `${p.hairLength}|${p.hairColor}|${p.eyeColor}|${p.gender}|${p.avatarCosmetics ?? ""}|${p.name}`;

/**
 * SYS-platform-beta/perf-avatar-looks (s446): `othersLook`, kept per player while its inputs are unchanged. The client panels ask
 * for every listed player's look on every settle; rebuilding the ability map and gear each time cost ~40% of the panel sync with
 * avatars on (s446 profile). The inputs are the ability inputs (`readInputs`: race, class, grants, spells, worn items, weapon,
 * carried items, compared value by value) plus the look fields (`lookExtra`); a player under a dynamic-source hold bypasses the
 * cache. An unchanged look is the same object, so `sameOccupants` can compare by identity. Under vitest every hit is recomputed
 * and a difference throws (`abilityCacheChecking`). Treat the result as read-only.
 */
export function othersLookCached(player: Player, gameData: GameData): OthersLook {
  if (player.dynamicSources) return othersLook(player, gameData);
  const extra = lookExtra(player);
  const c = lookCache.get(player);
  if (c && c.extra === extra && inputsMatch(player, c.inputs)) {
    if (abilityCacheChecking()) {
      const fresh = JSON.stringify(othersLook(player, gameData));
      if (fresh !== JSON.stringify(c.look)) throw new Error(`othersLookCached: stale look for ${player.name}: ${JSON.stringify(c.look)} vs ${fresh}`);
    }
    return c.look;
  }
  const look = othersLook(player, gameData);
  lookCache.set(player, { inputs: readInputs(player), extra, look });
  return look;
}
