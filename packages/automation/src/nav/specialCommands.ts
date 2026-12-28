/**
 * Room special-command teleports as route moves (`SYS-platform-beta/nav-special-command-teleports`). A room's
 * special command (`rooms.json` `specialCommand`, room +0x5ab) is a text block of `pattern:op args:op args...` lines
 * the game runs over the typed line before any other command (engine `net/server.ts`, `quests/host.ts`
 * runRoomSpecialCommand; `_PERFORM_SPECIAL_COMMAND`, `quests/script.ts` performSpecialCommand). A line that reaches a
 * plain `teleport ROOM MAP` moves the typist there: `go vortex`, `push panel`, `go hole`. Run at layout build time
 * (`stream/rooms-layout.ts`); the route search judges the conditions per character (`nav/route.ts` judgeExit).
 *
 * The scan and the op dispatch are the engine's own (`opOf`, `wildcardMatch`, `blockParts`), so the client reads a
 * line the way the game runs it: the first token whose name the token starts with, in the DLL's chain order; a failed
 * condition ends the line and the scan goes on to the next line whose pattern matches; a line that completes ends it.
 */

import { atol, blockParts, opOf, wildcardMatch, type ScriptOp } from "@lazarus/engine/src/shared/scriptText.js";
import type { CommandNeed, ExitGate, ScriptLever, SkillMiss } from "./gates.js";
import type { DriftHurt } from "./roomDrift.js";
import { QUEST_ABILITIES } from "./questLearn.js";

/** The room fields this reads (`rooms.json`). */
export interface CommandRoom {
  mapNumber: number;
  specialCommand?: number;
  /** The room's permanent NPC (`rooms.json` `permNpc`), whose ASK topics may run a teleport (`npcCommands`). */
  permNpc?: number;
  placed?: number[];
  roomItems?: { itemId: number }[];
  hiddenItems?: { itemId: number }[];
}

export interface CommandLookups {
  /** A text block's record texts (`textblocks.json`: `partTexts`, else `text`). */
  textBlock?: (id: number) => { text: string; partTexts?: string[]; linkTo?: number } | undefined;
  /** A message record's first line (`messages.json` line1), as `GateLookups.phrase`. */
  phrase?: (id: number) => string | undefined;
  itemName?: (id: number) => string | undefined;
  /** Whether no one can pick the item up (`items.json` `gettable: false`): a room fixture stays where it is placed. */
  fixed?: (id: number) => boolean;
  /** Whether some text block's `clearitem` takes the item away (`roomDrift.ts` `DriftRule.cleared`: a fixture a quest removes). */
  cleared?: (id: number) => boolean;
  /** The most the data can ever give a quest ability (`nav/questLearn.ts` buildQuestCaps); undefined when nothing caps it. */
  questCap?: (ability: number) => number | undefined;
  className?: (id: number) => string | undefined;
  /** Every class in id order, so a class filter room's stayers can be listed (`roomDrift.ts` `RoomDrift.classes`). */
  classList?: () => readonly { id: number; name: string }[];
  /**
   * The moves a carried item's use spell makes when a fixture is in the room (`items.json` ability 43, its spell's 148 block:
   * `roomitem <fixture>` then `teleport`): the potion of levitation at Mossy Cave's waterfall 3:1 (spell 607, tb1421) floats you
   * up to 9:1009. By the fixture's id; empty when none (`rooms-layout.ts` `LayoutRoom.useMoves`).
   */
  useTeleports?: (fixture: number) => readonly { item: string; map: number; room: number }[];
  raceName?: (id: number) => string | undefined;
  monsterName?: (id: number) => string | undefined;
  /** A monster's drop rows (`monsters.json` `drops`), for a resident monster that drops what a phrase in its room needs. */
  monsterDrops?: (id: number) => readonly { itemId: number; chance: number }[] | undefined;
  /** A spell (`spells.json`), for a `cast` a line runs on the typist: its abilities, magnitude and duration. */
  spell?: (id: number) => CastSpell | undefined;
  /** A monster's name and its ASK key block (`monsters.json` `greetTxt`), for a permanent NPC's topics. */
  npc?: (id: number) => { name: string; greetTxt: number } | undefined;
}

/**
 * Abilities a script `cast` may carry and still leave the typist as it was for the route: 73 dispel magic, 115 its
 * descriptive message. Engine rig, s256: 7:135 `go arch` (opaque field, 73) lands in 7:142 with nothing else; 7:142
 * `touch gem` (black gem: 71 confusion, 107 blind, 20 rounds) lands blind and dizzy; 17:3009 `sit throne` (blood bath,
 * 1 damage) took 185 HP from a 60 HP character and killed it. 120 and 144 are no-ops in a cast (castNoTarget NOOP_IDS).
 * The teleport pair and an instant damage are read apart (`castEffect`); anything else is a step no route takes.
 */
const HARMLESS_CAST_ABILITIES: ReadonlySet<number> = new Set([73, 115, 120, 144]);

/** The `spells.json` fields a script `cast` reads (`quests/script.ts` cast -> `commands/castNoTarget.ts`). */
export interface CastSpell {
  name: string;
  abilities: { id: number; value: number }[];
  min: number;
  max: number;
  /** 0 = instant. */
  duration: number;
  /** Whether the magnitude grows with level (`maxIncrease` / `minIncrease` with their level steps). */
  scales?: boolean;
  /** `spells.json` `target` (+0xc8): a room cast's damage acts only on 0, 2, 6 and 8 (engine `world/roomCast.ts` ACTS). */
  target?: number;
  /**
   * How `max` grows with the caster's level: + trunc(incr * level / lvls), the level capped at `cap` when it is above 0
   * (engine `castNoTarget` magnitude, `effectiveSpellLevel`). A script's `cast` is the typist's own, at their level.
   */
  maxScale?: { incr: number; lvls: number; cap: number };
  /** How `min` grows with the caster's level, as `maxScale` (the roll's floor never passes the top: `castNoTarget`). */
  minScale?: { incr: number; lvls: number; cap: number };
  /**
   * `spells.json` `castMsgB`: the message record whose line 1 the caster reads when it takes (engine `castNoTarget`
   * displaySpellSuccess). A script `cast` that teleports shows it and then no room: it is the move's sign (nav-desert-sinkhole-no-route).
   */
  castMsg?: number;
}

/** A `spells.json` record, as the build reads it. */
export interface SpellJson {
  id: number;
  name: string;
  abilities?: { id: number; value: number }[];
  min?: number;
  max?: number;
  duration?: number;
  minIncrease?: number;
  maxIncrease?: number;
  lvlsMinIncr?: number;
  lvlsMaxIncr?: number;
  levelCap?: number;
  target?: number;
  castMsgB?: number;
}

/** The lookup's spell from its record (vite.config.ts). */
export function castSpell(s: SpellJson): CastSpell {
  const scales = (!!s.minIncrease && !!s.lvlsMinIncr) || (!!s.maxIncrease && !!s.lvlsMaxIncr);
  return {
    name: s.name, abilities: s.abilities ?? [], min: s.min ?? 0, max: s.max ?? 0, duration: s.duration ?? 0,
    ...(scales ? { scales } : {}), ...(s.target !== undefined ? { target: s.target } : {}),
    ...(s.castMsgB ? { castMsg: s.castMsgB } : {}),
    ...(s.maxIncrease && s.lvlsMaxIncr ? { maxScale: { incr: s.maxIncrease, lvls: s.lvlsMaxIncr, cap: s.levelCap ?? 0 } } : {}),
    ...(s.minIncrease && s.lvlsMinIncr ? { minScale: { incr: s.minIncrease, lvls: s.lvlsMinIncr, cap: s.levelCap ?? 0 } } : {}),
  };
}

/**
 * What a script `cast` does to the typist, read as `castNoTarget` runs it in script mode (no fizzle, no round): a slot's
 * value, else the one roll over [min, max]. 140 (room) with 141 (map) teleports there after every slot
 * an instant 1 takes the roll off HP (no source of ability 165 in the data scales it). Engine rig, s257: 2:487 `go hole`
 * (336 fall: 1 at 5-15, 140 = 1306) lands in 2:1306 a little hurt. 120 / 144 do nothing there (NOOP_IDS).
 */
export function castEffect(spell: CastSpell): { harmless: boolean; damage?: number; teleport?: { room: number; map: number } | "random" } {
  const value = (id: number) => spell.abilities.find((x) => x.id === id)?.value;
  const fixedRoll = spell.min === spell.max && !spell.scales ? spell.min : undefined;
  const room = value(140), map = value(141);
  let teleport: { room: number; map: number } | "random" | undefined;
  if (room !== undefined && map !== undefined) {
    const [r, m] = [room, map].map((v) => (v !== 0 ? v : fixedRoll));
    teleport = r === undefined || m === undefined ? "random" : r !== 0 && m !== 0 ? { room: r, map: m } : undefined;
  }
  const hurt = value(1);
  const damage = hurt === undefined ? undefined : spell.duration === 0 && !spell.scales ? (hurt !== 0 ? hurt : spell.max) : undefined;
  const harmless = spell.abilities.every((x) => HARMLESS_CAST_ABILITIES.has(x.id) || x.id === 140 || x.id === 141 || (x.id === 1 && damage !== undefined));
  return { harmless, ...(damage !== undefined ? { damage } : {}), ...(teleport ? { teleport } : {}) };
}

/** The landing cast's hurt, from a spell's instant damage (`castEffect`'s rule, its level scaling kept); undefined when none. */
export function castHurt(spell: CastSpell): DriftHurt | undefined {
  const fixed = castEffect(spell).damage;
  if (fixed) return { max: fixed, min: fixed };
  const slot = spell.abilities.find((x) => x.id === 1);
  if (!slot || spell.duration !== 0 || slot.value !== 0 || !spell.max) return undefined;
  const top: DriftHurt = spell.maxScale ? { max: spell.max, incr: spell.maxScale.incr, lvls: spell.maxScale.lvls, cap: spell.maxScale.cap } : { max: spell.max };
  const cap = top.cap ?? spell.minScale?.cap;
  return { ...top, ...(cap !== undefined ? { cap } : {}), min: spell.min, ...(spell.minScale ? { minIncr: spell.minScale.incr, minLvls: spell.minScale.lvls } : {}) };
}

/** A special-command move out of a room: where it lands and what it takes. */
/** The handlers of `_ROOM_CAST_ON_USER` that act only on these target types (engine `world/roomCast.ts` ACTS). */
export const ROOM_CAST_ACTS: ReadonlySet<number> = new Set([0, 2, 6, 8]);

/** What a room's own spell can take off an occupant each time it is cast (`roomHarm`): the most HP, and the spell that does it. */
export interface RoomHarm {
  max: number;
  what: string;
}

/**
 * The most HP the room's spell (`rooms.json` `roomSpell`, cast on all who stand in the room on the MEDIUM tick and on
 * arrival: engine `world/roomCast.ts`) can take in one cast; undefined when it can't hurt. Read as the room cast runs it:
 * an instant ability 1 on an acting target type takes its roll; 148 runs a text block (the slot's value, else the roll
 * over [min, max]), whose `cast` of an instant damage spell hurts and whose `random` blocks are followed. Silver River
 * (753 -> block 2750 -> `cast 754` battered, 10-20) is the s257 case. The block's own tests (`failitem 690`: carrying
 * the item spares you) are not weighed: the runner just rests elsewhere (no-finding: client resting choice, not game
 * behaviour). Lasting damage (a duration) is not counted (no-finding: no room spell in the data carries one).
 */
export function roomHarm(spellId: number, look: CommandLookups): RoomHarm | undefined {
  const spell = spellId ? look.spell?.(spellId) : undefined;
  if (!spell) return undefined;
  let worst: RoomHarm | undefined;
  const note = (max: number, what: string) => {
    if (max > 0 && (!worst || max > worst.max)) worst = { max, what };
  };
  const fx = castEffect(spell);
  if (fx.damage !== undefined && ROOM_CAST_ACTS.has(spell.target ?? 0)) note(fx.damage, spell.name);
  const seen = new Set<number>();
  const block = (id: number, depth: number) => {
    if (!id || seen.has(id) || depth > 4) return;
    seen.add(id);
    for (const part of blockParts(look.textBlock?.(id) as Parameters<typeof blockParts>[0])) {
      for (const token of part.split(/[:\n]/)) {
        const op = opOf(token);
        if (op === "cast") {
          const cast = look.spell?.(word(token, 0));
          const d = cast && castEffect(cast).damage;
          if (cast && d) note(d, cast.name);
        } else if (op === "random") block(word(token, 0), depth + 1);
      }
    }
  };
  for (const a of spell.abilities) {
    if (a.id !== 148) continue;
    if (a.value) block(a.value, 0);
    else for (let id = Math.min(spell.min, spell.max); id <= spell.max && id - spell.min < 50; id++) block(id, 0);
  }
  return worst;
}

export interface LayoutCommand {
  destRoom: number;
  /** 0 for the room's own map, as `LayoutRoom` exits. */
  destMap: number;
  gate: Extract<ExitGate, { k: "command" }>;
}

interface Line {
  pattern: string;
  actions: string;
}

/** The block's lines as `performSpecialCommand` scans them: the pattern runs to the first `:` after the line start. */
function scriptLines(block: { text: string; partTexts?: string[] } | undefined): Line[] {
  const out: Line[] = [];
  for (const text of blockParts(block as Parameters<typeof blockParts>[0])) {
    let lineStart = 0;
    for (;;) {
      const colon = text.indexOf(":", lineStart);
      if (colon < 0) break;
      const nl = text.indexOf("\n", colon + 1);
      out.push({ pattern: text.slice(lineStart, colon), actions: nl < 0 ? text.slice(colon + 1) : text.slice(colon + 1, nl) });
      if (nl < 0) break;
      lineStart = nl + 1;
    }
  }
  return out;
}

/**
 * The plain `teleport` op moves the typist with no look (engine `quests/host.ts` teleport, -> (.., 0))
 * the screen keeps the old room (owner 2026-11-04: a silent move is not revealed). What tells the typist it worked is the
 * line's own text after it: the first later `message` whose first line (the typist's) says something, up to any `%s`.
 * `SYS-platform-beta/nav-chime-silent-landing`: `use chime` (1:1182 -> 1:65) prints line 1 only.
 */
export function saidAfter(tokens: string[], look: CommandLookups): string | undefined {
  for (const token of tokens) {
    if (opOf(token) !== "message") continue;
    const line = saidLine(word(token, 0), look);
    if (line) return line;
  }
  return undefined;
}

/** A message's first line (the typist's) up to any `%s`, when long enough to know it by. */
function saidLine(id: number, look: CommandLookups): string | undefined {
  const line = (look.phrase?.(id) ?? "").split("%s")[0].trim();
  return line.length >= 8 ? line : undefined;
}

const word = (token: string, k: number) => atol(token.trim().split(/\s+/)[k + 1] ?? "");

/**
 * Why Travel won't type a phrase or take a move behind a quest's stage it hasn't seen you reach (owner s637: refuse by name,
 * never say the phrase; s638: it learns the stage from play, `nav/questLearn.ts`). The unknown case; `QUEST_OUT_WHY` is the sure one.
 */
export const QUEST_WHY = "a quest step Travel can't check";

/** Why a move is out for good: the quest stage this character is known to have reached rules the test out (a failability or a testability). */
export const QUEST_OUT_WHY = "a quest step your progress rules out";

/**
 * The stats `testskill` / `checkskill` name, with the roll's range (`do_action_skill`; engine script.ts SKILLS)
 * matched as `sameto` does, the name a prefix of the word. An unknown name tests 0 against 100.
 */
const SKILL_CAPS: readonly [string, number][] = [
  ["agility", 150], ["strength", 150], ["intellect", 150], ["wisdom", 150], ["health", 150], ["charm", 150],
  ["spellcasting", 175], ["perception", 110], ["stealth", 175], ["thievery", 175], ["traps", 175], ["picklocks", 175],
  ["tracking", 175], ["magicresistance", 150], ["current_hp", 100],
];

/**
 * A `testskill <stat> <mod> <block>` / `checkskill <stat> <min> <msg>` token as a need. A testskill's block runs on a miss: one
 * that teleports the typist (a rooftop jump's fall to the street) is its `miss`, with the fall it casts there.
 */
function skillNeed(token: string, check: boolean, look: CommandLookups): CommandNeed {
  const words = token.trim().split(/\s+/);
  const named = (words[1] ?? "").toLowerCase();
  const found = SKILL_CAPS.find(([name]) => named.startsWith(name));
  const stat = found ? found[0] : "unknown";
  const cap = found ? found[1] : 100;
  const n = atol(words[2] ?? "");
  if (check) return { k: "skill", stat, cap, mod: 0, min: n };
  const miss = missOf(atol(words[3] ?? ""), look);
  return { k: "skill", stat, cap, mod: n, ...(miss ? { miss } : {}) };
}

/** Where a testskill's miss block moves the typist (its first plain teleport), the fall it casts after, and its first line. */
function missOf(block: number, look: CommandLookups): SkillMiss | undefined {
  if (!block) return undefined;
  for (const line of scriptBlockLines(look.textBlock?.(block))) {
    const tokens = line.split(":");
    const at = tokens.findIndex((t) => opOf(t) === "teleport" && !/^teleport_/i.test(t.trim()) && word(t, 0) !== 0 && word(t, 1) !== 0);
    if (at < 0) continue;
    const lands = { room: word(tokens[at], 0), map: word(tokens[at], 1) };
    let hurt: DriftHurt | undefined;
    for (const t of tokens.slice(at + 1)) {
      const spell = opOf(t) === "cast" ? look.spell?.(word(t, 0)) : undefined;
      if (spell) hurt = castHurt(spell);
      if (hurt) break;
    }
    const said = saidAfter(tokens, look);
    return { lands, ...(hurt ? { hurt } : {}), ...(said ? { said } : {}) };
  }
  return undefined;
}

/** A text block's lines, as a miss block runs them (`perform_text_block_as_special_co`): every line, whole. */
function scriptBlockLines(block: { text: string; partTexts?: string[] } | undefined): string[] {
  return blockParts(block as Parameters<typeof blockParts>[0]).flatMap((t) => t.split("\n")).map((l) => l.trim()).filter(Boolean);
}

/**
 * One line's tests, in order, up to its first teleport (or the whole line): `teleport` is the plain move's target, absent
 * when the line moves no one this way (a `teleport_<area>` roll counts as an unknown outcome, never a target).
 */
function readLine(actions: string, room: CommandRoom, look: CommandLookups, takeAsCarry = false): { needs: CommandNeed[]; teleport?: { room: number; map: number }; said?: string; ran: boolean; remote: Omit<ScriptLever, "phrase">[] } {
  const needs: CommandNeed[] = [];
  const remote: Omit<ScriptLever, "phrase">[] = [];
  const tokens = actions.split(":");
  let ran = false;
  const item = (id: number) => look.itemName?.(id) ?? `item #${id}`;
  const capOf = (ability: number): { cap?: number } => { const cap = look.questCap?.(ability); return cap === undefined ? {} : { cap }; };
  const listed = (id: number) =>
    (room.placed ?? []).includes(id) || [...(room.roomItems ?? []), ...(room.hiddenItems ?? [])].some((i) => i.itemId === id);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const op: ScriptOp | null = opOf(token);
    if (op === null) continue;
    ran = true;
    const a = (k: number) => word(token, k);
    switch (op) {
      case "teleport": {
        if (/^teleport_/i.test(token)) {
          needs.push({ k: "opaque", why: "a teleport to a random room" });
          return { needs, ran, remote };
        }
        if (a(0) === 0 || a(1) === 0) continue;
        const said = saidAfter(tokens.slice(i + 1), look);
        return { needs, teleport: { room: a(0), map: a(1) }, ...(said ? { said } : {}), ran, remote };
      }
      case "minlevel":
        needs.push({ k: "level", min: Math.max(0, a(0)), max: 0 });
        break;
      case "maxlevel":
        needs.push({ k: "level", min: 0, max: a(0) });
        break;
      case "checkitem":
        needs.push({ k: "carry", item: item(a(0)), has: true });
        break;
      case "failitem":
        needs.push({ k: "carry", item: item(a(0)), has: false });
        break;
      case "class":
        needs.push({ k: "class", allow: look.className?.(a(0)) ?? `#${a(0)}`, id: a(0) });
        break;
      case "race":
        needs.push({ k: "race", allow: look.raceName?.(a(0)) ?? `#${a(0)}` });
        break;
      case "goodaligned":
        needs.push({ k: "alignment", min: -32768, max: a(0) });
        break;
      case "evilaligned":
        needs.push({ k: "alignment", min: a(0), max: 32767 });
        break;
      case "price":
        needs.push({ k: "copper", copper: a(0) });
        break;
      case "nomonsters":
        // A trailing `nomonsters` never refuses (script.ts: the slot loop runs only while more tokens follow).
        if (i < tokens.length - 1) needs.push({ k: "nomonsters" });
        break;
      case "roomitem":
        if (!(a(0) !== 0 && listed(a(0)) && look.fixed?.(a(0)))) needs.push({ k: "opaque", why: `needs ${item(a(0))} here` });
        break;
      case "failroomitem":
        if (a(0) === 0 || listed(a(0))) needs.push({ k: "opaque", why: `not while ${item(a(0))} is here` });
        break;
      case "clearitem":
        needs.push({ k: "opaque", why: `uses up ${item(a(0))} here` });
        break;
      case "takeitem":
        // A route move that uses the item up stays a step no route takes; a fetch (an NPC's trade, `npcScriptItems`, or a room
        // script's give, `roomScriptItems`) needs it carried: the engine refuses the line without it (quests/script.ts takeitem).
        needs.push(takeAsCarry ? { k: "carry", item: item(a(0)), has: true, taken: true } : { k: "opaque", why: `uses up ${item(a(0))}` });
        break;
      case "needmonster":
        needs.push({ k: "opaque", why: `needs ${look.monsterName?.(a(0)) ?? `monster #${a(0)}`} here` });
        break;
      case "monsters":
        needs.push({ k: "opaque", why: "needs a monster here" });
        break;
      case "checkability":
      case "testability":
      case "failability":
        // A quest's stage (abilities 50, 125-134: "Quest",.."ten"; 152 "Rune") is never shown to the player: judged by the floor
        // the client learned from play (nav-quest-step-earned, owner s638), else refused by name (nav-sweep-unknown-ability-check, s637).
        needs.push(QUEST_ABILITIES.has(a(0))
          ? { k: "quest", op: op === "checkability" ? "check" : op === "testability" ? "test" : "fail", ability: a(0), n: a(1), ...capOf(a(0)) }
          : { k: "opaque", why: "an ability check", unknown: true });
        break;
      case "remoteaction": {
        // An exit action in another room of the typist's map (engine script.ts: the exit word kept when 0-10).
        const dir = a(3);
        // Its message shows only when the line got here: what tells a pull that worked from a miss (nav-chance-lever-all-missed).
        const said = needs.some((n) => n.k === "skill") ? saidLine(a(1), look) : undefined;
        if (dir >= 0 && dir < 10) remote.push({ room: a(0), code: a(2), dir, needs: [...needs], ...(said ? { said } : {}) });
        break;
      }
      case "checkspell":
        needs.push({ k: "opaque", why: "needs a spell on you", unknown: true });
        break;
      case "testskill":
      case "checkskill":
        needs.push(skillNeed(token, op === "checkskill", look));
        break;
      case "random":
        needs.push({ k: "opaque", why: "a random outcome" });
        break;
      case "test_tournament":
        needs.push({ k: "opaque", why: "a tournament" });
        break;
      case "cast": {
        const spell = look.spell?.(a(0));
        if (!spell) break;
        const fx = castEffect(spell);
        if (!fx.harmless) {
          // A lasting state with no HP slot and no teleport (black gem) may be accepted on the confirmation (`cast`); a hurting cast never.
          const askable = !spell.abilities.some((x) => x.id === 1 || x.id === 140 || x.id === 141);
          const does = [spell.abilities.some((x) => x.id === 107) && "blinds you", spell.abilities.some((x) => x.id === 71) && "confuses you"].filter((w): w is string => !!w);
          needs.push({ k: "opaque", why: `casts ${spell.name} on you`, ...(askable ? { cast: spell.name, ...(does.length ? { castDoes: does.join(" and ") } : {}) } : {}) });
          break;
        }
        if (fx.damage !== undefined) needs.push({ k: "damage", max: fx.damage, what: spell.name });
        if (fx.teleport === "random") {
          needs.push({ k: "opaque", why: "a teleport to a random room" });
          return { needs, ran, remote };
        }
        // The cast moves the typist (the line's later ops run where it lands; none of the 16 rooms has a second teleport).
        if (fx.teleport) return { needs, teleport: fx.teleport, ran, remote };
        break;
      }
      case "hideitem":
        // The line ends here (script.ts), so nothing after it runs.
        return { needs, ran, remote };
      default:
        // message, text, adddelay, summon, giveitem, giveability, addexp...: no test this side of the move.
        break;
    }
  }
  return { needs, ran, remote };
}

/** The first `|` alternative with no `*` that the pattern matches as typed, lower case; undefined when there is none. */
function phraseOf(pattern: string): string | undefined {
  for (const alt of pattern.split("|")) {
    const phrase = alt.trim().replace(/\s+/g, " ").toLowerCase();
    if (phrase && !phrase.includes("*") && wildcardMatch(pattern, phrase)) return phrase;
  }
  return undefined;
}

/**
 * The room's special-command moves: one per line that reaches a plain teleport, keyed by its typed phrase. `before`
 * holds the tests of each earlier line the same phrase matches, which run first (one that passes ends the scan, so
 * the move happens only when every earlier one fails). One move per destination and set of tests.
 */
export function roomCommands(room: CommandRoom, look: CommandLookups): LayoutCommand[] {
  const npc = npcCommands(room, look);
  if (!room.specialCommand) return npc;
  const lines = scriptLines(look.textBlock?.(room.specialCommand));
  const read = lines.map((l) => readLine(l.actions, room, look));
  const out: LayoutCommand[] = [];
  const seen = new Set<string>();
  lines.forEach((line, i) => {
    const r = read[i];
    if (!r.teleport) return;
    const phrase = phraseOf(line.pattern);
    if (!phrase) return;
    const before = lines.slice(0, i).flatMap((l, j) => (read[j].ran && wildcardMatch(l.pattern, phrase) ? [read[j].needs] : []));
    const key = JSON.stringify([r.teleport, r.needs, before]);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      destRoom: r.teleport.room,
      destMap: r.teleport.map === room.mapNumber ? 0 : r.teleport.map,
      gate: { k: "command", phrase, needs: r.needs, ...(before.length ? { before } : {}), ...(r.said ? { said: r.said } : {}) },
    });
  });
  return [...out, ...npc];
}

/**
 * The room script's phrases that reach `remoteaction` (`ScriptLever`, nav-sweep-hidden-exit-not-openable): the typed phrase
 * (`phraseOf`), the exit it acts on and the line's tests before it. A line an earlier line's pattern also matches is left
 * out: the earlier one would run instead. The Small Pyramid 12:1188 `say <password>` (a quest's stage first) and the
 * Guardroom 12:2118 `pull winch` (a Strength roll first) open a concealed exit; 6:1398 `push button` toggles a door.
 */
export function roomScriptLevers(room: CommandRoom, look: CommandLookups): ScriptLever[] {
  if (!room.specialCommand) return [];
  const lines = scriptLines(look.textBlock?.(room.specialCommand));
  const out: ScriptLever[] = [];
  lines.forEach((line, i) => {
    const phrase = phraseOf(line.pattern);
    if (!phrase || lines.slice(0, i).some((l) => wildcardMatch(l.pattern, phrase))) return;
    for (const r of readLine(line.actions, room, look).remote) out.push({ phrase, ...r });
  });
  return out;
}

/**
 * A phrase typed in a room whose script line reaches `giveitem` with no move before it (`roomScriptItems`): the item goes
 * into the typist's pack (engine `quests/script.ts` giveitem; refused for room or weight, it lands on the floor and the line
 * ends). `needs` / `before` as a command move's.
 */
export interface ScriptItem {
  phrase: string;
  item: string;
  itemId: number;
  needs: CommandNeed[];
  before?: CommandNeed[][];
}

/**
 * The room script's phrases that put an item in the pack (SYS-platform-beta/travel-room-script-item-source, owner s652): each
 * line whose typed phrase (`phraseOf`) reaches a `giveitem` with no teleport, cast move or `hideitem` on the line, with the line's tests
 * before it. The Ship Captains Quarters 16:1517 `lift latch` (golden idol, no test) and the Sandstone Mine Tunnel 12:1120
 * `examine` on item 1130 (red iron key, not while you carry one or one lies there) are vanilla's two that a way needs.
 */
export function roomScriptItems(room: CommandRoom, look: CommandLookups): ScriptItem[] {
  const npc = npcScriptItems(room, look);
  if (!room.specialCommand) return npc;
  const lines = scriptLines(look.textBlock?.(room.specialCommand));
  const read = lines.map((l) => readLine(l.actions, room, look));
  const out: ScriptItem[] = [];
  lines.forEach((line, i) => {
    const phrase = phraseOf(line.pattern);
    if (!phrase) return;
    const tokens = line.actions.split(":");
    const at = tokens.findIndex((t) => opOf(t) === "giveitem");
    if (at < 0 || word(tokens[at], 0) === 0) return;
    const prefix = tokens.slice(0, at);
    if (prefix.some((t) => opOf(t) === "hideitem")) return;
    // A line that may also move the typist (before the item or after it) is a move, not a stop to fetch at.
    if (read[i].teleport || read[i].needs.some((n) => n.k === "opaque" && /teleport/.test(n.why))) return;
    // nav-key-fetch-leg-needs: a `takeitem` before the give is the trade's price, carried (the Room Of Change's device 7:1281
    // takes the cross, runed and skull keys for the dark temple key, text block 211), as an NPC's trade is.
    const r = readLine(prefix.join(":"), room, look, true);
    const itemId = word(tokens[at], 0);
    const item = look.itemName?.(itemId);
    if (!item || out.some((o) => o.itemId === itemId)) return;
    const before = lines.slice(0, i).flatMap((l, j) => (read[j].ran && wildcardMatch(l.pattern, phrase) ? [read[j].needs] : []));
    out.push({ phrase, item, itemId, needs: r.needs, ...(before.length ? { before } : {}) });
  });
  return [...out, ...npc];
}

/** A phrase typed in the room that brings a monster into it (`roomScriptSummons`). */
export interface ScriptSummon {
  phrase: string;
  /** The monster's name, lower-cased. */
  monster: string;
  needs: CommandNeed[];
}

/**
 * The room script's phrases that bring a monster (SYS-platform-beta/nav-gated-loop-level-way): each line whose typed phrase
 * reaches a `summon` (engine quests/script.ts, host.ts summonMonster: the monster made in the typist's room), with the line's
 * tests before it. The Black Steel Gate 8:461's `touch statue` brings the obsidian statue, which drops the gate key its own
 * gate takes (text block 863): no spawn room makes that monster, so this is the only place it is had.
 */
export function roomScriptSummons(room: CommandRoom, look: CommandLookups): ScriptSummon[] {
  if (!room.specialCommand) return [];
  const out: ScriptSummon[] = [];
  for (const line of scriptLines(look.textBlock?.(room.specialCommand))) {
    const phrase = phraseOf(line.pattern);
    if (!phrase) continue;
    const tokens = line.actions.split(":");
    const at = tokens.findIndex((t) => opOf(t) === "summon");
    if (at < 0) continue;
    const monster = look.monsterName?.(word(tokens[at], 0))?.toLowerCase();
    if (!monster || out.some((o) => o.monster === monster)) continue;
    const r = readLine(tokens.slice(0, at).join(":"), room, look, true);
    if (r.teleport) continue;
    out.push({ phrase, monster, needs: r.needs });
  }
  return out;
}

/**
 * `_ASK_MONSTER_A_QUESTION`'s key scan (engine `commands/npc.ts` findTopicBlock): the first key, upper-cased, that the
 * upper-cased topic contains; its line's number is the answer block. Undefined when no key is in the topic.
 */
function topicBlock(keys: string, topic: string): number | undefined {
  const upper = topic.toUpperCase();
  let pos = 0;
  for (;;) {
    const colon = keys.indexOf(":", pos);
    if (colon < 0) return undefined;
    if (upper.includes(keys.slice(pos, colon).toUpperCase())) return atol(keys.slice(colon + 1));
    const nl = keys.indexOf("\n", colon + 1);
    if (nl < 0) return undefined;
    pos = nl + 1;
  }
}

/** One record's lines as `performTextBlockAsSpecialCommand` runs them: the first always, a later one while a `:` remains. */
function wholeLines(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf("\n", start);
    out.push(nl < 0 ? text.slice(start) : text.slice(start, nl));
    if (nl < 0) break;
    start = nl + 1;
    if (text.indexOf(":", start) < 0) break;
  }
  return out;
}

/** The word ASK is typed with for an NPC: its name's first word, past a leading "the" (any word of the name matches). */
function npcWord(name: string): string {
  const words = name.toLowerCase().split(/\s+/).filter(Boolean);
  return (words[0] === "the" && words.length > 1 ? words[1] : words[0]) ?? "";
}

/**
 * A permanent NPC's ASK topics that move the asker (`SYS-platform-beta/nav-npc-dialogue-teleports`): the answer block's
 * own `linkTo` runs whole as a script (engine `commands/npc.ts` askMonster -> `quests/host.ts` runTextBlockScript,
 * `_PERFORM_TEXT_BLOCK_AS_SPECIAL_CO`: every line in order, no pattern, a line that completes ends it; driven over all
 * 769 answer blocks, s216). Each line read as a room command's is (`readLine`); one move per destination and tests,
 * typed `ask <npc> <topic>` with the key as the topic, kept only when the key scan lands on that key's own block.
 * Dhelvanen's `ready` (7:1008 -> 7:1530) has no test at all (engine rig, s256: a level-5 Warrior with nothing was sent).
 * The NPC is taken as there, as a placed fixture is; a refused ask re-plans (`nav/travel.ts` refused).
 */
function npcCommands(room: CommandRoom, look: CommandLookups): LayoutCommand[] {
  const out: LayoutCommand[] = [];
  const seen = new Set<string>();
  for (const { phrase, lines } of npcAnswerScripts(room, look)) {
    const read = lines.map((l) => readLine(l, room, look));
    read.forEach((r, i) => {
      if (!r.teleport) return;
      const before = read.slice(0, i).filter((b) => b.ran).map((b) => b.needs);
      const key = JSON.stringify([r.teleport, r.needs, before]);
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        destRoom: r.teleport.room,
        destMap: r.teleport.map === room.mapNumber ? 0 : r.teleport.map,
        gate: { k: "command", phrase, needs: r.needs, ...(before.length ? { before } : {}) },
      });
    });
  }
  return out;
}

/**
 * A permanent NPC's ASK topics as `ask <npc> <topic>` (the key as the topic, kept only when the key scan lands on that key's own
 * block) with the answer block's `linkTo` script split into the lines `_PERFORM_TEXT_BLOCK_AS_SPECIAL_CO` runs (every line in
 * order, no pattern; a line that completes ends it). Shared by the moves (`npcCommands`) and the items (`npcScriptItems`).
 */
function npcAnswerScripts(room: CommandRoom, look: CommandLookups): { phrase: string; lines: string[] }[] {
  const npc = room.permNpc ? look.npc?.(room.permNpc) : undefined;
  const keys = npc?.greetTxt ? look.textBlock?.(npc.greetTxt)?.text : undefined;
  if (!npc || !keys) return [];
  const out: { phrase: string; lines: string[] }[] = [];
  for (const line of keys.split("\n")) {
    const colon = line.lastIndexOf(":");
    if (colon <= 0) continue;
    const topic = line.slice(0, colon).trim().toLowerCase();
    const answer = atol(line.slice(colon + 1));
    if (!topic || !answer || topicBlock(keys, topic) !== answer) continue;
    const script = look.textBlock?.(look.textBlock?.(answer)?.linkTo ?? 0);
    if (!script) continue;
    out.push({ phrase: `ask ${npcWord(npc.name)} ${topic}`, lines: blockParts(script as Parameters<typeof blockParts>[0]).flatMap(wholeLines) });
  }
  return out;
}

/**
 * A permanent NPC's ASK answers that put an item in the pack (SYS-platform-beta/nav-errand-npc-scripts): each answer script line
 * reaching `giveitem` with no move or `hideitem` before it, one offer per item it gives (a line may give two: the dark-elf's
 * trade 8:486; one per class line, as Darkbane's), with the line's tests before the give and each earlier line's that ran (they must fail, as `npcCommands`).
 * A `takeitem` is a carried need here (the trade's price). Vanilla's that a way takes: the nekojin elder 12:59 `amulets`
 * (copper amulet, `price 25000`, tb2564/2565), the sleazy shopkeeper 8:486 `orb` (moldy key for the dark blue orb, tb844/845),
 * the witchunter 2:2566 `visit` (chipped obsidian key, class 2 and quest ability 50, tb9450/9451) and Darkbane 17:1746
 * `holy sword` (platinum key, class/alignment/L50, tb9322/9523).
 */
function npcScriptItems(room: CommandRoom, look: CommandLookups): ScriptItem[] {
  const out: ScriptItem[] = [];
  const seen = new Set<string>();
  for (const { phrase, lines } of npcAnswerScripts(room, look)) {
    const read = lines.map((l) => readLine(l, room, look));
    lines.forEach((line, i) => {
      if (read[i].teleport || read[i].needs.some((n) => n.k === "opaque" && /teleport/.test(n.why))) return;
      const tokens = line.split(":");
      for (let at = 0; at < tokens.length; at++) {
        if (opOf(tokens[at]) === "hideitem") return;
        if (opOf(tokens[at]) !== "giveitem") continue;
        const itemId = word(tokens[at], 0);
        const item = itemId ? look.itemName?.(itemId) : undefined;
        if (!item) continue;
        const r = readLine(tokens.slice(0, at).join(":"), room, look, true);
        const before = read.slice(0, i).filter((b) => b.ran).map((b) => b.needs);
        // One offer per item, phrase and tests: Darkbane's platinum key is four class lines, each its own way to it.
        const key = JSON.stringify([phrase, itemId, r.needs, before]);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ phrase, item, itemId, needs: r.needs, ...(before.length ? { before } : {}) });
      }
    });
  }
  return out;
}
