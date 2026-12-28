/**
 * The autocombat ring queue (: `acqueue[ACQSIZE]` at DS, `acqhead` 0008, `acqtail` 000a). One global ring for the
 * whole game, as in the DLL:
 *
 * - `engage_autocombat` appends the channel at the tail, with NO check that it is already queued: every in-round
 *   engage (a melee round's closing re-queue, the full-energy wait, a confusion, and each Auto Use cast's own spell engage) adds a slot.
 *   One round can therefore leave a player several slots (SYS-melee-combat/autouse-ring-duplicates).
 * - `kill_autocombat` frees every slot the channel holds.
 * - `do_autocombat` appends the end-of-round marker, then takes slots from the head until it meets the marker, at most
 *   MAXROUNDRUN of them; each live slot runs `do_autocombat_for_user` (which re-queues by engaging again).
 * - There is no full check: past 550 slots the tail overwrites unread ones, as the DLL's does.
 *
 * A duplicate slot of a melee record runs the whole round again: it strikes only when the player still holds a full round of energy
 * (the carried-over pool), else it waits and re-queues (PvP, 2379 PvE). Driven
 * fixtures/driven/autocombat-ring/ring.json (scripts/dll-driver/gen-autocombat-ring-cases.py), combat/autocombatRing.drivenTrace.test.ts.
 */
export const ACQSIZE = 550;
export const ACQ_EMPTY = -1;
export const ACQ_ROUNDEND = -2;
export const MAXROUNDRUN = 1000;

export class AutocombatRing {
  readonly slots: number[] = new Array<number>(ACQSIZE).fill(ACQ_EMPTY);
  head = 0;
  tail = 0;
  /** The engage sequence (`Player.engageSeq`) a player's slots were queued under: a typed engage since is a kill + a fresh slot. */
  readonly seq = new Map<number, number | undefined>();

  /** `enqueue_autocombat_user`. */
  enqueue(id: number): void {
    this.slots[this.tail] = id;
    this.tail = (this.tail + 1) % ACQSIZE;
  }

  /** `dequeue_autocombat_user`. */
  dequeue(): number {
    const id = this.slots[this.head];
    this.slots[this.head] = ACQ_EMPTY;
    this.head = (this.head + 1) % ACQSIZE;
    return id;
  }

  /** `kill_autocombat`'s slot loop: every slot the player holds is freed in place. */
  kill(id: number): void {
    for (let i = 0; i < ACQSIZE; i++) if (this.slots[i] === id) this.slots[i] = ACQ_EMPTY;
    this.seq.delete(id);
  }

  /** `is_inside_autocombat`: the player holds a slot. */
  has(id: number): boolean {
    return this.slots.includes(id);
  }

  /** The slots from the head to the tail (EMPTY included), read order. */
  entries(): number[] {
    const out: number[] = [];
    for (let i = this.head; i !== this.tail; i = (i + 1) % ACQSIZE) out.push(this.slots[i]);
    return out;
  }

  /**
   * `do_backstab_autocombat`, before the order coin: once through the ring to a marker. `entry` runs a backstab slot and
   * returns true; every other live slot, and a backstab that could not run, goes back in behind the marker for `do_autocombat`.
   */
  runBackstabs(entry: (id: number) => boolean): void {
    this.run((id) => {
      if (!entry(id)) this.enqueue(id);
    });
  }

  /** `do_autocombat`: the marker, then each slot up to it (an empty slot does nothing). */
  run(entry: (id: number) => void): void {
    this.enqueue(ACQ_ROUNDEND);
    let cnt = 0;
    let id = this.dequeue();
    while (id !== ACQ_ROUNDEND && cnt < MAXROUNDRUN) {
      cnt++;
      if (id !== ACQ_EMPTY) entry(id);
      id = this.dequeue();
    }
  }
}
