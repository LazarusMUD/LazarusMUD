import { whoEvilBands } from "@lazarus/automation/nav/alignment";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { hereList, bareName } from "@lazarus/automation/model/occupants";
import { strangers } from "@lazarus/automation/model/party";
import { isMartialClass } from "../automation/profile.js";
import { canSneakWith } from "@lazarus/automation/nav/settingsModel";
import { type CatalogItem, type NavCatalog } from "@lazarus/automation/nav/catalog";
import { trainCost, trainersFor, type Destination } from "@lazarus/automation/nav/destinations";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { approachGoals, loopDistance } from "@lazarus/automation/nav/families";
import { getQuestFloors } from "./questStore.js";
import { type Traveller } from "@lazarus/automation/nav/route";
import { spawnWaitMs, type TravelSettings, type TravelTarget, type TravelView } from "@lazarus/automation/nav/travel";
import { windowOverFor } from "@lazarus/automation/nav/classWindow";
import { classIdOf } from "@lazarus/automation/nav/classId";
import { gateDropOffers } from "@lazarus/automation/nav/gateDrops";
import { carriedCounts } from "./travelPlan.js";

/**
 * What a run's runner is given from the game state: its target, the traveller and the view of the room.
 * Moved whole out of `useTravel.ts` (`SYS-platform-beta/hot-file-splits-second-tier`); no React.
 */

/**
 * A picked entry's runner target: a destination's rooms, or a loop's steps with its class trainers, their fees and the
 * banks. Shared by the tab (`start`) and the headless runner (ADR-0027), so both walk the same run.
 */
/** A loop run's key droppers' lairs (`gateDropOffers` as under `seen`): its gate's and every key item's; none when there are none. */
function loopKeyOffers(entry: LoopEntry, catalog: NavCatalog | null): { gateOffers?: ReturnType<typeof gateDropOffers> } {
  const offers = gateDropOffers(entry, "seen", catalog?.spawnTable, undefined, catalog?.keyDrops);
  return offers.length ? { gateOffers: offers } : {};
}

/** The class part of a Traveller: the name the game printed, its world id when the catalogue's class list holds it, and its fight window. */
export function classOfState(className: string, world?: Pick<NavCatalog, "classes" | "classWindows"> | null): Pick<Traveller, "className" | "classId" | "fightOver"> {
  const classId = classIdOf(world?.classes, className);
  return { className, ...(classId !== undefined ? { classId } : {}), fightOver: windowOverFor(world?.classWindows, classId) };
}

export function travelTarget(
  p: { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry }, catalog: NavCatalog | null, className: () => string,
): TravelTarget {
  return p.kind === "destination"
    ? { kind: "destination", name: p.entry.name, goals: p.entry.rooms, ...(p.entry.avoid ? { avoid: p.entry.avoid } : {}), ...(p.entry.leaveNow ? { leaveNow: true } : {}) }
    : {
        kind: "loop", name: p.entry.name, steps: p.entry.steps, approach: approachGoals(p.entry),
        // nav-gated-loop-drop-steer (owner s763), nav-loop-key-drop-steer (owner s769: every key): added under LOOPDROPS `seen` only.
        ...loopKeyOffers(p.entry, catalog),
        trainers: (level: number) => trainersFor(catalog?.trainers ?? [], { className: className(), classId: classIdOf(catalog?.classes, className()) }, level),
        trainCost: (level: number, room: string) => {
          const t = catalog?.trainers?.find((x) => x.room === room && x.min <= level + 1 && level + 1 <= x.max);
          return t ? trainCost(level, t.markup) : 0;
        },
        banks: (catalog?.destinations ?? []).filter((d) => d.kind === "bank").flatMap((d) => d.rooms),
        spawnWait: (room: string) => spawnWaitMs(catalog?.spawnTable, room),
      };
}

/**
 * Whether the run has a light (`Traveller.light`, nav-route-dark-search-exit): a light in the kit (lit once a room is too
 * dark), or a Light rule whose spell the character knows (`automation/buffs.ts` casts it in the dark). Unknown until the
 * spellbook arrives, unless the kit settles it.
 */
export function lightOf(state: Pick<GameState, "spells">, settings: Pick<TravelSettings, "kit" | "buffs">): boolean | undefined {
  if (settings.kit.some((k) => k.verb === "light")) return true;
  if (!state.spells) return undefined;
  const lights = new Set(state.spells.filter((sp) => sp.lights === true).map((sp) => sp.short.toLowerCase()));
  return settings.buffs.some((b) => b.target !== "members" && lights.has(b.spell.trim().toLowerCase()));
}

/** The catalogue's lights by lower-cased name, per item list (auto-combat asks each update: automation-carried-light). */
const lightsOf = new WeakMap<readonly CatalogItem[], Map<string, CatalogItem>>();

/**
 * The strongest light the character carries (`Traveller.lamp`, nav-light-buy-on-way), by the catalogue's item lights
 * (`CatalogItem.light`); undefined with none, or with a catalogue too old to say.
 */
export function lampOf(state: Pick<GameState, "inventory">, items: readonly CatalogItem[] | undefined): { item: string; light: number } | undefined {
  if (!items) return undefined;
  let lights = lightsOf.get(items);
  if (!lights) lightsOf.set(items, (lights = new Map(items.filter((i) => i.light).map((i) => [i.name.toLowerCase(), i]))));
  let best: { item: string; light: number } | undefined;
  for (const it of state.inventory) {
    const l = lights.get(it.name.toLowerCase());
    if (l?.light && (!best || l.light > best.light)) best = { item: l.name, light: l.light };
  }
  return best;
}

/**
 * What the route search knows of the character, from the game state (and the run's settings, for its light). `items`: the
 * catalogue's items, for a carried light (`lampOf`).
 */
/** `world`: the catalogue's class list and class windows; the character's class id is read from its class name against it (client-class-gates-by-id). */
export function travellerOf(state: GameState, settings?: Pick<TravelSettings, "kit" | "buffs">, items?: readonly CatalogItem[], world?: Pick<NavCatalog, "classes" | "classWindows"> | null): Traveller {
  const light = settings ? lightOf(state, settings) : undefined;
  const lamp = lampOf(state, items);
  const keptNames = new Set((items ?? []).filter((i) => i.kept).map((i) => i.name.toLowerCase()));
  const kept = [...new Set(state.inventory.map((i) => i.name.toLowerCase()).filter((n) => keptNames.has(n)))];
  // The alignment word from the character's own `who` row (the entry `who`, TerminalPage primeRef).
  const bands = whoEvilBands(state.playersOnline, state.characterName);
  // The quest stages the stream saw this character reach (nav/questLearn.ts, nav-quest-step-earned).
  const quest = getQuestFloors(state.characterName);
  return {
    ...(Object.keys(quest).length ? { questFloor: quest } : {}),
    ...(state.className ? classOfState(state.className, world) : {}),
    ...(state.race ? { race: state.race } : {}),
    ...(state.level > 0 ? { level: state.level } : {}),
    ...(state.copper !== null ? { copper: state.copper } : {}),
    // Keys ride on the key ring, not in the inventory list (`carriedCounts`).
    items: [...state.inventory, ...state.keys].map((i) => i.name),
    ...(state.caps ? { picklock: state.caps.includes("picklock") } : {}),
    // Door odds (nav-door-odds-from-stats) and lasting sight (nav-dark-search-race-sight), from the `self` push.
    ...(state.doorStats ? { str: state.doorStats.str, picklocks: state.doorStats.picklocks } : {}),
    ...(state.sight !== undefined ? { sight: state.sight } : {}),
    ...(state.traps !== undefined ? { traps: state.traps } : {}),
    ...(state.agility !== undefined ? { agi: state.agility } : {}),
    ...(state.maxHp > 0 ? { maxHp: state.maxHp } : {}),
    ...(bands ? { evilBands: bands } : {}),
    ...(light !== undefined ? { light } : {}),
    ...(lamp ? { lamp } : {}),
    ...(kept.length ? { keptItems: kept } : {}),
  };
}

/**
 * What the runner reads from the game state. `companions`: lower-cased given names of the account's other characters in
 * this window (companions.md §3.3): they are no strangers, so Come to Me does not stop beside the one it walks to.
 */
/** The hardest blow any of these monsters has landed this session (`GameState.hardestHits`), or undefined. */
function hardestHere(state: GameState, hostile: readonly string[]): number | undefined {
  const most = Math.max(0, ...hostile.map((m) => state.hardestHits?.[m.toLowerCase()] ?? 0));
  return most > 0 ? most : undefined;
}

export function travelView(state: GameState, companions: readonly string[] = []): TravelView {
  const here = hereList(state);
  return {
    room: state.currentRoomId,
    hp: state.hp,
    blind: state.blind,
    cannotAct: state.cannotAct,
    refusedLines: state.refusedLines,
    afraid: state.afraid,
    maxHp: state.maxHp,
    ma: state.ma,
    maxMa: state.maxMa,
    kai: state.poolLabel === "KAI", martialClass: isMartialClass(state.caps),
    inCombat: state.inCombat,
    resting: state.resting,
    meditating: state.meditating,
    ...(state.caps ? { canMeditate: state.caps.includes("meditate") } : {}),
    strangers: strangers(here.players.map(bareName), state.party).filter((p) => !companions.includes(p.toLowerCase())),
    roomPlayers: here.players.map(bareName),
    playerAttacks: state.playerAttacks,
    playerAttacker: state.lastPlayerAttacker,
    unseenBlows: state.unseenBlows,
    unseenAttacker: state.unseenAttacker,
    strikes: state.strikes,
    struckBy: state.struckBy,
    party: state.party,
    partyWaits: state.partyWaits,
    partyResumes: state.partyResumes,
    playerDrops: state.playerDrops, invitesReceived: state.invitesReceived,
    monsters: here.monsters,
    // Absent hostile list = not known, so any may attack (occupants.ts).
    hostile: here.hostile ? here.hostile.map((i) => here.monsters[i]).filter(Boolean) : here.monsters,
    hardestHit: hardestHere(state, here.hostile ? here.hostile.map((i) => here.monsters[i]).filter(Boolean) : here.monsters),
    ground: state.itemsOnGround,
    kills: state.lastKill?.n ?? 0,
    killRoom: state.lastKill?.room ?? null,
    weight: state.weight,
    purse: state.purse,
    bankDeposit: state.bankDeposit,
    carried: carriedCounts(state),
    carriedSeen: state.inventorySeen,
    backstabRefused: state.backstabRefused,
    heardCount: state.heardCount,
    heardTail: state.heardTail,
    exits: state.exits,
    weapon: state.weapon,
    weaponKnown: state.weaponKnown,
    wornOff: state.wornOff,
    upLines: state.upLines,
    upSpells: state.upSpells,
    castFails: state.castFails,
    castLocks: state.castLocks,
    tooDark: state.tooDark,
    blindLooks: state.blindLooks,
    unreadRooms: state.unreadRooms,
    roomDark: state.roomDark,
    litLight: state.litLight,
    castsTyped: state.castsTyped,
    lightCalls: state.lightCalls,
    partyBuffs: state.partyBuffs,
    partyAils: state.partyAils, cureAsks: state.cureAsks,
    doorCalls: state.doorCalls, trapCalls: state.trapCalls, searchCalls: state.searchCalls, exitCalls: state.exitCalls,
    self: state.characterName, coinsPickedUp: state.coinsPickedUp, shareCalls: state.shareCalls,
    banked: state.xpBanked, levelBank: state.serverOptions?.levelBank ?? 3, trainCalls: state.trainCalls, trainedCalls: state.trainedCalls,
    fundCalls: state.fundCalls,
    bankCalls: state.bankCalls,
    castRefused: state.castRefused,
    weaponNoEffect: state.weaponNoEffect,
    spellNoEffect: state.spellNoEffect,
    // automation-item-use: what `use` said back, and the carried items (an emptied item is skipped until the next logon).
    inventory: state.inventory, inventorySeen: state.inventorySeen, itemEmpty: state.itemEmpty, itemMissing: state.itemMissing, useRefused: state.useRefused,
    // automation-cures-beyond-poison-review (b): held/blind signs and what each Cure Item cures (owner picks s686).
    itemCures: state.itemCures, heldMoves: state.heldMoves, freedLines: state.freedLines, deaths: state.sessionDeaths,
    castLands: state.castLands, noEffect: state.roomNoEffect, foeCondition: state.enemyCondition, foeTier: state.enemyTier, foeConditionOf: state.enemyConditionOf, conditionLines: state.conditionLines,
    tooSick: state.tooSick,
    ill: state.illLines,
    statsAltered: state.statsAltered,
    getNoMatch: state.getNoMatch,
    carryRefused: state.carryRefused,
    ownSwings: state.ownSwings,
    shieldBlocks: state.shieldBlocks,
    blockingShield: state.blockingShield,
    linesDone: state.linesDone,
    relinks: state.relinks,
    sneaking: state.sneaking,
    sneakBlocked: state.sneakBlocked,
    canSneak: canSneakWith(state.caps),
    spells: state.spells ?? [],
    level: state.level,
    // xpLevelTotal stays 0 until the engine's first `exp` push.
    xpNeeded: state.xpLevelTotal > 0 ? state.xpNeeded : null,
  };
}

/**
 * Steps to reach where the loop's plan starts (`loopDistance`), for the row; null when Start would refuse the loop: no walk
 * there, a lap the character has outgrown (`lapOutgrown`), or one no errand opens (`loopShut`). The one measure for the area lists, pinned rows and Nearby and
 * For You (SYS-platform-beta/travel-area-list-outgrown-loop-steps: the area list showed steps for the levels 1-10 Crypt to a
 * level 12). A loop's length itself is shown on the confirmation.
 */
export function travelDistance(travel: { distanceTo: (rooms: readonly string[]) => number | null; outgrown: (steps: LoopEntry["steps"]) => boolean; shut: (l: LoopEntry) => string | null }, l: LoopEntry): number | null {
  if (travel.outgrown(l.steps)) return null;
  const steps = loopDistance(l, travel.distanceTo); // where the plan starts (a gated lap's first room), not any lap room
  return steps === null || travel.shut(l) ? null : steps;
}
