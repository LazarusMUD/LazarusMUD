/**
 * GANG HOUSES AT THE NIGHTLY CLEANUP — passes 1a and 1b of `ljngame_mcurou` (recovered source
 * desk decode mmud/docs/systems/nightly-cleanup.md M1-M2), SYS-gangs/ganghouse-cleanup. Driven 11 cases on the DLL
 * (`configs/ganghouse_cleanup.json`, gen-ganghouse-cleanup.py; ganghouseCleanup.drivenTrace.test.ts).
 *
 * The table `gh[1..10]` says, for the rest of the cleanup, whether each house is OPEN or CLOSED:
 *  1a. Every saved character IN A GANG is read in user-id order; each carry slot holding a deed (ability 181) registers
 *      the house numbered by the deed's 181 value (<= 10): holder, the holder's gang, tax = the deed's 182 value x 100
 *      copper, flags 0, occupied. The last holder in the walk wins. The key ring and gangless holders are not read.
 *  1b. A registered house's tax is taken from the holder's bankbook: the FIRST book at or after (user id, bank 8) in
 *      WCCBANKS key order, i.e. the holder's lowest-numbered book from bank 8 up (a bank-9 book pays when there is no
 *      bank-8 one; a bank-7 book never does). `tax > balance` (unsigned) or no such book: the house is evicted (flags 1,
 *      not occupied). Otherwise the balance goes down by the tax (flags 2, occupied).
 *  CLOSED = flags & 1 or not occupied (`HOUSE_CLOSED`, its middle test `!flags&2` is never true).
 *  An unregistered house is closed. `gh[0]` is never set by the DLL (stack, uninitialized); the engine reads it as closed,
 *  which only touches a gang-house-flagged room with house number 0, and those rooms do nothing either way: no-finding:
 *  the open branch only empties items whose own 183 house is closed, every shipped 183 item has a house 1-10, and the
 *  ordinary sweep that follows runs on those rooms whatever gh[0] holds (driven: room 1/133 identical in all 11 cases).
 *
 * The walk order (WCCUSERS key 0, the BBS user id, binary) is the engine's account name, then slot, order (`loadAllRowsByUserId`).
 * The log lines (`mmlog`, WCCMMUD.LOG) are the sysop's: the engine keeps them as text for the console.
 */
import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { dllInventorySlots } from "../commands/items.js";
import { ABL_GANGDEED, ABL_GANGITEM, ABL_GANGTAX } from "@lazarus/game-model";

export const GH_WHITE = 10;
/** The bank number pass 1b keys the tax search on (`bkey.bank = 8L`). */
export const GANG_TAX_BANK = 8;

export interface GangHouse {
  /** bit 0 evicted (tax not paid / deed restocked), bit 1 tax paid. */
  flags: number;
  /** The holder's player id (the DLL's user id), null = no holder. */
  leader: number | null;
  gang: string;
  /** Copper. */
  tax: number;
  occupied: boolean;
}

export type GangHouseTable = GangHouse[];

export const emptyHouseTable = (): GangHouseTable =>
  Array.from({ length: GH_WHITE + 1 }, () => ({ flags: 0, leader: null, gang: "", tax: 0, occupied: false }));

/** `HOUSE_CLOSED(gh[g])`. */
export function houseClosed(table: GangHouseTable, g: number): boolean {
  const h = table[g];
  return !h || (h.flags & 1) !== 0 || !h.occupied;
}

/** The holder's bankbooks the tax pass can reach: the first at or after bank 8, and the debit. */
export interface GangTaxBank {
  firstBookFrom(playerId: number, bank: number): { bank: number; balance: number } | undefined;
  setBalance(playerId: number, bank: number, balance: number): void;
}

/**
 * One gang-house note from the nightly cleanup. Vanilla writes these to WCCMMUD.LOG (sysop-only), so the text is ours
 * (dll-originals.md §B, ADR-0021, `gangHouseNoteText`); each kind names the DLL line it stands in for, and the driven test
 * compares the notes' fields with that line's.
 */
export type GangHouseNote =
  | { note: "house assigned"; house: number; leader: string; gang: string; tax: number }
  | { note: "tax unpaid"; leader: string; balance: number }
  | { note: "tax paid"; leader: string; before: number; after: number }
  | { note: "deed back in shop"; house: number }
  | { note: "eviction set"; house: number }
  | { note: "not occupied"; house: number };

/** A note as the server log line shows it. */
export function gangHouseNoteText(n: GangHouseNote): string {
  switch (n.note) {
    case "house assigned": return `Gang house ${n.house} goes to gang ${n.gang} (leader ${n.leader}), tax ${n.tax}`;
    case "tax unpaid": return `Gang house tax not paid by ${n.leader}: balance ${n.balance}`;
    case "tax paid": return `Gang house tax paid by ${n.leader}: balance ${n.before} to ${n.after}`;
    case "deed back in shop": return `Gang house ${n.house} deed put back in the deed shop`;
    case "eviction set": return `Gang house ${n.house} marked for eviction`;
    case "not occupied": return `Gang house ${n.house} is empty`;
  }
}

export interface HouseHolder {
  player: Player;
  /** For the log note only. */
  userId?: string;
}

function abilityValue(gd: GameData, id: number, ability: number): number | undefined {
  return gd.items.get(id)?.abilities.find((a) => a.id === ability)?.value;
}

/** Passes 1a + 1b. `holders` in user-id order. Mutates bankbooks through `bank`. Returns the table and the log notes. */
export function buildGangHouseTable(holders: Iterable<HouseHolder>, gd: GameData, bank: GangTaxBank | null): { table: GangHouseTable; log: GangHouseNote[] } {
  const table = emptyHouseTable();
  const log: GangHouseNote[] = [];
  const names = new Map<number, string>();
  for (const { player, userId } of holders) {
    if (!player.gang) continue;
    for (const s of dllInventorySlots(player)) {
      if (!s) continue;
      const idx = abilityValue(gd, s.templateId, ABL_GANGDEED);
      if (idx === undefined || idx > GH_WHITE) continue;
      const h = table[idx];
      if (!h) continue; // a negative house number: the DLL writes below the table (no shipped deed has one)
      h.leader = player.id;
      h.gang = player.gang;
      h.tax = ((abilityValue(gd, s.templateId, ABL_GANGTAX) ?? 0) * 100) >>> 0;
      h.flags = 0;
      h.occupied = true;
      names.set(player.id, userId ?? String(player.id));
      log.push({ note: "house assigned", house: idx, leader: names.get(player.id)!, gang: h.gang, tax: h.tax });
    }
  }
  for (let i = 1; i <= GH_WHITE; i++) {
    const h = table[i]!;
    if (h.tax === 0 || h.leader === null) continue;
    const book = bank?.firstBookFrom(h.leader, GANG_TAX_BANK);
    let paid = false;
    if (book) {
      const who = String(names.get(h.leader));
      if (h.tax > book.balance >>> 0) {
        log.push({ note: "tax unpaid", leader: who, balance: book.balance >>> 0 });
      } else {
        paid = true;
        const after = (book.balance >>> 0) - h.tax;
        log.push({ note: "tax paid", leader: who, before: book.balance >>> 0, after });
        bank!.setBalance(h.leader, book.bank, after);
      }
    }
    if (!paid) {
      h.flags = (h.flags | 1) & ~2;
      h.occupied = false;
    } else {
      h.flags = (h.flags & ~1) | 2;
      h.occupied = true;
    }
  }
  return { table, log };
}

/** The per-house notes after the room pass. */
export function houseOutcomeLog(table: GangHouseTable): GangHouseNote[] {
  const out: GangHouseNote[] = [];
  for (let i = 1; i <= GH_WHITE; i++) {
    if (table[i]!.flags & 1) out.push({ note: "eviction set", house: i });
    if (!table[i]!.occupied) out.push({ note: "not occupied", house: i });
  }
  return out;
}
