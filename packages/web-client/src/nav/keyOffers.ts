/**
 * SYS-platform-beta/headless-key-offers-parity: the one place a travel run is told where a key can be had, so the browser tab
 * (`useTravel`) and the headless client (`headless/HeadlessClient.ts`, the offline/away autopilot) cannot drift. Before this
 * the tab composed the offers itself and the headless client never shared any: an away trip needing a key stopped on "key
 * needed" though the tab's run would have fetched it.
 *
 * - `KeySources`: one character's key memory (floors seen this sitting, `SeenKeys`), fed from the game state, and the offers
 *   it makes now: floors (A), lairs by the sysop's LOOPDROPS option (B), keyed doors' guards (G) and room scripts' phrases (S), leaving out monsters set
 *   to avoid or ignore (`keyDetour.ts`).
 * - `armRunner`: every `share*` call a new runner gets (`shareKeys`, then `shareDrops` when the session keeps drops).
 * - `dropsQueries`: the LOOPDROPS `data` ask for B's drop rows, once a connection.
 */

import type { PartyDrops } from "@lazarus/automation/automation/droppedMembers";
import type { LoopDrops, ServerOptions } from "@lazarus/automation/model/serverOptions";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { NavCatalog, SpawnTable } from "@lazarus/automation/nav/catalog";
import type { DropsQuery } from "@lazarus/automation/nav/drops";
import { carriedNeedNames, guardOffers, lairOffers, scriptOffers, SeenKeys, type KeyOffer } from "@lazarus/automation/nav/keyDetour";
import { getKeyDrops, learnKeyDrop } from "./keyDropsStore.js";
import type { MonsterRule } from "@lazarus/automation/nav/travel";

/** What the offers read from the game state. */
export type KeyState = Pick<GameState, "characterName" | "floorRoom" | "itemsOnGround" | "lastKill" | "loopDrops"> & {
  loopDropsById?: GameState["loopDropsById"];
  serverOptions?: Pick<ServerOptions, "loopDrops">;
};

/** The sysop's LOOPDROPS option as the runner reads it (vanilla `seen` until the engine says). */
export function dropsMode(st: Pick<KeyState, "serverOptions">): LoopDrops {
  return st.serverOptions?.loopDrops ?? "seen";
}

/** One character's key sources: the floors it saw this sitting (A) and, through `offers`, the lairs (B) and guards (G). */
export class KeySources {
  private readonly seen = new SeenKeys();
  private last: { graph: RoomGraph; floor: string | null; ground: readonly string[]; kill: KeyState["lastKill"] } | null = null;

  /**
   * A state seen: a kill line marks its room, and a floor read there after it credits a new key to the monster (kept across
   * sittings, `keyDropsStore.ts`). The floor's own room (`floorRoom`), not the current one: the room text comes before the
   * move's `room` push (travel-key-detour-live). The same floor, ground and kill seen again is skipped, so a caller may feed
   * every state (the headless client) or only changes (the tab's effect) alike.
   */
  note(graph: RoomGraph | null, st: KeyState): void {
    if (!graph) return;
    const l = this.last;
    if (l && l.graph === graph && l.floor === st.floorRoom && l.ground === st.itemsOnGround && l.kill === st.lastKill) return;
    this.last = { graph, floor: st.floorRoom, ground: st.itemsOnGround, kill: st.lastKill };
    this.seen.kill(st.lastKill);
    const floor = st.floorRoom;
    if (!floor) return;
    for (const d of this.seen.see(floor, st.itemsOnGround, carriedNeedNames(graph))) learnKeyDrop(st.characterName, d.monster, d.item);
  }

  /** Where a key can be had now: floors seen (A), lairs by the LOOPDROPS option (B), keyed doors' guards (G). */
  offers(graph: RoomGraph | null, st: KeyState, table: SpawnTable | undefined, rules: ReadonlyMap<string, MonsterRule>): KeyOffer[] {
    if (!graph) return [];
    const rule = (m: string) => rules.get(m);
    // travel-guarded-door-keys: a keyed door's own guard, in every LOOPDROPS mode (owner s651); travel-room-script-item-source:
    // a room script's item for a typed phrase (owner s652), likewise. nav-errand-opener-items: floors (A) and lairs (B) look for
    // every item a way takes carried (`carriedNeedNames`), not door keys only: the bloodstone orb rubbed at Lower Caverns 8:398.
    return [...this.seen.offers(), ...lairOffers(dropsMode(st), carriedNeedNames(graph), table, getKeyDrops(st.characterName), st.loopDrops, rule, st.loopDropsById ?? {}), ...guardOffers(graph, rule), ...scriptOffers(graph)];
  }
}

/** The runner methods `armRunner` calls (`TravelRunner`'s own). */
export interface ArmableRunner {
  shareKeys(sources: () => { offers: readonly KeyOffer[]; mode: LoopDrops }): unknown;
  shareDrops(drops: PartyDrops): unknown;
}

/** What a new runner is given: the key sources read at each re-plan, and the session's drop memory if it keeps one. */
export interface RunnerShares {
  keys: KeySources;
  graph: () => RoomGraph | null;
  state: () => KeyState;
  catalog: () => NavCatalog | null | undefined;
  /** The run's monster rules (avoid / ignore leave a lair or guard out). */
  rules: ReadonlyMap<string, MonsterRule>;
  drops?: PartyDrops;
}

/** Every `share*` call a new runner gets, the tab's and the headless client's alike. */
export function armRunner<R extends ArmableRunner>(runner: R, s: RunnerShares): R {
  runner.shareKeys(() => {
    const st = s.state();
    return { offers: s.keys.offers(s.graph(), st, s.catalog()?.spawnTable, s.rules), mode: dropsMode(st) };
  });
  if (s.drops) runner.shareDrops(s.drops);
  return runner;
}

/**
 * LOOPDROPS `data`: the `dropsQuery` frames asking the drop rows of every monster that spawns, and of every monster another brings
 * as it dies (`SpawnTable.summons`: one that spawns nowhere, as at the Black Fortress altar; nav-gated-loop-black-fortress-run),
 * and of every monster a typed phrase brings (`SpawnTable.called`: the obsidian statue at the Black Steel Gate), 200 names a frame.
 */
export function dropsQueries(table: SpawnTable): DropsQuery[] {
  const names = [...new Set([...table.monsters.map((m) => m.name.toLowerCase()), ...(table.summons ?? []).map((s) => s.m), ...(table.called ?? []).map((c) => c.m)])];
  const ids = [...new Set(table.monsters.flatMap((m) => (m.id === undefined ? [] : [m.id])))];
  const out: DropsQuery[] = [];
  // cap: abuse 200 a frame, the engine's per-frame bound (handleDropsQuery)
  for (let i = 0; i < Math.max(names.length, ids.length); i += 200) {
    const sliceIds = ids.slice(i, i + 200);
    out.push({ type: "dropsQuery", monsters: names.slice(i, i + 200), ...(sliceIds.length ? { ids: sliceIds } : {}) });
  }
  return out;
}
