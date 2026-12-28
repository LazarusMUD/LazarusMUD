import { buildGameData } from "../data/loader.js";
import { worldLoadWords } from "./worldLoadWords.js";
import { WorldDataError } from "../data/worldData.js";
import { blockIsLive } from "../quests/host.js";
import type { TextBlock } from "../types/templates.js";
import { ITEM_KEY, SCHEMAS, checkRecord, keyExitItem, roomId, roomSpawnFields, roomSpawns, spawnCandidateOf } from "@lazarus/game-model";
import { scriptEntries } from "./scriptEntries.js";
import { scriptRefs, type ScriptTarget } from "./scriptRefs.js";
import type { ContentStore } from "./store.js";
import { ExitType } from "../types/index.js";
import { RoomAttribute } from "../world/roomAttributes.js";
import { checkDeletes, danglingIssues, type DraftDelete, type Issue, type LiveUse } from "./xref.js";

/*
 * The whole-world check (SYS-platform-beta/editor-p1-xref-checker): every issue a world has, for `compareToBase` to split
 * into baseline warnings and new errors. Node-side (it builds the GameData the engine would run, to ask `blockIsLive`); the
 * pure checks live in xref.ts.
 */

export interface WorldCheckInput {
  store: ContentStore;
  /** The draft's deletes and the live state they are checked against (omit outside a running server). */
  deletes?: readonly DraftDelete[];
  live?: LiveUse;
}

export function checkWorld({ store, deletes = [], live }: WorldCheckInput): Issue[] {
  const issues = danglingIssues(store.danglingRefs());

  // Advisory spans (game-model ADVISORY_RANGES, main s665): a value the DLL would load but outside its table's span is a
  // warning, never a refusal (the store already refused anything outside the stored width).
  for (const kind of ["rooms", "items", "monsters"] as const) {
    const schema = SCHEMAS[kind];
    store.all(kind).forEach((rec, i) => {
      const id = schema.idOf(rec, i);
      for (const w of checkRecord(schema, rec).warnings) {
        issues.push({ severity: "warning", code: "advisory-range", kind, id, field: w.slice(0, w.indexOf(":")), message: `${kind} ${id}: ${w}` });
      }
    });
  }

  // Key exits naming a non-key item (SYS-platform-beta/editor-key-exit-nonkey-item): use_no_target tries an
  // exit only with a key item, so USE never unlocks it; cmd_picklock, cmd_bash on a door or gate (:647)
  // and the far side's key still do, hence a warning. A missing item is the dangling-ref warning above, so it is skipped here.
  store.all("rooms").forEach((rec, i) => {
    const id = SCHEMAS.rooms.idOf(rec, i);
    for (const exit of (rec.exits as Record<string, unknown>[] | undefined) ?? []) {
      // The other way round: an item exit (type 3) looks for its item in the pack only (move_user), and a key is
      // never there: it goes on the key ring. So nobody can pass (SYS-platform-beta/editor-item-exit-key).
      if (exit.type === 3 && typeof exit.para1 === "number" && exit.para1 > 0 && store.get("items", String(exit.para1))?.type === ITEM_KEY) {
        issues.push({
          severity: "warning", code: "item-exit-key", kind: "rooms", id, field: "exits[].para1", refKind: "items", refId: String(exit.para1),
          message: `rooms ${id} exits[].para1 (exit ${String(exit.direction)}): item ${exit.para1} is a key, which players hold on the key ring, ` +
            `and this kind of exit looks only in the pack, so nobody can pass; use a locked exit (type 2), or an item that is not a key`,
        });
      }
      const key = keyExitItem(exit);
      const item = key && store.get("items", String(key.id));
      if (!key || !item || item.type === ITEM_KEY) continue;
      const door = exit.type === 2 ? "picking the lock" : "picking or bashing it";
      issues.push({
        severity: "warning",
        code: "key-exit-not-key",
        kind: "rooms",
        id,
        field: `exits[].${key.field}`,
        refKind: "items",
        refId: String(key.id),
        message: `rooms ${id} exits[].${key.field} (exit ${String(exit.direction)}): item ${key.id} is not a key (type ` +
          `${String(item.type)}), so USE never unlocks it; ${door} or a key on the far side still works`,
      });
    }
  });

  // Script ops (ADR-0036): the store indexes each block's script refs at write time (dangling ones are above); the
  // problems (tokens the interpreter skips, `flag`) are warnings.
  const targets: { block: number; t: ScriptTarget }[] = [];
  for (const rec of store.all("textblocks")) {
    const block = rec as unknown as TextBlock;
    const sr = scriptRefs(block);
    for (const t of sr.targets) targets.push({ block: block.id, t });
    for (const p of sr.problems) {
      issues.push({
        severity: "warning",
        code: "script-op",
        kind: "textblocks",
        id: String(block.id),
        field: `part ${p.part} line ${p.line}: ${p.token}`,
        message: `textblock ${block.id} part ${p.part} line ${p.line}: ${p.message}`,
      });
    }
  }

  // Hidden exits nobody can open (SYS-platform-beta/editor-check-hidden-exit-zero). The move gate passes para1 bits 1, 4 and 8
  // (commands/move/exitGate.ts), SEARCH finds only bit 2 (commands/search.ts); with none of them the exit opens only by a
  // lever exit (type 0xc: destination room, para2 % 10 = the direction) or a script's `remoteaction` on its room number.
  const num = (v: unknown): number => (typeof v === "number" ? v : 0);
  const exitsOf = (rec: Record<string, unknown>) => (rec.exits as Record<string, unknown>[] | undefined) ?? [];
  const levered = new Set<string>();
  for (const rec of store.all("rooms")) {
    for (const e of exitsOf(rec)) {
      const to = e.destination as { map?: unknown; x?: unknown } | undefined;
      if (e.type === ExitType.Blocked) levered.add(`${roomId(num(to?.map), num(to?.x))} ${num(e.para2) % 10}`);
    }
  }
  const scripted = new Set(targets.flatMap(({ t }) => (t.op === "remoteaction" ? [t.room] : [])));
  const candidates = store.all("monsters").map(spawnCandidateOf);
  store.all("rooms").forEach((rec, i) => {
    const id = SCHEMAS.rooms.idOf(rec, i);
    for (const e of exitsOf(rec)) {
      // Only a Map Change exit leaves the map, for the one in para1; every other type stays in its own (move_user
      // 3606-3626; vanilla has no other). SYS-platform-beta/editor-link-across-maps-type.
      const to = e.destination as { map?: unknown; x?: unknown } | undefined;
      const change = e.type === ExitType.AddOnGated;
      const crosses = num(to?.x) > 0 && num(to?.map) !== (change ? num(e.para1) : num(rec.mapNumber));
      if (crosses && store.has("rooms", roomId(num(to?.map), num(to?.x)))) { // a missing room is the dangling-ref issue above
        issues.push({
          severity: "warning", code: "exit-crosses-maps", kind: "rooms", id, field: change ? "exits[].para1" : "exits[].type",
          message: `rooms ${id} exits[].${change ? "para1" : "type"} (exit ${String(e.direction)}): it leads to map ${num(to?.map)}, ` +
            (change ? `but its Map Number is ${num(e.para1)}; use ${num(to?.map)}` : `and only a Map Change exit (type 8) leads to another map; use one, with Map Number ${num(to?.map)}`),
        });
      }
      if (e.type !== ExitType.Hidden || (num(e.para1) & 0x0f) !== 0) continue;
      if (levered.has(`${id} ${num(e.direction)}`) || scripted.has(num(rec.roomNumber))) continue;
      issues.push({
        severity: "warning", code: "hidden-exit-shut", kind: "rooms", id, field: "exits[].para1",
        message: `rooms ${id} exits[].para1 (exit ${String(e.direction)}): this hidden exit is shut, a search never finds it and no lever ` +
          `or script opens it, so nobody can pass; use 2 to let a search find it`,
      });
    }
    // LIST, BUY, SELL, TRAIN and the bank commands test Room Type before they read the shop number (cmd_buy, cmd_list
    // 2231, cmd_deposit; commands/shop.ts getShop); only APPRAISE goes by the number alone (cmd_appraise :5738).
    if (num(rec.roomType) !== 1 && num(rec.shopNum) > 0 && store.has("shops", String(num(rec.shopNum)))) {
      issues.push({
        severity: "warning", code: "shop-shut", kind: "rooms", id, field: "shopNum",
        message: `rooms ${id} shopNum: shop ${num(rec.shopNum)} does not open here, because Room Type isn't Shop; set Room Type to Shop (1), or Shop Number to 0`,
      });
    }
    // Every attack in a Protected room is refused, both ways (commands/attack.ts, combat/autocombat.ts), so what it makes can't be
    // fought (SYS-platform-beta/editor-check-protected-spawn). The room's own keeper (permNpc) is no spawn and is meant to be safe.
    if ((num(rec.attributes) & RoomAttribute.Protected) === 0) return;
    const made = roomSpawns(roomSpawnFields(rec), candidates);
    if (!made.length) return;
    issues.push({
      severity: "warning", code: "protected-spawn", kind: "rooms", id, field: "attributes",
      message: `rooms ${id}: this room is Protected and makes monsters (${made.slice(0, 3).map((m) => m.name).join(", ")}` +
        `${made.length > 3 ? ` and ${made.length - 3} more` : ""}), and nobody can fight in a Protected room; clear Protected, or set Monster Limit to 0`,
    });
  });

  // Blocks the engine will not run: every script entry point (census s563), each asked as its consumer asks (blockIsLive).
  // An entry the engine refuses leaves its trigger dead: the room command, the answer's hand-in, the death hook, the spell.
  // A world the engine would refuse to load (a world.json anchor on a missing room: data/worldData.ts checkWorldAnchors) is
  // one error, and the checks below that need the loaded world are skipped; its dangling-ref issue is above already.
  let gameData: ReturnType<typeof buildGameData>;
  try {
    gameData = buildGameData(store.rawContent());
  } catch (e) {
    if (!(e instanceof WorldDataError)) throw e;
    issues.push({ severity: "error", code: "world-load", kind: "world", id: "world", message: `The game can't load this world. ${worldLoadWords(e)}` });
    if (live) issues.push(...checkDeletes(deletes, live, (k, id) => store.has(k, id)));
    return issues;
  }
  const entries = new Map<number, string[]>();
  const entry = (block: number, from: string) => {
    if (block <= 0 || !gameData.textBlocks.has(block)) return; // 0 = none; a missing block is a dangling-ref issue
    const list = entries.get(block);
    if (list) list.push(from);
    else entries.set(block, [from]);
  };
  // every script entry (scriptEntries.ts, shared with the quest graph)
  for (const e of scriptEntries(gameData)) entry(e.block, e.label);
  for (const id of [...entries.keys()].sort((a, b) => a - b)) {
    if (blockIsLive({ gameData }, id)) continue;
    const from = entries.get(id) ?? [];
    issues.push({
      severity: "error", // ADR-0036: every op must be one the port runs; vanilla's own are baseline warnings
      code: "script-not-run",
      kind: "textblocks",
      id: String(id),
      message: `textblock ${id} runs as a script (${from.slice(0, 3).join("; ")}${from.length > 3 ? `; and ${from.length - 3} more` : ""}) but the engine can't run it yet: it casts a spell the engine can't cast`,
    });
  }

  // Rooms a script reaches at run time (scriptRefs targets). `remoteaction` takes a room number on the player's map: one that
  // no map has never does anything (quests/host.ts remoteAction: no room, no action). A `teleport_<area>` draw that lands on
  // a missing room fails the line (script.ts teleportOp -> Failed). Warnings: the author may mean it (a room still to build).
  const roomNumbers = new Set<number>();
  const roomIds = new Set<string>();
  for (const r of gameData.rooms.values()) {
    roomNumbers.add(r.coords.x);
    roomIds.add(roomId(r.coords.map, r.coords.x));
  }
  for (const { block, t } of targets) {
    if (t.op === "remoteaction") {
      if (roomNumbers.has(t.room)) continue;
      issues.push({
        severity: "warning",
        code: "script-op",
        kind: "textblocks",
        id: String(block),
        field: `part ${t.part} line ${t.line}: remoteaction ${t.room}`,
        message: `textblock ${block} part ${t.part} line ${t.line}: remoteaction names room ${t.room}, which no map has, so it does nothing`,
      });
    } else {
      const missing: number[] = [];
      for (const [lo, hi] of new Map(t.ranges.map((r) => [r.join(), r])).values()) {
        for (let n = lo; n <= hi; n++) if (!roomIds.has(roomId(t.map, n))) missing.push(n);
      }
      if (!missing.length) continue;
      const shown = missing.slice(0, 5).join(", ") + (missing.length > 5 ? ` and ${missing.length - 5} more` : "");
      issues.push({
        severity: "warning",
        code: "script-op",
        kind: "textblocks",
        id: String(block),
        field: `part ${t.part} line ${t.line}: ${t.area}`,
        message: `textblock ${block} part ${t.part} line ${t.line}: ${t.area} can draw rooms that map ${t.map} lacks (${shown}): that line then fails`,
      });
    }
  }

  if (live) issues.push(...checkDeletes(deletes, live, (k, id) => store.has(k, id)));
  return issues;
}
