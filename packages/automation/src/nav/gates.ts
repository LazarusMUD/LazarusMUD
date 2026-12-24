/**
 * What it takes to go through an exit (`SYS-platform-beta/nav-route`), worked out at build time from the
 * exit's type and para fields so the route search can judge it for a character. The rules are the
 * engine's, which are DLL-sourced: `commands/move.ts` `checkExitType` and `exitPassesMoveGate`,
 * `commands/doors.ts` (open, bash), `commands/search.ts` (hidden exits), `commands/textExits.ts` (typed
 * phrases), summarised in `mmud/docs/systems/exit-types.md`. Names, not ids, so the client can compare
 * them with what the game shows (the character's class and race, item names).
 */

import type { DriftHurt } from "./roomDrift.js";

/** Exit fields this reads, as in `rooms.json`. */
export interface GateExit {
  type: number;
  para1?: number;
  para2?: number;
  para3?: number;
  para4?: number;
}

export type ExitGate =
  /**
   * Type 7 / 0xb: may be closed or bolted; `open`, then `bash` (doors.ts: bash works on these only). `mod`: para2, added
   * to STR for a bash (`GENRDN(0,100) < STR + para2`, F-057) and to Picklocks for a pick (picklock.ts); always set on a
   * 7 / 0xb (0 included), absent on a type-2 closed door (`open` alone), so the route can judge the odds
   * (`SYS-platform-beta/nav-door-odds-from-stats`). A lever toggles some (`SYS-platform-beta/nav-remote-door-toggles`,
   * engine textExits.ts toggleRemoteDoor): `lever`, the phrases typed in this room that do; `remote`, the ones typed in
   * other rooms (any one, `RemoteLock.toggle`). A toggle shuts an open door, so the move is always tried first.
   * `key`: the key item that unlocks it (`use <key> <dir>`, engine keyUnlock.ts, F-164): para4 on a 7 / 0xb, para1 on a
   * type 2 (`SYS-platform-beta/travel-route-keys`). Set only for an item of type 7, the one type `use` hands a direction to.
   */
  | { k: "door"; bolted: boolean; mod?: number; lever?: Opener[]; remote?: RemoteLock; key?: string; keyId?: number }
  /** Type 3: the mover must carry the item (`para1`). */
  | { k: "key"; item: string }
  /** Type 4: `gold` in gold (move.ts: para1 sits in the gold pair). */
  | { k: "toll"; gold: number }
  /**
   * Type 6: walkable now (`search: false`), or found by `search <dir>` first (para1 bit 2, search.ts). `open`: a locked
   * one that typed phrases in the same room unlock (`openers`), each a type-0xc exit (textExits.ts remoteAction), in turn.
   * `dark`: a `search` exit in a room whose own light is under 0: the room's light. Search there fails when the light plus
   * the searcher's sight (`Traveller.sight`) is under `DARK_BELOW` (engine `commands/search.ts`, "too dark"), so the route
   * takes it then only for a traveller with a light (`SYS-platform-beta/nav-route-dark-search-exit`,
   * `nav-dark-search-race-sight`).
   */
  | { k: "hidden"; search: boolean; open?: Opener[]; remote?: RemoteLock; dark?: number }
  /** Type 0xa: walking is refused; the typed phrase (message record `para1`, line 1) moves you. */
  | { k: "text"; phrase: string }
  /**
   * Types 0xd / 0xe: only `allow` passes, or everyone but `deny`. `id`: that class's or race's id in the world, which a class
   * gate is judged by when the character's is known (SYS-platform-beta/client-class-gates-by-id); the names are its words.
   */
  | { k: "class" | "race"; allow?: string; deny?: string; id?: number }
  /**
   * Type 0x10 with a relock count: the engine flips it shut and open every `every` seconds (`exitRelock.ts` toggleExit,
   * 300 s x para2), telling the room message para1's line 1 or 2. The layout knows only its boot state (open), so a
   * refusal means it is in a shut phase, which lasts at most `every` (SYS-platform-beta/nav-timed-portal-wait).
   */
  | { k: "timed"; every: number }
  /** Type 0xf: level bounds (0 = none). */
  | { k: "level"; min: number; max: number }
  /** Type 0x14: evil points within [min, max]. */
  | { k: "alignment"; min: number; max: number }
  /** Types 9 / 0x18 armed (state 0 or 3): it springs, hurting, and you go through. */
  | { k: "trap" }
  /**
   * Type 0x16: casts a spell on whoever goes through. `lands`: para2's spell teleports to a fixed room
   * (abilities 140 room + 141 map, `world/roomCast.ts`), so the move ends there, not in the exit's room.
   */
  | {
      k: "spell";
      lands?: { map: number; room: number };
      /**
       * One outcome of a block the spell runs (`roomDrift.ts` spellBranches): what the mover must carry or not carry
       * for this landing. The exit is split into one edge per outcome (`rooms-layout.ts`).
       */
      needs?: Extract<CommandNeed, { k: "carry" }>[];
    }
  /**
   * Type 2 locked (state 2): `bash` can't (doors.ts: 7 / 0xb only); `picklock` can (picklock.ts Locked: `GENRDN(0,100) <
   * para3 + Picklocks`, Picklocks above 0). `mod`: para3, when not 0. `key`: its key item (para1, type 7), as on `door`.
   */
  | { k: "locked"; mod?: number; key?: string; keyId?: number }
  /**
   * No one walks through: a spell exit (1), a concealed or disarmed-shut exit. `solid`: not a way through at all, even
   * for the search that waives every gate to name a reason: a type-0xc exit is a lever's phrase, and `_MOVE_USER` case 0xc
   * always refuses (engine move.ts `exitPassesMoveGate`).
   */
  | { k: "never"; why: string; solid?: true }
  /**
   * A room special-command teleport (`nav/specialCommands.ts`), not an exit: typing `phrase` moves you to the move's
   * room when its `needs` pass, after every line in `before` (earlier lines the phrase also matches) has failed. `said`:
   * a plain script teleport shows no room, so this line of the script's (`specialCommands.ts` saidAfter) is the sign it landed.
   * `spends`: the move uses up a carried item that is hard to come by (the potion of levitation, `rooms-layout.ts` useMoves),
   * so the route takes it only where no walk does (`route.ts` SPEND_COST).
   */
  | { k: "command"; phrase: string; needs: CommandNeed[]; before?: CommandNeed[][]; said?: string; spends?: true };

/**
 * A typed phrase that unlocks a concealed exit (a type-0xc exit's para1 line 1), and the item it uses up, if any. `needs`:
 * a room script's phrase (`ScriptLever`) runs its line's tests before its `remoteaction` (`nav-sweep-hidden-exit-not-openable`):
 * Travel types it only when they pass (owner s637, "use when earned"); a chance (`skill`) is typed again on a miss. `said`: the
 * line the typist reads when it worked, so a pull in another room than the exit's is known from a miss.
 */
export interface Opener {
  phrase: string;
  item?: string;
  needs?: CommandNeed[];
  said?: string;
}

/**
 * A phrase typed in a room whose special-command script reaches `remoteaction <room> <msg> <code> <exit>` on its line
 * (`perform_special_action` remoteaction, engine quests/script.ts -> textExits.ts remoteExitAction): it opens
 * exit `dir` of `room` on the typist's map with lock code `code`, as a type-0xc exit does. `needs`: the line's tests before it.
 * The Small Pyramid's `say <password>` (12:1188, block 2621) and the Guardroom's `pull winch` (12:2118, block 2551).
 */
export interface ScriptLever {
  phrase: string;
  room: number;
  code: number;
  dir: number;
  needs: CommandNeed[];
  /** What the typist reads as it works (`Opener.said`). */
  said?: string;
}

/** An opener typed in some room (`at`, a room key), maybe not the exit's own (`SYS-platform-beta/nav-remote-openers-elsewhere`). */
export interface RemoteOpener extends Opener {
  at: string;
  /** The room's name, for a refusal that names where the opener is (`SYS-platform-beta/nav-remote-opener-why-text`). */
  place?: string;
}

/**
 * A concealed exit that phrases typed in other rooms unlock (`remoteOpeners`). `id`: the exit, "map:room:direction", the
 * key a route marks it opened by. `via`: every phrase, in an order that works. `anyOrder`: para2 < 0, so any order works.
 * `toggle`: a 7 / 0xb door any one of `via` flips open or shut (`nav-remote-door-toggles`): the route tries the door first.
 */
export interface RemoteLock {
  id: string;
  via: RemoteOpener[];
  anyOrder?: true;
  toggle?: true;
}

/**
 * The bash modifier at or below which no character can bash the door: the highest race STR cap is 150 (Half-Ogre,
 * races.json), and `GENRDN(0,100) < STR + para2` then never passes. Picklocks + para2 is the only other way, and the
 * route doesn't know a character's Picklocks, so it takes such a door as shut: 228 shipped doors, 195 of them -999
 * (the 1:1169 rusted gate). They open from a lever (a type-0xc toggle) or from their far side.
 */
export const UNBASHABLE_MOD = -150;

/** One test of a special-command line before its teleport (`quests/script.ts` runOp), as the route can judge it. */
export type CommandNeed =
  /** minlevel / maxlevel (0 = no bound). */
  | { k: "level"; min: number; max: number }
  /**
   * checkitem (`has`) / failitem (not `has`); a fetch source's `takeitem` too (`taken`: the line uses it up, quests/script.ts
   * takeitem refuses the line when it isn't carried).
   */
  | { k: "carry"; item: string; has: boolean; taken?: true }
  /**
   * `any`: one of these classes (a room spell that sends each class its own way, `route.ts` whyMoves); `allow` is its first.
   * `id` / `anyIds`: the same classes by world id, judged by id when the character's is known (client-class-gates-by-id).
   */
  | { k: "class" | "race"; allow: string; any?: string[]; id?: number; anyIds?: number[] }
  /** goodaligned / evilaligned: evil points within [min, max]. */
  | { k: "alignment"; min: number; max: number }
  /** price, in copper (host.ts canAfford). */
  | { k: "copper"; copper: number }
  /** A cast that hurts the typist on the way (`what` the spell): up to `max` HP, so the route wants more than that. */
  | { k: "damage"; max: number; what: string }
  /** The room must hold no monster: met on the spot (the runner fights first), so the route takes it. */
  | { k: "nomonsters" }
  /**
   * testskill / checkskill (`do_action_skill`). testskill: `genrdn(0, cap) + mod` above the stat fails and runs
   * text block `fail` (genrnd's top is exclusive, so the roll is 0 to cap - 1). checkskill (`min`): a stat under `min` fails.
   * `miss`: where a failed testskill's block moves the typist and the fall it casts there (the rooftop and mine jumps).
   */
  | { k: "skill"; stat: string; cap: number; mod: number; min?: number; miss?: SkillMiss }
  /**
   * checkability (A >= n) / testability (A <= n) / failability (A absent) on a quest stage (abilities 50, 125-134, 152), which
   * the client is never shown: judged by the floor the stream learned (`Traveller.questFloor`, `nav/questLearn.ts` judgeQuest).
   * `cap`: the most the data can ever give the ability (`buildQuestCaps`), when known.
   */
  | { k: "quest"; op: "check" | "test" | "fail"; ability: number; n: number; cap?: number }
  /**
   * A test the route can't judge or shouldn't take on its own (a roll, a quest item used up, a monster needed here). `cast`: a
   * spell the phrase casts on you that takes no HP and moves no one (black gem: blind and confused for 20 rounds), which a run
   * may take once the player accepts it (`Traveller.casts`); `castDoes`: what it does, as the warning says it (107 blinds, 71 confuses; SYS-platform-beta/nav-gated-loop-altar-exit-cast, owner s768 "ask once").
   */
  | { k: "opaque"; why: string; unknown?: boolean; cast?: string; castDoes?: string };

/** A missed jump's outcome (`CommandNeed` skill `miss`): the room its block teleports to, the fall it casts, its first line. */
export interface SkillMiss {
  lands: { map: number; room: number };
  hurt?: DriftHurt;
  said?: string;
}

export interface GateLookups {
  className?: (id: number) => string | undefined;
  raceName?: (id: number) => string | undefined;
  itemName?: (id: number) => string | undefined;
  /** An item's name when it is a key (item type 7, engine keyUnlock.ts KEY_ITEM_TYPE), else undefined. */
  keyName?: (id: number) => string | undefined;
  /** A message record's first line (`messages.json` line1). */
  phrase?: (id: number) => string | undefined;
  /**
   * Where a spell moves whoever it is cast on: a fixed room (abilities 140 + 141), "maybe" (a 148 text block,
   * which can test items, roll or teleport), or undefined when it moves no one.
   */
  spellMoves?: (id: number) => { map: number; room: number } | "maybe" | undefined;
}

/** The engine's `canSee` floor (`commands/light.ts`): a room darker than this shows the too-dark line. */
export const DARK_BELOW = -150;

/**
 * Whether a character sees in a room of this light (`canSee`): the room's light plus lasting sight plus a lit lamp's light
 * reaches `DARK_BELOW`. One rule for a dark search (`judgeGate`) and the loop card's dark note (`darkNote`).
 */
export const seesIn = (room: number, sight = 0, lamp = 0): boolean => room + sight + lamp >= DARK_BELOW;

/** The exit's gate, or undefined for one anyone may walk through. */
export function exitGate(exit: GateExit, look: GateLookups = {}, open?: Opener[], remote?: RemoteLock): ExitGate | undefined {
  // `open` / `remote`: a concealed exit's openers (type 6), or the levers that toggle a 7 / 0xb door.
  const p1 = exit.para1 ?? 0;
  const p2 = exit.para2 ?? 0;
  const p3 = exit.para3 ?? 0;
  // The door's key (keyUnlock.ts): para1 on a type 2, para4 on a 7 / 0xb; only a type-7 item takes a direction.
  const keyId = exit.type === 2 ? p1 : exit.para4 ?? 0;
  const keyName = keyId ? look.keyName?.(keyId) : undefined;
  // keyId: two items can share a name (the stone keys 344 and 1944); a key fetch matches a guard's key by id.
  const key = keyName ? { key: keyName, keyId } : {};
  switch (exit.type) {
    case 1:
      return { k: "never", why: "needs a spell" };
    case 2:
      // The state word is para2: 0 open, 1 closed (`open` opens it), 2 locked. Every shipped one is 2.
      if (p2 === 0) return undefined;
      return p2 === 1 ? { k: "door", bolted: false, ...key } : p3 ? { k: "locked", mod: p3, ...key } : { k: "locked", ...key };
    case 3:
      return p1 === 0 ? undefined : { k: "key", item: look.itemName?.(p1) ?? `item #${p1}` };
    case 4:
      return { k: "toll", gold: p1 };
    case 6:
      // exitPassesMoveGate: passable while para1 has bit 1, 4 or 8; search finds only a bit-2 exit.
      if (p1 & 0x0d) return { k: "hidden", search: false };
      if (p1 & 0x02) return { k: "hidden", search: true };
      if (open?.length) return { k: "hidden", search: false, open };
      return remote ? { k: "hidden", search: false, remote } : { k: "never", why: NO_OPENER_WHY };
    case 7:
    case 0xb:
      // Every 7 / 0xb is bolted after boot (engine exitRelock.ts bootResetExits: word 2), whatever its DAT word. A lever
      // here or elsewhere toggles some, every shipped one unbashable (nav-remote-door-toggles). A key opens 50 shipped
      // unbashable ones (travel-route-keys).
      if (p2 <= UNBASHABLE_MOD && !open?.length && !remote && !keyName) return { k: "never", why: "a door no one can bash open" };
      return { k: "door", bolted: p1 === 2, mod: p2, ...(open?.length ? { lever: open } : remote ? { remote } : {}), ...key };
    case 9:
    case 0x18:
      // Trap state para2: 1 and 4 are an ordinary exit, 0 and 3 spring, 2 is no exit, others hold you.
      if (p2 === 1 || p2 === 4) return undefined;
      // A shut trap a phrase typed in its own room springs (SYS-platform-beta/travel-ornate-tomb-lever-trap): the engine's
      // sweepThroughTrap (textExits.ts) moves each player there down it, hurt up to para1 HP, and
      // shows the room below. Ornate Tomb 6:994 from 6:993 (`concealedOpeners` finds the phrase).
      if (p2 === 2 && open?.length) {
        const o = open[0];
        const needs: CommandNeed[] = [
          ...(o.item ? [{ k: "carry" as const, item: o.item, has: true }] : []),
          ...(o.needs ?? []),
          ...(p1 > 0 ? [{ k: "damage" as const, max: p1, what: "a fall through the trap" }] : []),
        ];
        return { k: "command", phrase: o.phrase, needs };
      }
      return p2 === 0 || p2 === 3 ? { k: "trap" } : { k: "never", why: "a shut trap" };
    case 0xa: {
      const phrase = look.phrase?.(p1)?.trim();
      return phrase ? { k: "text", phrase: phrase.toLowerCase() } : { k: "never", why: "an unknown phrase" };
    }
    case 0xc:
      return { k: "never", why: "a lever's place, not a way through", solid: true };
    case 0xd:
    case 0xe: {
      const k = exit.type === 0xd ? "class" : "race";
      const name = (id: number) => (k === "class" ? look.className?.(id) : look.raceName?.(id)) ?? `#${id}`;
      if (p1 !== 0) return { k, allow: name(p1), id: p1 };
      return p2 !== 0 ? { k, deny: name(p2), id: p2 } : undefined;
    }
    case 0xf:
      return p1 === 0 && p2 === 0 ? undefined : { k: "level", min: p1, max: p2 };
    case 0x10:
      if (p3 !== 0) return { k: "never", why: "guarded" };
      return p2 > 0 ? { k: "timed", every: 300 * p2 } : undefined;
    case 0x14:
      return { k: "alignment", min: p1, max: p2 };
    case 0x16: {
      // move.ts: para1's spell before the move, para2's after it (`spellExitAfter`), so para2's teleport is where
      // the move ends. A text block's outcome isn't known here (the map-12 maze rolls), so the route search doesn't use
      // those exits; one whose lines only test carried items is split into item-gated edges by `rooms-layout.ts`
      // (`spellBranches`; lcssloop 16:2273 e, travel-checkitem-teleport-edge). No shipped para1 spell moves
      // anyone; one that might is taken the same way.
      const before = p1 ? look.spellMoves?.(p1) : undefined;
      const after = p2 ? look.spellMoves?.(p2) : undefined;
      if (before || after === "maybe") return { k: "never", why: "a spell that may move you elsewhere" };
      return after ? { k: "spell", lands: after } : { k: "spell" };
    }
    default:
      // Open (0), message portals (5), add-on exits (8, every add-on unlocked: D-007), and the types with no
      // case in `_MOVE_USER` (0x11, 0x13, 0x15), which fall through to an ordinary move. 0x17 (ability) the
      // engine doesn't gate yet (`SYS-doors/phase2-exit-types`), so it walks there too.
      return undefined;
  }
}

/** A room's exit as `rooms.json` has it, for `concealedOpeners`. */
export interface OpenerExit extends GateExit {
  direction: number;
  destination: { map: number; x: number };
  para4?: number;
}

/**
 * One phrase aimed at an exit (`target`, "map:room:direction"), as `solveLocks` reads it: a type-0xc exit (`leverOf`) or a
 * room script's line (`ScriptLever`). `code`: its lock code (para2 / 10 on a type 0xc).
 */
interface Aimed {
  at: string;
  target: string;
  code: number;
  opener: Opener;
}

/** A type-0xc exit of the room `at` as an aimed phrase, or null when the messages don't hold its phrase. */
function leverOf(at: string, e: OpenerExit, look: GateLookups): Aimed | null {
  const [opener] = openerOf(e, look);
  if (!opener) return null;
  return { at, target: `${e.destination.map}:${e.destination.x}:${(e.para2 ?? 0) % 10}`, code: Math.trunc((e.para2 ?? 0) / 10), opener };
}

/** A room script's phrase (`ScriptLever`) typed in `at` (on map `map`) as an aimed phrase. */
const scriptAimed = (map: number, at: string, l: ScriptLever): Aimed => ({
  at, target: `${map}:${l.room}:${l.dir}`, code: l.code, opener: { phrase: l.phrase, ...(l.needs.length ? { needs: l.needs } : {}), ...(l.said ? { said: l.said } : {}) },
});

/** Every phrase typed in this room aimed at one of its own exits: its type-0xc exits back into it, and its script's (`levers`). */
function ownAimed(map: number, room: number, exits: readonly OpenerExit[], look: GateLookups, levers: readonly ScriptLever[]): Aimed[] {
  const at = `${map}:${room}`;
  const typed = exits.filter((e) => e.type === 0xc && e.para1 && e.destination.map === map && e.destination.x === room).flatMap((e) => leverOf(at, e, look) ?? []);
  return [...typed, ...levers.filter((l) => l.room === room).map((l) => scriptAimed(map, at, l))];
}

/**
 * For each concealed exit of the room at (map, room) (type 6 with lock bits 0x10..0x2000 in para1, no bit 1/2/4/8; a shut trap or a lever door too), the
 * phrases typed in this same room that unlock every lock, in the order that works, keyed by direction. Each phrase is a
 * type-0xc exit of this room whose destination is this room (para1 the phrase's message, para2 code * 10 + direction,
 * para4 an item it uses), or a line of the room's script that reaches `remoteaction` on this room (`levers`, `ScriptLever`),
 * solved by `solveLocks`. One that other rooms' phrases open is `remoteOpeners`'s.
 */
export function concealedOpeners(map: number, room: number, exits: readonly OpenerExit[], look: GateLookups = {}, levers: readonly ScriptLever[] = []): Map<number, Opener[]> {
  const out = new Map<number, Opener[]>();
  const aimed = ownAimed(map, room, exits, look, levers);
  for (const target of exits) {
    const at = aimed.filter((l) => l.target === `${map}:${room}:${target.direction}`);
    if ((target.type === 9 || target.type === 0x18) && (target.para2 ?? 0) === 2) {
      // A shut trap a phrase typed here sweeps the room through (travel-ornate-tomb-lever-trap; any code: the handler
      // ignores it). One typed elsewhere drops whoever stands here, not the typist: not a way.
      if (at.length) out.set(target.direction, at.map((l) => l.opener));
      continue;
    }
    if (isDoor(target)) {
      // A 7 / 0xb door a lever in this room toggles (nav-remote-door-toggles): its far side's levers are `doorLevers`'.
      if (at.length) out.set(target.direction, at.map((l) => l.opener));
      continue;
    }
    if (target.type !== 6) continue;
    const used = solveLocks(target, at);
    if (used?.length) out.set(target.direction, used.map((l) => l.opener));
  }
  return out;
}

/**
 * The openers (phrases aimed at `target`) that clear every lock of a concealed exit, in an order that works, or
 * null when they can't. The lock rule is `openHiddenExit` (engine textExits.ts): code 0 clears every lock
 * code 1-10 clears bit 0x10 << (code - 1), but with para2 >= 0 only once the bit above it is clear; > 10 does nothing.
 * Only a locked one (lock bits 0x10..0x2000, no bit 1/2/4/8) counts.
 */
function solveLocks(target: OpenerExit, levers: readonly Aimed[]): Aimed[] | null {
  let bits = target.para1 ?? 0;
  if (bits & 0x0f || !(bits & 0x3ff0)) return null;
  const used: Aimed[] = [];
  for (let progress = true; progress && bits & 0x3ff0; ) {
    progress = false;
    for (const l of levers) {
      const code = l.code;
      let next = bits;
      if (code === 0) next &= ~0x3ff0;
      else if (code >= 1 && code <= 10) {
        const lock = 0x10 << (code - 1);
        if (code === 10 || (target.para2 ?? 0) < 0 || (next & (lock << 1)) === 0) next &= ~lock;
      }
      if (next === bits) continue;
      used.push(l);
      bits = next;
      progress = true;
    }
  }
  return bits & 0x3ff0 ? null : used;
}

const isDoor = (e: GateExit) => e.type === 7 || e.type === 0xb;

/** A lever's phrase and the item it uses, or none when the messages don't hold its phrase. */
function openerOf(l: OpenerExit, look: GateLookups): Opener[] {
  const phrase = look.phrase?.(l.para1!)?.trim().toLowerCase();
  if (!phrase) return [];
  return l.para4 ? [{ phrase, item: look.itemName?.(l.para4) ?? `item #${l.para4}` }] : [{ phrase }];
}

/** The way back through a door (engine move.ts OPPOSITE_DIR). */
const OPPOSITE: Record<number, number> = { 0: 1, 1: 0, 2: 3, 3: 2, 4: 7, 5: 6, 6: 5, 7: 4, 8: 9, 9: 8 };

/** A room as `rooms.json` has it, for `remoteOpeners`; `levers`: its script's `remoteaction` phrases (`roomScriptLevers`). */
export interface OpenerRoom {
  mapNumber: number;
  roomNumber: number;
  exits: readonly OpenerExit[];
  levers?: readonly ScriptLever[];
  name?: string;
}

/**
 * `SYS-platform-beta/nav-remote-openers-elsewhere`: each concealed exit that its own room's phrases can't open but phrases
 * typed in other rooms can (a type-0xc exit anywhere whose destination is the exit's room and para2 % 10 its direction:
 * textExits.ts remoteAction), keyed "map:room:direction". Crypt 1:1056 north: `pull lever` at 1:1044 (code 1) and at
 * 1:1038 (code 2). A room script's `remoteaction` line counts too (`OpenerRoom.levers`, nav-sweep-hidden-exit-not-openable):
 * the Guardroom's winch 12:2118 opens 12:2122 east. One only a quest script opens (no room to stand in and type) stays out.
 */
export function remoteOpeners(rooms: readonly OpenerRoom[], look: GateLookups = {}): Map<string, RemoteLock> {
  const aimed = new Map<string, Aimed[]>();
  const add = (l: Aimed | null) => {
    if (l) aimed.set(l.target, [...(aimed.get(l.target) ?? []), l]);
  };
  for (const r of rooms) {
    const at = `${r.mapNumber}:${r.roomNumber}`;
    for (const e of r.exits) if (e.type === 0xc && e.para1) add(leverOf(at, e, look));
    for (const l of r.levers ?? []) add(scriptAimed(r.mapNumber, at, l));
  }
  const out = new Map<string, RemoteLock>();
  const byKey = new Map(rooms.map((r) => [`${r.mapNumber}:${r.roomNumber}`, r]));
  for (const r of rooms) {
    const here = `${r.mapNumber}:${r.roomNumber}`;
    for (const target of r.exits) {
      if (isDoor(target)) {
        const lock = doorToggle(here, target, aimed, byKey);
        if (lock) out.set(lock.id, lock);
        continue;
      }
      if (target.type !== 6) continue;
      const id = `${here}:${target.direction}`;
      const levers = aimed.get(id) ?? [];
      if (!levers.some((l) => l.at !== here)) continue;
      if (solveLocks(target, levers.filter((l) => l.at === here))) continue; // its own room opens it
      const used = solveLocks(target, levers);
      if (!used) continue;
      out.set(id, { id, via: used.map((l) => remoteOf(l, byKey)), ...((target.para2 ?? 0) < 0 ? { anyOrder: true as const } : {}) });
    }
  }
  return out;
}

/** An aimed phrase as a remote opener, with the name of the room it is typed in. */
function remoteOf(l: Aimed, byKey: ReadonlyMap<string, OpenerRoom>): RemoteOpener {
  const place = byKey.get(l.at)?.name;
  return { ...l.opener, at: l.at, ...(place ? { place } : {}) };
}

/**
 * `SYS-platform-beta/nav-remote-door-toggles`: the levers in other rooms that toggle a 7 / 0xb door, none in its own room.
 * The engine's toggleRemoteDoor flips the door aimed at and its reverse when that is a 7 / 0xb pointing back
 * so a lever aimed at the far side counts too: the Inner Gate 1:1331 north, from the Guardrooms 1:1339 / 1:1345 and from
 * the Courtyard 1:1375 (aimed at its south door). The code is ignored, so any one does.
 */
function doorToggle(here: string, target: OpenerExit, aimed: ReadonlyMap<string, Aimed[]>, byKey: ReadonlyMap<string, OpenerRoom>): RemoteLock | null {
  const id = `${here}:${target.direction}`;
  const far = `${target.destination.map}:${target.destination.x}`;
  const back = byKey.get(far)?.exits.find((e) => e.direction === OPPOSITE[target.direction]);
  const backId = back && isDoor(back) && `${back.destination.map}:${back.destination.x}` === here ? `${far}:${back.direction}` : null;
  const levers = [...(aimed.get(id) ?? []), ...(backId ? (aimed.get(backId) ?? []) : [])];
  if ((aimed.get(id) ?? []).some((l) => l.at === here)) return null; // `concealedOpeners` has it
  const via = levers.filter((l) => l.at !== here).map((l) => remoteOf(l, byKey));
  return via.length ? { id, via, toggle: true } : null;
}

/** A concealed exit no typed phrase opens (a quest script's `remoteaction` may): Travel can't open it. */
export const NO_OPENER_WHY = "a hidden exit Travel can't open";
