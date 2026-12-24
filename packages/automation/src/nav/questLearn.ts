/**
 * Quest stages learned from play (`SYS-platform-beta/nav-quest-step-earned`, owner s638 "learn from play"). A room script's
 * `checkability A N` / `testability A N` / `failability A` on a quest ability (50, 125-134, 152) reads a stage the client is never
 * shown. Travel marks a stage reached for a character only after the client sees the game's own text that proves it: a text a
 * script prints only past a `checkability`, or after a `giveability`. Nothing hidden is revealed (ADR-0021).
 *
 * `questFloor[A] = k` means "this character has ability A at k or more" (checkability passes at A >= N; :1580
 * testability at A <= N; :1611 failability stops when the character has A). Floors only rise here, which holds for an ability
 * the game's scripts only ever raise: `giveability` keeps the higher value (engine `quests/script.ts`), but `removeability` and
 * `addability` can lower or move one, so a detector is built for no ability a script removes or adds to (`resettable`).
 *
 * The detectors are derived from the BYO data at build time (`buildQuestDetectors`, `nav/navData.ts`), never typed here: for each
 * `message N` / `text N` / `remoteaction R N` the scripts run after a `checkability` or `giveability` of a quest ability on the
 * same line, the text shown implies the ability's floor, when that text belongs to exactly one script block and no other text
 * in the data repeats its line. Source-Confidence Likely (a message id the DLL itself prints is not visible in the data).
 */

import { atol, blockParts, opOf, wildcardMatch } from "@lazarus/engine/src/shared/scriptText.js";
import { stripAnsi } from "../model/stream/ansi-strip.js";

/**
 * Abilities that hold a quest's stage, never shown to the player: abilitynames.json 50 "Quest", 125-134.."ten", and 152
 * "Rune" (nav-judge-rune-152). The Rune is a script flag like the others: the only lasting source in the data is a room script's
 * giveability at 1 (tb4328, 17:2854), and the tests read it as a checkability plus a testability at 1 (exactly 1; tb4224,
 * tb4328) or a failability (tb1452, tb4224). The four spells that also carry it (614, cast by tb1448, and 1178-1180, which spell
 * 1181's ability 151 rolls) carry it at value 0. 152 adds up over its sources (it is not one of the best-value abilities,
 * get_user_ability_value), so a spell never raises the value a check reads; it only makes the character "have" it
 * (user_has_ability), so `failability 152` can fail while one is active. That stays sound here: a floor is the lasting
 * value, a check or a test judged by it never changes with a value-0 spell, and an unknown floor leaves a failability unknown.
 */
export const QUEST_ABILITIES: ReadonlySet<number> = new Set([50, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 152]);

/** What a character is known to have reached: ability -> the stage it has at least. */
export type QuestFloors = Readonly<Record<number, number>>;

/** What a quest test asks (`CommandNeed` quest): checkability (A >= n), testability (A <= n), failability (A absent). */
export type QuestOp = "check" | "test" | "fail";

/** One verdict of a quest test against what is known: surely passes, surely fails, or the client can't tell. */
export type QuestVerdict = "pass" | "fail" | "unknown";

/**
 * A quest test judged by a character's floor. checkability passes at floor >= n. testability (<= n) surely fails once the
 * floor is above n and 1 or more (a floor of 0 doesn't say the character has it, and a test with n < 0 passes
 * without it), and surely passes once the character has it (floor 1+) and `cap`, the most the data can ever give it
 * (`buildQuestCaps`), is n or less. failability surely fails once the floor is 1 or more (the character has the ability).
 * Anything else could go either way: unknown.
 */
export function judgeQuest(op: QuestOp, ability: number, n: number, floors: QuestFloors | undefined, cap?: number): QuestVerdict {
  const floor = floors?.[ability] ?? 0;
  if (op === "check") return floor >= n ? "pass" : "unknown";
  // A character known to have it (floor 1+) whose value can't pass the data's cap is at most the cap (`buildQuestCaps`).
  if (op === "test") return floor >= 1 && floor > n ? "fail" : floor >= 1 && cap !== undefined && cap <= n ? "pass" : "unknown";
  return floor >= 1 ? "fail" : "unknown";
}

/** The most a quest ability can ever reach in the data, by ability (`buildQuestCaps`); an ability absent has no known cap. */
export type QuestCaps = Readonly<Record<number, number>>;

interface CapSourceIn {
  abilities?: ({ id: number; value: number } | null)[] | null;
}

/**
 * The most each quest ability can reach (`judgeQuest` testability): the highest `giveability A v` any script gives, the value a
 * lasting slot keeps (giveability raises a slot to v, never past it). Only for an ability nothing else can raise: no
 * script adds to or removes it (`addability` / `removeability`), no item, race or class carries it, and every spell that
 * carries it does so at 0 or less (the value adds over every source, get_user_ability_value). The Rune (152) is the
 * case this exists for: one script gives it at 1, and the spells that carry it carry 0, so `testability 152 1` passes once
 * the character is known to have it.
 */
export function buildQuestCaps(blocks: readonly BlockIn[], spells: readonly CapSourceIn[], carriers: readonly CapSourceIn[]): QuestCaps {
  const given = new Map<number, number>();
  const open = new Set<number>();
  for (const b of blocks) {
    for (const part of blockParts(b as Parameters<typeof blockParts>[0])) {
      for (const m of part.matchAll(/\b(giveability|addability|removeability)\s+(-?\d+)(?:\s+(-?\d+))?/g)) {
        const ab = Number(m[2]);
        if (!QUEST_ABILITIES.has(ab)) continue;
        if (m[1] !== "giveability") open.add(ab);
        else if (m[3] !== undefined) given.set(ab, Math.max(given.get(ab) ?? Number.NEGATIVE_INFINITY, Number(m[3] ?? 0)));
      }
    }
  }
  for (const c of carriers) for (const a of c.abilities ?? []) if (a && QUEST_ABILITIES.has(a.id)) open.add(a.id);
  for (const s of spells) for (const a of s.abilities ?? []) if (a && QUEST_ABILITIES.has(a.id) && a.value > 0) open.add(a.id);
  const out: Record<number, number> = {};
  for (const [ab, v] of given) if (!open.has(ab)) out[ab] = v;
  return out;
}

/** A text line the way the matcher reads it: ANSI stripped, runs of blanks as one, trimmed. */
export const normLine = (s: string): string => stripAnsi(s).replace(/\s+/g, " ").trim();

/** A line of this many characters or more can name a detector: a shorter one is a phrase other texts repeat. */
// cap: internal a detector line needs 12 characters to be distinctive
const MIN_LINE = 12;

/** The detector table: a normalised game line -> the `[ability, floor]` pairs seeing it proves. */
export type QuestDetectors = Record<string, [number, number][]>;

interface BlockIn {
  id: number;
  text: string;
  partTexts?: string[];
}
interface MessageIn {
  id: number;
  line1?: string;
  line2?: string;
  line3?: string;
}

/** What one script reference to a message or text block proves: the floors in force where it runs. */
interface Ref {
  block: number;
  floors: Map<number, number>;
}

/** Splits a text into the lines the client will see it as. */
const linesOf = (text: string): string[] => text.split(/\r?\n/).map(normLine).filter(Boolean);

/**
 * The detector table for the data: see the file comment. `blocks` are every text block (`textblocks.json`), `messages` every
 * message record (`messages.json`). A quest ability a script removes or adds to (`removeability` / `addability`) gets none.
 */
export function buildQuestDetectors(blocks: readonly BlockIn[], messages: readonly MessageIn[]): QuestDetectors {
  const resettable = new Set<number>();
  const refs = new Map<string, Ref[]>(); // "m<id>" / "t<id>" -> every script line that shows it
  for (const b of blocks) {
    for (const part of blockParts(b as Parameters<typeof blockParts>[0])) {
      for (const line of part.split(/\r?\n/)) {
        const tokens = line.split(":");
        const floors = new Map<number, number>();
        for (let i = opOf(tokens[0]) === null ? 1 : 0; i < tokens.length; i++) {
          const op = opOf(tokens[i]);
          if (op === null) continue;
          const w = tokens[i].trim().split(/\s+/);
          const a = (k: number) => atol(w[k + 1] ?? "");
          if (op === "removeability" || op === "addability") resettable.add(a(0));
          else if (op === "checkability" || op === "giveability") {
            if (QUEST_ABILITIES.has(a(0))) floors.set(a(0), Math.max(floors.get(a(0)) ?? 0, a(1)));
          } else if (op === "message" || op === "text" || op === "roomtext" || op === "remoteaction") {
            // remoteaction R M code dir shows message M (commands/textExits.ts remoteExitAction); roomtext shows the room, not the
            // typist, so a text block it names counts as a reference that proves nothing.
            const msg = op === "message" || op === "remoteaction";
            const id = op === "remoteaction" ? a(1) : a(0);
            if (!id) continue;
            const key = `${msg ? "m" : "t"}${id}`;
            const list = refs.get(key) ?? [];
            list.push({ block: b.id, floors: op === "roomtext" ? new Map() : new Map(floors) });
            refs.set(key, list);
          }
        }
      }
    }
    if (b.id > 0 && (b as { linkTo?: number }).linkTo) {
      const k = `t${(b as { linkTo?: number }).linkTo}`;
      const list = refs.get(k) ?? [];
      list.push({ block: b.id, floors: new Map() });
      refs.set(k, list);
    }
  }

  // The floors a source's references all agree on: the same block, and per ability the lowest of its lines.
  const proven = new Map<string, Map<number, number>>();
  for (const [key, list] of refs) {
    if (new Set(list.map((r) => r.block)).size !== 1) continue;
    let agreed: Map<number, number> | null = null;
    for (const r of list) {
      if (!agreed) agreed = new Map(r.floors);
      else for (const [ab, k] of [...agreed]) agreed.set(ab, Math.min(k, r.floors.get(ab) ?? 0));
    }
    for (const [ab, k] of agreed ?? []) if (k <= 0 || resettable.has(ab)) agreed!.delete(ab);
    if (agreed?.size) proven.set(key, agreed);
  }
  if (!proven.size) return {};

  // The lines each proving source shows, then those no other source repeats.
  const mine = new Map<string, string[]>();
  const messageById = new Map(messages.map((m) => [m.id, m]));
  const blockById = new Map(blocks.map((b) => [b.id, b]));
  const wanted = new Set<string>();
  for (const key of proven.keys()) {
    const id = Number(key.slice(1));
    const lines =
      key[0] === "m"
        ? (() => {
            const m = messageById.get(id);
            // A line with a % takes a name in (the room's view): not a fixed line.
            return m?.line1 && !m.line1.includes("%") ? linesOf(m.line1) : [];
          })()
        : linesOf(blockParts(blockById.get(id) as Parameters<typeof blockParts>[0]).join(""));
    const ok = lines.filter((l) => l.length >= MIN_LINE);
    mine.set(key, ok);
    for (const l of ok) wanted.add(l);
  }
  const owners = new Map<string, Set<string>>();
  const see = (line: string, key: string) => {
    if (!wanted.has(line)) return;
    const s = owners.get(line) ?? new Set();
    s.add(key);
    owners.set(line, s);
  };
  for (const b of blocks) for (const l of linesOf(blockParts(b as Parameters<typeof blockParts>[0]).join(""))) see(l, `t${b.id}`);
  for (const m of messages) for (const t of [m.line1, m.line2, m.line3]) if (t) for (const l of linesOf(t)) see(l, `m${m.id}`);

  const out: QuestDetectors = {};
  for (const [key, lines] of mine) {
    const floors = proven.get(key)!;
    for (const l of lines) {
      const o = owners.get(l);
      if (o && o.size === 1 && o.has(key)) out[l] = [...floors].sort((x, y) => x[0] - y[0]);
    }
  }
  return out;
}

/** The detector table as a lookup for the line stream. */
export class QuestLearner {
  constructor(private readonly detectors: QuestDetectors) {}

  get size(): number {
    return Object.keys(this.detectors).length;
  }

  /** The `[ability, floor]` pairs this game line proves (ANSI already stripped), or none. */
  feed(line: string): [number, number][] {
    const t = line.trim();
    if (t.length < MIN_LINE) return [];
    return this.detectors[t] ?? this.detectors[normLine(t)] ?? [];
  }
}

/**
 * Quest stages learned from a landing (`SYS-platform-beta/nav-quest-darkwood-landing`, s823). Some room phrases print the
 * same text whatever the stage and differ only in where they put you: the Darkwood portal 9:1291 (block 1462) casts 620 (lands
 * 9:1424) past `checkability 133 5`, else 621 (a random room 9:1292-1327). Arriving straight from the phrase's room in a room only
 * a proving line lands in proves the floor. Key `"<from>><to>"` (roomKey), value the phrases that lead there and the floors.
 */
export type QuestLandings = Record<string, { phrases: string[]; floors: [number, number][] }>;

interface LandingRoomIn {
  mapNumber: number;
  roomNumber: number;
  specialCommand?: number;
  exits?: { destination?: { map: number; x: number } }[];
}
interface LandingSpellIn {
  id: number;
  min?: number;
  max?: number;
  abilities?: { id: number; value: number }[];
}

/** Where a spell can put its target: a room range and a map range (castEffect's 140 / 141 rule, a 0 taking the [min, max] roll). */
function spellLands(s: LandingSpellIn | undefined): { rooms: [number, number]; maps: [number, number] } | null {
  const v = (id: number) => s?.abilities?.find((x) => x.id === id)?.value;
  const room = v(140), map = v(141);
  if (!s || room === undefined || map === undefined) return null;
  const span = (x: number): [number, number] => (x !== 0 ? [x, x] : [s.min ?? 0, s.max ?? 0]);
  return { rooms: span(room), maps: span(map) };
}
const within = (r: [number, number], n: number) => n >= r[0] && n <= r[1];

/** The landing table for the data: see `QuestLandings`. A spell cast anywhere else that can land in the room rules it out. */
export function buildQuestLandings(blocks: readonly BlockIn[], rooms: readonly LandingRoomIn[], spells: readonly LandingSpellIn[]): QuestLandings {
  const blockById = new Map(blocks.map((b) => [b.id, b]));
  const spellById = new Map(spells.map((s) => [s.id, s]));
  const resettable = new Set<number>();
  for (const b of blocks) {
    for (const part of blockParts(b as Parameters<typeof blockParts>[0])) {
      for (const m of part.matchAll(/\b(?:removeability|addability)\s+(\d+)/g)) resettable.add(Number(m[1]));
    }
  }
  type Move = { phrase: string; spell?: number; map: [number, number]; room: [number, number]; floors: Map<number, number> };
  const out: QuestLandings = {};
  for (const r of rooms) {
    if (!r.specialCommand) continue;
    const moves: Move[] = [];
    for (const part of blockParts(blockById.get(r.specialCommand) as Parameters<typeof blockParts>[0])) {
      for (const line of part.split(/\r?\n/)) {
        const tokens = line.split(":");
        if (tokens.length < 2) continue;
        const floors = new Map<number, number>();
        for (let i = 1; i < tokens.length; i++) {
          const op = opOf(tokens[i]);
          const w = tokens[i].trim().split(/\s+/);
          const a = (k: number) => atol(w[k + 1] ?? "");
          if ((op === "checkability" || op === "giveability") && QUEST_ABILITIES.has(a(0))) floors.set(a(0), Math.max(floors.get(a(0)) ?? 0, a(1)));
          else if (op === "cast") {
            const lands = spellLands(spellById.get(a(0)));
            if (lands) moves.push({ phrase: tokens[0].trim().toLowerCase(), spell: a(0), map: lands.maps, room: lands.rooms, floors: new Map(floors) });
          } else if (op === "teleport") moves.push({ phrase: tokens[0].trim().toLowerCase(), map: [a(1), a(1)], room: [a(0), a(0)], floors: new Map(floors) });
        }
      }
    }
    for (const m of moves) {
      if (m.room[0] !== m.room[1] || m.map[0] !== m.map[1] || !m.floors.size) continue;
      const [to, toMap] = [m.room[0], m.map[0]];
      if (r.exits?.some((e) => e.destination?.map === toMap && e.destination.x === to)) continue;
      const reach = moves.filter((o) => within(o.room, to) && within(o.map, toMap));
      const mine = new Set(reach.map((o) => o.spell).filter((s) => s !== undefined));
      // Any other spell that can land there could be the player's own cast: the landing proves nothing.
      if (spells.some((s) => !mine.has(s.id) && (() => { const l = spellLands(s); return !!l && within(l.rooms, to) && within(l.maps, toMap); })())) continue;
      const floors: [number, number][] = [];
      for (const [ab, k] of m.floors) {
        const least = Math.min(...reach.map((o) => o.floors.get(ab) ?? 0));
        if (least > 0 && !resettable.has(ab)) floors.push([ab, least]);
      }
      if (!floors.length) continue;
      const key = `${r.mapNumber}:${r.roomNumber}>${toMap}:${to}`;
      out[key] = { phrases: [...new Set(reach.map((o) => o.phrase))].sort(), floors: floors.sort((x, y) => x[0] - y[0]) };
    }
  }
  return out;
}

const typedPhrase = (sent: string) => sent.trim().toLowerCase().replace(/\s+/g, " ");

/** Whether `sent`, typed in `from`, is a phrase some landing leaves from (the stream keeps it: the move is silent until a look). */
export function isLandingPhrase(landings: QuestLandings, from: string, sent: string): boolean {
  const typed = typedPhrase(sent);
  for (const [key, hit] of Object.entries(landings)) {
    if (key.startsWith(`${from}>`) && hit.phrases.some((p) => wildcardMatch(p, typed))) return true;
  }
  return false;
}

/** The floors a move proves: `from` -> `to` (roomKey) right after the typist sent `sent`, matched as the game matches a phrase. */
export function landingFloors(landings: QuestLandings, from: string | null, to: string | null, sent: string): [number, number][] {
  if (!from || !to || from === to) return [];
  const hit = landings[`${from}>${to}`];
  if (!hit) return [];
  const typed = typedPhrase(sent);
  return hit.phrases.some((p) => wildcardMatch(p, typed)) ? hit.floors : [];
}
