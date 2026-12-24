/**
 * The rooms a character has been in (SYS-platform-beta/visited-rooms-tracking, owner s471). Platform state, not game
 * content: vanilla keeps no such record and nothing in play reads it. The web client's maps use it to name only the areas a
 * player has seen (ADR-0021: restyle, never reveal), and it keeps a later fog-of-war map possible.
 *
 * One bit per room, per map: bit `r` of map `m`'s bytes is room `r`. Keyed by map and room number (not a dense index into the
 * operator's room list), so a re-extracted BYO data set keeps every saved bit on the right room.
 */

export class VisitedRooms {
  private readonly maps = new Map<number, Uint8Array>();
  /** Rooms marked since load, in order: each socket sends the tail it hasn't sent yet (`Session.syncVisited`). */
  readonly added: [number, number][] = [];
  /** Changed since the last save. */
  dirty = false;

  /** Mark a room. True when it is new to this character. */
  mark(map: number, room: number): boolean {
    if (!Number.isInteger(map) || !Number.isInteger(room) || map < 0 || room < 0) return false;
    let bits = this.maps.get(map);
    const byte = room >> 3;
    if (!bits || byte >= bits.length) {
      const grown = new Uint8Array(Math.max(byte + 1, bits ? bits.length * 2 : 64));
      if (bits) grown.set(bits);
      bits = grown;
      this.maps.set(map, bits);
    }
    const mask = 1 << (room & 7);
    if (bits[byte] & mask) return false;
    bits[byte] |= mask;
    this.added.push([map, room]);
    this.dirty = true;
    return true;
  }

  has(map: number, room: number): boolean {
    const bits = this.maps.get(map);
    const byte = room >> 3;
    return !!bits && byte < bits.length && (bits[byte] & (1 << (room & 7))) !== 0;
  }

  /** Every room marked, as `{ map: [room, ...] }` (the privacy export's readable form). */
  rooms(): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const [map, bits] of [...this.maps].sort((a, b) => a[0] - b[0])) {
      const list: number[] = [];
      for (let i = 0; i < bits.length; i++) {
        if (!bits[i]) continue;
        for (let b = 0; b < 8; b++) if (bits[i] & (1 << b)) list.push(i * 8 + b);
      }
      if (list.length) out[String(map)] = list;
    }
    return out;
  }

  get size(): number {
    let n = 0;
    for (const bits of this.maps.values()) for (const v of bits) n += popcount(v);
    return n;
  }

  /** `{ map: base64 }`, trailing zero bytes trimmed: the saved form and the `visited` push's full form. */
  encode(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [map, bits] of [...this.maps].sort((a, b) => a[0] - b[0])) {
      let end = bits.length;
      while (end > 0 && bits[end - 1] === 0) end--;
      if (end) out[String(map)] = Buffer.from(bits.subarray(0, end)).toString("base64");
    }
    return out;
  }

  /** OR another saved form into this one (load, and the save's merge with what is on disk). Marks nothing as added. */
  merge(saved: Record<string, string>): void {
    for (const [key, b64] of Object.entries(saved)) {
      const map = Number(key);
      if (!Number.isInteger(map) || map < 0 || typeof b64 !== "string") continue;
      const src = Buffer.from(b64, "base64");
      let bits = this.maps.get(map);
      if (!bits || bits.length < src.length) {
        const grown = new Uint8Array(Math.max(src.length, bits?.length ?? 0));
        if (bits) grown.set(bits);
        bits = grown;
        this.maps.set(map, bits);
      }
      for (let i = 0; i < src.length; i++) bits[i] |= src[i];
    }
  }

  static decode(json: string | null | undefined): VisitedRooms {
    const v = new VisitedRooms();
    if (!json) return v;
    try {
      const parsed = JSON.parse(json) as unknown;
      if (parsed && typeof parsed === "object") v.merge(parsed as Record<string, string>);
    } catch {
      // A damaged value starts the set empty: the map shows less, nothing in play changes.
    }
    return v;
  }
}

function popcount(v: number): number {
  let n = 0;
  for (let x = v; x; x &= x - 1) n++;
  return n;
}
