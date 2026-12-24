import type { Player } from "../types/player.js";
import { contentEpoch } from "../data/contentEpoch.js";
import type { GameData, RoomTemplate } from "../types/templates.js";
import { roomKey } from "../types/templates.js";
import type { RoomCoords } from "../types/common.js";
import type { WorldState } from "../world/state.js";
import type { AccumulatedAbilities } from "../player/abilities.js";
import { SEE_HIDDEN_ABILITY_ID, getAbility } from "../player/abilities.js";
import { dynamicAbilityMap } from "../player/stats.js";
import { othersLookCached, type OthersLook } from "./selfView.js";
import { computeLightLevel, playerLightAbilities, playerRoomLightFrom } from "../commands/light.js";

/**
 * The ability tables behind the panel's light and see-hidden checks, kept across sweeps per player and reused while the
 * player's ability inputs are unchanged. The inputs are every field `gatherAbilitySources` / `activeSpellNegations` read
 * (race, class, grant table, spell slots with power, worn items, weapon, carried items), compared value by value (no hash,
 * so no collision). A player under a dynamic-source hold (`player.dynamicSources`) bypasses the cache. With
 * `checkAbilityCache(true)` (tests) every hit is recomputed and a difference throws: a missed input fails loudly.
 */
interface CachedAbilities {
  inputs: number[];
  light: AccumulatedAbilities;
  dyn: Map<number, number> | null;
}
const abilityCache = new WeakMap<Player, CachedAbilities>();
// On under vitest: every test that settles a panel also proves the cache (a hit recomputed and compared).
let checking = process.env.VITEST === "true";
/** Tests: recompute on every cache hit and throw on a difference. */
export function checkAbilityCache(on: boolean): void {
  checking = on;
}
/** Whether caches keyed to `readInputs` recompute and compare every hit (on under vitest; `othersLookCached` uses it too). */
export function abilityCacheChecking(): boolean {
  return checking;
}

/** The ability inputs in a fixed order; `inputsMatch` compares in the same order (hot path: plain loops, no closures). */
export function readInputs(p: Player): number[] {
  const out: number[] = [contentEpoch(), Number(p.raceId), Number(p.classId)];
  const g = p.abilityGrants ?? NO_GRANTS;
  out.push(g.length);
  for (let j = 0; j < g.length; j++) out.push(g[j]!.id, g[j]!.value);
  const sp = p.activeSpells;
  out.push(sp.length);
  for (let j = 0; j < sp.length; j++) {
    const x = sp[j];
    out.push(x == null ? -1 : Number(x.spellId), x == null ? 0 : x.power);
  }
  const eq = p.equipment;
  out.push(eq.length);
  for (let j = 0; j < eq.length; j++) out.push(eq[j]?.templateId ?? -1);
  out.push(p.weapon?.templateId ?? -1);
  const inv = p.inventory;
  out.push(inv.length);
  for (let j = 0; j < inv.length; j++) out.push(inv[j]?.templateId ?? -1);
  return out;
}

/** True when `p`'s ability inputs equal `k` (a `readInputs` result), element by element. */
export function inputsMatch(p: Player, k: readonly number[]): boolean {
  let i = 0;
  if (k[i++] !== contentEpoch()) return false; // a publish changed a template behind these ids
  if (k[i++] !== Number(p.raceId) || k[i++] !== Number(p.classId)) return false;
  const g = p.abilityGrants ?? NO_GRANTS;
  if (k[i++] !== g.length) return false;
  for (let j = 0; j < g.length; j++) if (k[i++] !== g[j]!.id || k[i++] !== g[j]!.value) return false;
  const sp = p.activeSpells;
  if (k[i++] !== sp.length) return false;
  for (let j = 0; j < sp.length; j++) {
    const x = sp[j];
    if (x == null) {
      if (k[i++] !== -1 || k[i++] !== 0) return false;
    } else if (k[i++] !== Number(x.spellId) || k[i++] !== x.power) return false;
  }
  const eq = p.equipment;
  if (k[i++] !== eq.length) return false;
  for (let j = 0; j < eq.length; j++) if (k[i++] !== (eq[j]?.templateId ?? -1)) return false;
  if (k[i++] !== (p.weapon?.templateId ?? -1)) return false;
  const inv = p.inventory;
  if (k[i++] !== inv.length) return false;
  for (let j = 0; j < inv.length; j++) if (k[i++] !== (inv[j]?.templateId ?? -1)) return false;
  return i === k.length;
}
const NO_GRANTS: readonly { id: number; value: number }[] = [];

/** The values the panel reads from the tables (light 13/14/53, the see-hidden word): what the check compares. */
function usedValues(light: AccumulatedAbilities, dyn: Map<number, number> | null): string {
  return `${getAbility(light, 13)},${getAbility(light, 14)},${getAbility(light, 53)},${dyn ? (dyn.get(SEE_HIDDEN_ABILITY_ID) ?? 0) : "-"}`;
}

/**
 * SYS-platform-beta/perf-panel-sync (PERF-1): one settle sweep's read-only view of the world. The client panels
 * (`OccupantsView`) settle every session after each command and at the end of each tick; without this each session
 * scanned every player in the world for its room and rebuilt the ability tables behind the light gate, so the sweep cost
 * grew like players squared.
 *
 * Built once per sweep and dropped after it; valid only while the world does not change, which holds inside a sweep (the
 * panel sync reads and sends, it never mutates). Every value is exactly what the one-off functions return
 * (`getLightLevel`, `seesHidden`, the `allPlayers()` room filter), only computed once per sweep. The one thing kept across
 * sweeps is the ability tables, keyed to their inputs (`abilityCache` above).
 * Proof: the panel equivalence golden (`panelEquivalence.golden.test.ts`) and
 * `settleSweep.test.ts` (each memo against the one-off function).
 */
export class SettleSweep {
  private byRoom: Map<string, Player[]> | null = null;
  private lightMaps = new Map<number, AccumulatedAbilities>();
  private dynMaps = new Map<number, Map<number, number>>();
  private roomLights = new Map<number, number>();
  private channelSorted = new Map<string, Player[]>();
  private entries = new Map<number, CachedAbilities>();
  /** load-occupants-crowd-quadratic: each listed player's look once per sweep, not once per listener (N^2 per crowded line). */
  private looks = new Map<Player, OthersLook>();

  /** Scope "rooms" (s446): rooms are read one at a time by a coordinate scan (a prompt's or a broadcast's few rooms). */
  private oneRoom = new Map<string, Player[]>();

  /**
   * `scope`: "world" (a server-wide sweep: one index of every room) or "rooms" (a one-off settle or one broadcast: only the
   * rooms asked for, each by one scan; s446, the per-prompt settle built the whole index for one room, O(players) per prompt).
   */
  constructor(
    readonly world: WorldState,
    readonly gameData: GameData,
    private readonly scope: "world" | "rooms" = "world",
  ) {}

  /** What `look <player>` shows of `p` (`othersLookCached`), once per sweep: the world does not change while a sweep runs. */
  othersLook(p: Player): OthersLook {
    let look = this.looks.get(p);
    if (!look) this.looks.set(p, (look = othersLookCached(p, this.gameData)));
    return look;
  }

  /** The players in the room, in `allPlayers()` order (the order of the scans this replaces). */
  playersIn(at: RoomCoords): readonly Player[] {
    if (this.scope === "rooms") {
      const k = roomKey(at);
      let list = this.oneRoom.get(k);
      if (!list) {
        list = [];
        for (const p of this.world.allPlayers()) {
          const r = p.room;
          if (r.map === at.map && r.x === at.x && r.y === at.y && r.z === at.z) list.push(p);
        }
        this.oneRoom.set(k, list);
      }
      return list;
    }
    if (!this.byRoom) {
      this.byRoom = new Map();
      for (const p of this.world.allPlayers()) {
        const k = roomKey(p.room);
        const list = this.byRoom.get(k);
        if (list) list.push(p);
        else this.byRoom.set(k, [p]);
      }
    }
    return this.byRoom.get(roomKey(at)) ?? [];
  }

  /**
   * The players in the room in `playersInChannelOrder()` order (the `_NTERMS` walk `roomOccupants` uses): that is a
   * stable sort of `allPlayers()` by channel, so a stable sort of the room's subset gives the same order.
   */
  playersInChannelOrder(at: RoomCoords): readonly Player[] {
    const k = roomKey(at);
    let out = this.channelSorted.get(k);
    if (!out) {
      const ch = (p: Player): number => this.world.channelOf(p.id) ?? Number.MAX_SAFE_INTEGER;
      out = [...this.playersIn(at)].sort((a, b) => ch(a) - ch(b));
      this.channelSorted.set(k, out);
    }
    return out;
  }

  /** The player's cache entry, valid for this sweep (inputs checked once per sweep); null under a dynamic-source hold. */
  private cached(p: Player): CachedAbilities | null {
    if (p.dynamicSources) return null;
    let c = this.entries.get(p.id);
    if (c) return c;
    c = abilityCache.get(p);
    if (!c || !inputsMatch(p, c.inputs)) {
      c = { inputs: readInputs(p), light: playerLightAbilities(p, this.gameData), dyn: null };
      abilityCache.set(p, c);
    } else if (checking) {
      const fresh = usedValues(playerLightAbilities(p, this.gameData), dynamicAbilityMap(p, this.gameData));
      const held = usedValues(c.light, c.dyn ?? dynamicAbilityMap(p, this.gameData));
      if (fresh !== held) throw new Error(`settleSweep: stale ability cache for ${p.name}: ${held} vs ${fresh} (an ability input is missing from walkInputs)`);
    }
    this.entries.set(p.id, c);
    return c;
  }

  /** `playerLightAbilities` (cached across sweeps while the inputs are unchanged). */
  lightAbilities(p: Player): AccumulatedAbilities {
    const c = this.cached(p);
    if (c) return c.light;
    let m = this.lightMaps.get(p.id);
    if (!m) {
      m = playerLightAbilities(p, this.gameData);
      this.lightMaps.set(p.id, m);
    }
    return m;
  }

  /** `seesHidden` (the stored see-hidden bit; cached across sweeps while the inputs are unchanged). */
  seesHidden(p: Player): boolean {
    const c = this.cached(p);
    let m: Map<number, number> | undefined;
    if (c) m = c.dyn ??= dynamicAbilityMap(p, this.gameData);
    else {
      m = this.dynMaps.get(p.id);
      if (!m) {
        m = dynamicAbilityMap(p, this.gameData);
        this.dynMaps.set(p.id, m);
      }
    }
    return ((m.get(SEE_HIDDEN_ABILITY_ID) ?? 0) & 0x2000) !== 0;
  }

  /** `playerRoomLight`, once per player per sweep. */
  roomLight(p: Player): number {
    let v = this.roomLights.get(p.id);
    if (v === undefined) {
      v = playerRoomLightFrom(p, this, this.gameData);
      this.roomLights.set(p.id, v);
    }
    return v;
  }

  /** `getLightLevel(viewer, room, world, gameData)`. */
  lightLevel(viewer: Player, room: RoomTemplate): number {
    return computeLightLevel(room.lightLevel, this.lightAbilities(viewer), this.playersIn(viewer.room).map((p) => this.roomLight(p)));
  }
}
