/**
 * SYS-platform-beta/bots-starter-kit (ADR-0031 d8, s498): a bot buys a weapon and body armour its class can use, as a
 * player does once the coins are in. An addition that was never in the game, so every number here is a host choice; the
 * game rules it leans on are the game's own: `_USER_CAN_USE` (`userCanUse`), the strength a weapon asks (`reqStr`), the
 * shop's buy price (`shopBuyPrice`), and d9 (a bot never keeps an item with a game-wide limit).
 *
 * The server works the kit out as a session starts (`startBotSession`) and hands it to the runner as `settings.kit`; the
 * runner withdraws, walks to the nearest shop that sells the item, buys it and wields or wears it (web-client nav/travel.ts).
 * Only an empty slot gets an item: a bot with a weapon in hand keeps it. Upgrades as it levels are
 * SYS-platform-beta/bots-gear-upgrades.
 */
import type { Player } from "../../types/player.js";
import type { GameData, ItemTemplate, ShopItem } from "../../types/templates.js";
import { userCanUse } from "../../commands/equip.js";
import { costInCopper, shopBuyPrice, totalCopperOnHand } from "../../commands/currency.js";
import { roomLevelCapBars } from "../../commands/move.js";
import { trainingCost } from "../../player/leveling.js";
import { passesExit } from "../../content/exitReach.js";
import { BOT_POCKET_UNTIL } from "./governor.js";
import { isMartialArtsClass } from "../../combat/fighter.js";
import { roomKey } from "../../types/templates.js";
import { worldAnchors } from "../../data/worldData.js";
import { ABL_GENLIGHT, ABL_LEARN_SPELL } from "@lazarus/game-model";

/** One thing to buy: the name `buy` takes, the most it costs at any of the rooms, those shop rooms (`map:room`, the
 *  runner's room keys), and how it goes on. */
export interface BotKitItem {
  item: string;
  copper: number;
  rooms: string[];
  /** wield a weapon, wear armour, read a spell scroll (learns it: commands/consume.ts ability 42), light a light source. */
  verb: "wield" | "wear" | "read" | "light";
  /** A light: bought only when the run's loop has a room too dark to see in (the runner's `darkRooms`). */
  dark?: true;
}

/** Body armour's slot (`wornOn` 11: robes, tunics, hauberks). */
export const BOT_KIT_ARMOUR_SLOT = 11;
/** Off-hand (a shield) and the other armour slots a bot fills after a death: head, hands, legs, feet, off-hand. */
const BOT_KIT_SHIELD_SLOT = 12;
const BOT_KIT_SLOTS: readonly number[] = [2, 3, 9, 5, BOT_KIT_SHIELD_SLOT];
/** The share of the bot's coins (purse and bank) the weapon may take; the armour gets the rest. A host choice. */
export const BOT_KIT_WEAPON_SHARE = 0.5;
/**
 * The most the whole kit may weigh, as a share of the bot's carry capacity (s504: 0.18 -> 0.25 so most bots wear the whole
 * padded set). The bot banks coins at 30% encumbrance (BOT_RUN_SETTINGS), so 5% is left for coins and a loaded bot stays
 * under 33%, where its dodge drops. The weapon is picked first; armour gets the weight left. Host choices (ADR-0031 d8).
 */
// cap: internal bot kit weight share: 33% dodge threshold minus 30% bank mark (ADR-0031)
export const BOT_KIT_MAX_WEIGHT_SHARE = 0.25;
/**
 * SYS-platform-beta/bots-newhaven-start (owner s504): a new character starts in Newhaven (START_ROOM), whose own shops
 * (SHOP_SPECIFIC, type 10) sell its starter gear for nothing: a club and a quarterstaff, the padded set, a torch, and the
 * level-1 spell scrolls (only spells above level 1 cost coins there, and less than in Silvermere). A player outfits there
 * first; so does a bot. The starter shops are found from the data: type-10 shop rooms within this many moves of START_ROOM.
 */
export const BOT_STARTER_RADIUS = 4;
const SHOP_SPECIFIC = 10;
/** Item types: weapon 1, armour 0, light 6, scroll 9. */
const T_ARMOUR = 0, T_WEAPON = 1, T_LIGHT = 6, T_SCROLL = 9;
/** Shops that don't sell gear: healer 5, bank 7, trainer 8, gang shop 11 (its own stock), deed 12. */
export const NOT_GEAR_SHOPS = new Set([5, 7, 8, 11, 12]);

/** A gear item, its dearest price and the shop rooms (`map:x`) selling it. */
export interface Offer {
  template: ItemTemplate;
  copper: number;
  rooms: string[];
}

/**
 * Whether a shop's line has the item on the shelf when the world starts (SYS-platform-beta/scenario-kit-shop-stock): shipped
 * stock, or none but a boot top-up that always comes (world/shopRestock.ts: interval 0, chance 100). `maxQuantity` alone also
 * counts the lines a shop only fills by buying the item from a player, or by a rare restock (the darkwood ring: 3% every 8 hours).
 */
export function startsInStock(line: ShopItem): boolean {
  return line.maxQuantity > 0 && (line.quantity > 0 || (line.restockRate === 0 && line.restockChance >= 100 && line.restockAmount > 0));
}

/** Every item a shop room starts with on its shelf, at its dearest price there for this player's charm, with the rooms. */
function offers(p: Player, data: GameData, only?: ReadonlySet<string>): Offer[] {
  const out = new Map<number, Offer>();
  for (const room of data.rooms.values()) {
    if (room.roomType !== 1 || room.shopNum <= 0) continue;
    if (only && !only.has(roomKey(room.coords))) continue;
    const shop = data.shops.get(room.shopNum);
    if (!shop || NOT_GEAR_SHOPS.has(shop.shopType)) continue;
    for (const slot of shop.items) {
      const template = data.items.get(slot.itemId);
      if (!template || !startsInStock(slot)) continue;
      const copper = shopBuyPrice(costInCopper(template.cost, template.costType), shop.markup, p.stats.chr);
      const key = `${room.coords.map}:${room.coords.x}`;
      const o = out.get(template.id);
      if (o) {
        o.copper = Math.max(o.copper, copper);
        if (!o.rooms.includes(key)) o.rooms.push(key);
      } else out.set(template.id, { template, copper, rooms: [key] });
    }
  }
  return [...out.values()];
}

/**
 * The shop rooms the bot can walk to from where it stands, by the engine's own exit tests (content/exitReach.ts): its level,
 * class, race, strength and purse; no keys, levers or quest doors. At level 4 Newhaven's gates shut, so its free gear is no
 * offer any more (SYS-platform-beta/bots-death-recovery: every bot of level 4 and up hunted bare after a death).
 */
function shopsInReach(p: Player, data: GameData): Set<string> {
  const out = new Set<string>();
  const from = data.rooms.get(roomKey(p.room));
  if (!from) return out;
  const who = { level: p.level, classId: p.classId, raceId: p.raceId, str: p.stats.str, copper: totalCopperOnHand(p), hp: p.maxHp };
  const messages = data.messages as unknown as Parameters<typeof passesExit>[2];
  const seen = new Set([from]);
  for (const room of seen) { // a Set walk sees what is added
    if (room.roomType === 1 && room.shopNum > 0) out.add(roomKey(room.coords));
    for (const e of room.exits) {
      const to = data.rooms.get(roomKey(e.destination));
      if (to && !seen.has(to) && passesExit(who, e, messages) && !roomLevelCapBars(to, p.level)) seen.add(to);
    }
  }
  return out;
}

/** Starter-town shop rooms: type-10 shops within BOT_STARTER_RADIUS moves of the world's start room (any exit, ignoring gates). */
function starterRooms(data: GameData): Set<string> {
  const start = data.rooms.get(roomKey(worldAnchors(data).startRoom));
  const seen = new Set<string>();
  const out = new Set<string>();
  if (!start) return out;
  let frontier = [start];
  seen.add(roomKey(start.coords));
  for (let depth = 0; depth <= BOT_STARTER_RADIUS && frontier.length > 0; depth++) {
    const next: typeof frontier = [];
    for (const room of frontier) {
      const shop = room.roomType === 1 && room.shopNum > 0 ? data.shops.get(room.shopNum) : undefined;
      if (shop?.shopType === SHOP_SPECIFIC) out.add(roomKey(room.coords));
      for (const e of room.exits) {
        const k = roomKey(e.destination);
        const r = data.rooms.get(k);
        if (r && !seen.has(k)) { seen.add(k); next.push(r); }
      }
    }
    frontier = next;
  }
  return out;
}

/** The best by `score` that `budget` covers (cheaper on a tie); none covered, the cheapest (better on a tie). */
function pick(list: readonly Offer[], budget: number, score: (t: ItemTemplate) => number): Offer | null {
  const byValue = [...list].sort((a, b) => score(b.template) - score(a.template) || a.copper - b.copper);
  return byValue.find((o) => o.copper <= budget) ?? [...list].sort((a, b) => a.copper - b.copper || score(b.template) - score(a.template))[0] ?? null;
}

/** An item the bot may carry and use now: no game-wide limit (d9), gettable, its strength, `_USER_CAN_USE`. */
function botCanUse(p: Player, data: GameData, t: ItemTemplate): boolean {
  return t.gameLimit === 0 && t.gettable && t.reqStr <= p.stats.str && userCanUse(p, t, data).ok;
}

/**
 * The paid gear any shop sells that the bot can use (the fallback pick's list), each with its dearest price: the soak rig
 * kits its seeded characters for their level from it (harness/soak/population.ts, SYS-platform-beta/load-bot-mix-level).
 */
export function botGearOffers(p: Player, data: GameData): Offer[] {
  return offers(p, data).filter((o) => o.template.cost > 0 && botCanUse(p, data, o.template));
}

/**
 * Whether the bot has no weapon in hand, for whatever reason (no coins, sold out, no way to a shop, lost or broken): it hunts
 * only the weakest monsters until it wields one (governor.ts `botUnarmedPicks`). A martial-arts class fights unarmed on
 * purpose, and under BOT_POCKET_UNTIL a bot hunts nothing stronger anyway. SYS-platform-beta/bots-death-recovery.
 */
export function botUnarmed(p: Player, data: GameData): boolean {
  return !p.weapon && p.level >= BOT_POCKET_UNTIL && !isMartialArtsClass(data.classes.get(p.classId) ?? null);
}

/** Other weapons a kit names, for when the first can't be had (sold out, no way there). */
// cap: internal bot kit tuning: each is a walk to a shop, and after them the bot plans again within BOT_REST_MS
export const BOT_KIT_SPARE_WEAPONS = 3;

/** A two-handed weapon (`weaponType` 1 and 3) leaves no hand for a shield. */
const twoHanded = (t: ItemTemplate | undefined): boolean => t?.weaponType === 1 || t?.weaponType === 3;

/**
 * The kit for the bot, in the order a player would see to it (owner s504): Newhaven's free starter gear first (weapon,
 * then armour for each empty slot, most AC per weight first), the level-1 spell scrolls its class can learn and doesn't
 * know (free first, a paid one when its coins cover it), and a light for a dark loop (a lantern when its coins cover one,
 * else the free torch). Only shops it can walk to now count (`shopsInReach`), so a bot that lost its gear past Newhaven buys
 * from the shops around it (SYS-platform-beta/bots-death-recovery): the weapon and body armour first, wanted even when its
 * coins don't cover them yet (the run saves up), then the other `BOT_KIT_SLOTS` its coins cover, and a light. No martial-arts
 * weapon, nothing with a game-wide limit, the kit at most BOT_KIT_MAX_WEIGHT_SHARE of its capacity. `wealth` is its copper
 * on hand and in the bank.
 */
export function botKit(p: Player, data: GameData, wealth: number): BotKitItem[] {
  // A free item is no shop's stock outside the starter town (the arena store's pig on a spit, sysop and recycler shops).
  const canUse = (t: ItemTemplate) => botCanUse(p, data, t);
  const reach = shopsInReach(p, data);
  const starter = offers(p, data, new Set([...starterRooms(data)].filter((k) => reach.has(k)))).filter((o) => canUse(o.template));
  const all = offers(p, data, reach).filter((o) => o.template.cost > 0 && canUse(o.template));
  const out: BotKitItem[] = [];
  let left = wealth;
  let lift = p.maxEncumbrance * BOT_KIT_MAX_WEIGHT_SHARE;
  const take = (o: Offer, verb: BotKitItem["verb"], extra?: Partial<BotKitItem>) => {
    out.push({ item: o.template.name, copper: o.copper, rooms: o.rooms, verb, ...extra });
    if (o.copper <= left) left -= o.copper;
    if (verb === "wield" || verb === "wear") lift -= o.template.weight;
  };
  const avg = (t: ItemTemplate) => t.minDamage + t.maxDamage;
  // A martial-arts class (Punch, ability 29) fights unarmed, better than with a starter weapon: no weapon.
  if (!p.weapon && !isMartialArtsClass(data.classes.get(p.classId) ?? null)) {
    const free = starter.filter((o) => o.template.type === T_WEAPON && o.copper === 0 && o.template.weight <= lift);
    const paid = all.filter((o) => o.template.type === T_WEAPON && o.template.weight <= lift);
    const w = free.length > 0 ? pick(free, 0, avg) : pick(paid, wealth * BOT_KIT_WEAPON_SHARE, avg);
    if (w) take(w, "wield");
    if (w && free.length === 0) {
      // Those another shop sells first: the first one's shop may be the trouble. The run stops at the first it wields.
      const elsewhere = (o: Offer) => Number(o.rooms.some((r) => !w.rooms.includes(r)));
      const spares = paid.filter((o) => o.template.name !== w.template.name && o.copper <= wealth * BOT_KIT_WEAPON_SHARE)
        .sort((a, b) => elsewhere(b) - elsewhere(a) || avg(b.template) - avg(a.template) || a.copper - b.copper);
      for (const o of spares.slice(0, BOT_KIT_SPARE_WEAPONS)) out.push({ item: o.template.name, copper: o.copper, rooms: o.rooms, verb: "wield" });
    }
  }
  const filled = new Set(p.equipment.map((e) => (e ? data.items.get(e.templateId)?.wornOn : undefined)).filter((n): n is number => !!n));
  const freeArmour = starter
    .filter((o) => o.template.type === T_ARMOUR && o.copper === 0 && o.template.wornOn > 0 && !filled.has(o.template.wornOn))
    .sort((a, b) => b.template.acValue / Math.max(1, b.template.weight) - a.template.acValue / Math.max(1, a.template.weight) || b.template.acValue - a.template.acValue);
  // Body armour first (the most AC), then the rest by AC per weight.
  freeArmour.sort((a, b) => Number(b.template.wornOn === BOT_KIT_ARMOUR_SLOT) - Number(a.template.wornOn === BOT_KIT_ARMOUR_SLOT));
  for (const o of freeArmour) {
    if (filled.has(o.template.wornOn) || o.template.weight > lift) continue;
    take(o, "wear");
    filled.add(o.template.wornOn);
  }
  if (!filled.has(BOT_KIT_ARMOUR_SLOT)) {
    const a = pick(all.filter((o) => o.template.type === T_ARMOUR && o.template.wornOn === BOT_KIT_ARMOUR_SLOT && o.template.weight <= lift), left, (t) => t.acValue);
    if (a) take(a, "wear");
  }
  // The other slots, past the starter town only, from the coins left once its next training (at list price) is kept: each the
  // best its share of them covers, none if it covers none.
  const spare = starter.length > 0 ? 0 : Math.max(0, left - trainingCost(p.level));
  const before = left;
  const held = out.find((k) => k.verb === "wield")?.item ?? (p.weapon ? data.items.get(p.weapon.templateId)?.name : undefined);
  const bothHands = held !== undefined && twoHanded([...data.items.values()].find((t) => t.name === held));
  const open = BOT_KIT_SLOTS.filter((n) => !filled.has(n) && !(n === BOT_KIT_SHIELD_SLOT && bothHands));
  open.forEach((slot, i) => {
    const share = (spare - (before - left)) / (open.length - i);
    const a = all.filter((o) => o.template.type === T_ARMOUR && o.template.wornOn === slot && o.template.acValue > 0 && o.template.weight <= lift && o.copper <= share)
      .sort((x, y) => y.template.acValue - x.template.acValue || x.copper - y.copper)[0];
    if (!a) return;
    take(a, "wear");
    filled.add(slot);
  });
  // Spell scrolls: one per spell it can learn now and doesn't know (canUse refuses a spell above its level), free first.
  const known = new Set(p.spellbook.filter((id): id is number => !!id));
  const taught = new Set<number>();
  const scrolls = starter.filter((o) => o.template.type === T_SCROLL).sort((a, b) => a.copper - b.copper);
  for (const o of scrolls) {
    const spell = o.template.abilities.find((ab) => ab.id === ABL_LEARN_SPELL)?.value;
    if (spell === undefined || known.has(spell) || taught.has(spell) || o.copper > left) continue;
    if (!data.spells.has(spell)) continue;
    taught.add(spell);
    take(o, "read");
  }
  // A light, for a dark loop only: a lantern when the coins left cover one, else the free torch.
  const lights = starter.filter((o) => o.template.type === T_LIGHT).sort((a, b) => b.copper - a.copper);
  const paid = all.filter((o) => o.template.type === T_LIGHT && o.template.abilities.some((x) => x.id === ABL_GENLIGHT && x.value > 0))
    .sort((a, b) => a.copper - b.copper);
  const light = lights.find((o) => o.copper > 0 && o.copper <= left) ?? lights.find((o) => o.copper === 0) ?? paid[0];
  if (light) take(light, "light", { dark: true });
  return out;
}
