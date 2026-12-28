/**
 * The slot ORDER of the DLL's active-monster cache (owner 2026-10-27: "copy the order only"; SYS-track/realm-monster-cache-order).
 * `get_monster_data` places a monster at slot `number mod monsbuf` (unsigned), probing up to slot `monsbuf`
 * (the cache has monsbuf + 1 slots) and taking the first FREED slot (a deleted monster's, MONFREE) met on the way before the
 * first empty one; `delete_monster` frees the slot. The walks over the cache (`find_monster_in_memory`
 * `_DISMISS_USERS_ANGELS`) then visit monsters in slot order, not in id or spawn order.
 *
 * The cache's memory limit is a host throttle (ADR-0015): every monster stays in memory here. A monster that finds no slot
 * (the DLL would evict a slot's monster to disk) goes to an overflow list walked after the slots, in arrival
 * order; eviction, the never-evict-the-last-loaded rule (`lastactmon`) and the load order after a restart are not modelled
 * (DIVERGENCE D-0xx, SYS-track/monster-cache-order).
 */
export const MONSBUF = 300; // WCCMMUD.MSG; the oracle read 20 until its farcoreleft was repaired (OR-004, 2026-10-27)

const FREED = -1;

export class MonsterCache {
  private slots: number[];
  private slotOf = new Map<number, number>();
  private overflow: number[] = [];

  /** `monsbuf`: the highest slot (the cache holds slots 0..monsbuf). The driven rigs use 300 (20 before OR-004). */
  constructor(readonly monsbuf = MONSBUF) {
    this.slots = new Array(monsbuf + 1).fill(0);
  }

  /** Place monster `id` as `get_monster_data` would load it: from `id mod monsbuf`, the first freed slot, else the first empty one. */
  load(id: number): void {
    if (this.slotOf.has(id) || this.overflow.includes(id)) return;
    let freed = -1;
    let empty = -1;
    for (let i = id % this.monsbuf; i <= this.monsbuf && empty === -1; i++) {
      if (freed === -1 && this.slots[i] === FREED) freed = i;
      if (this.slots[i] === 0) empty = i;
    }
    const slot = freed !== -1 ? freed : empty;
    if (slot === -1) {
      this.overflow.push(id);
      return;
    }
    this.place(id, slot);
  }

  /** Put monster `id` in `slot` (a driven case's seeded cache). */
  place(id: number, slot: number): void {
    this.slots[slot] = id;
    this.slotOf.set(id, slot);
  }

  /** `delete_monster`: the slot is marked freed (recycled first by the next load). */
  free(id: number): void {
    const slot = this.slotOf.get(id);
    if (slot !== undefined) {
      this.slots[slot] = FREED;
      this.slotOf.delete(id);
      return;
    }
    const i = this.overflow.indexOf(id);
    if (i >= 0) this.overflow.splice(i, 1);
  }

  slot(id: number): number | undefined {
    return this.slotOf.get(id);
  }

  /** Monster ids in walk order: slots 0..`last` (default monsbuf), then the overflow. */
  order(last = this.monsbuf): number[] {
    const ids: number[] = [];
    for (let i = 0; i <= last; i++) if (this.slots[i] > 0) ids.push(this.slots[i]);
    return ids.concat(this.overflow);
  }
}
