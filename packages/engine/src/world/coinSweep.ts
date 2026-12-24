/**
 * COIN SWEEP — the between-sessions utility's `coin_sweep` (recovered source), which the sysop ran by hand
 * with the BBS down. Here the admin console runs it: at once (`coin-sweep` verb) or in the nightly cleanup when NIGHTSWP is on
 * (owner 2026-10-28). Its options are the console's COINSWP and GCOINSW (data/sysopOptions.ts).
 *
 * Every room record is read; a room whose `ganghouse` is 0, or any room when GCOINSW is yes, loses the floor and hidden coins
 * of each kind up to the level: 2 copper, 3 silver, 4 gold, 5 platinum. Level 6 (USER_DEFINED) clears the floor runic and,
 * (sic) the hidden copper in place of the hidden runic (vanilla, kept). A kind goes only when its floor or hidden count is
 * non-zero. NONE (1) sweeps nothing: MBBSEmu `tokopt` counts from 1, so COPPER is 2 (the recovered source's comment counts
 * from 0, which the sysop prompt for the sweep level also rules out).
 * The rooms are saved with the next world snapshot.
 */
import type { Currency, Room } from "../types/world.js";
import type { WorldState } from "./state.js";

export interface CoinSweepTotals {
  /** Rooms that lost a coin. */
  rooms: number;
  /** Coins taken, floor and hidden together, by kind. */
  coins: Currency;
}

const KINDS: [level: number, kind: keyof Currency][] = [[2, "copper"], [3, "silver"], [4, "gold"], [5, "platinum"]];

/** One room; true when anything was taken. */
export function coinSweepRoom(room: Room, level: number, sweepGangHouses: boolean, coins: Currency): boolean {
  if (!sweepGangHouses && (room.template.gangHouse ?? 0) !== 0) return false;
  const floor = room.groundCurrency;
  const hid = room.hiddenCurrency;
  let changed = false;
  for (const [at, kind] of KINDS) {
    if (level < at || (floor[kind] === 0 && (hid?.[kind] ?? 0) === 0)) continue;
    coins[kind] += floor[kind] + (hid?.[kind] ?? 0);
    floor[kind] = 0;
    if (hid) hid[kind] = 0;
    changed = true;
  }
  if (level >= 6 && (floor.runic !== 0 || (hid?.runic ?? 0) !== 0)) {
    coins.runic += floor.runic;
    floor.runic = 0;
    if (hid) {
      coins.copper += hid.copper;
      hid.copper = 0; // (sic) : hidcopper, not hidrunic
    }
    changed = true;
  }
  return changed;
}

/** The sweep over every room of the world. */
export function runCoinSweep(world: WorldState, level: number, sweepGangHouses: boolean): CoinSweepTotals {
  const totals: CoinSweepTotals = { rooms: 0, coins: { copper: 0, silver: 0, gold: 0, platinum: 0, runic: 0 } };
  if (level <= 1) return totals;
  for (const room of world.allRooms()) if (coinSweepRoom(room, level, sweepGangHouses, totals.coins)) totals.rooms++;
  return totals;
}
