import { dll, dllLine, dllf } from "../originals/text.js";
import { s16 } from "../util/int16.js";
/**
 * SYS-gangs/store-and-flags — the gang record store (WCCGANGS), the gang flags and the in-memory invitation list.
 * Design: mmud/docs/systems/gangs.md §Store design (s241). Source: struct gang, GF_*
 * get_gang_data / save_gang_from_buffer, the ganginv list.
 *
 * Membership is the gang NAME on the player record (player+0x6b9, `Player.gang`, "" = none), never an id: every lookup
 * goes through the key, the name upper-cased and cut at 19 (get_gang_data), and every compare is case-blind (sameas). The
 * leader is not flagged on the player: the leader is whoever's given name sameas `GangRecord.leader`.
 *
 * Persistence: the DLL is write-behind (a mutator sets `modified`, the buffer flushes on eviction / save pass / shutdown;
 * CREATE alone inserts at once). The engine writes through on every change instead: save timing is host pacing with the
 * same end state (ADR-0015, ADR-0021). The GANGBUF cache size is the same kind of host budget: no cache.
 * Records are never deleted by a disband: only the midnight pass deletes (members == 0 or GF_DELETE)
 * so a disbanded name stays taken until then (`purgeNightly`, wired by SYS-gangs/ganghouse-cleanup).
 */

/** GF_*. */
export const GF_DISBANDED = 0x01;
export const GF_DELETE = 0x02;
export const GF_HIDDEN = 0x04;
export const GF_OVERFLOW = 0x08;

/** Player+0x7b7 gang bits: lieutenant, the offline promote / demote notices. */
export const PF_LIEUTENANT = 0x100;
export const PF_PROMOTED = 0x200;
export const PF_DEMOTED = 0x400;
/** +0x7b7 & 0x4000 PF_SOLDDEED: a deed sold or appraised at the deed shop (sell_item); BUY refuses with reason 7. */
export const PF_SOLDDEED = 0x4000;
/** +0x7b7 & 0x0800 PF_HOUSECLOSED: the nightly cleanup closed the house this character held; load_player
 *  says and clears it. SYS-gangs/ganghouse-cleanup. */
export const PF_HOUSECLOSED = 0x800;

/** GANGNAMELEN: the key and the entered name hold 19 characters plus the NUL (CREATE). */
export const GANG_NAME_LEN = 19;

/** One WCCGANGS record (253 bytes on disk; `unk_0x04C`, `modified` and the pad are not carried: nothing reads them). */
export interface GangRecord {
  /** +0x000 the name upper-cased, 19 max: btrieve key 0, unique. */
  key: string;
  /** +0x014 the name as entered (what JOIN copies to the player). */
  name: string;
  /** +0x028 gang experience (unsigned 32-bit; key 1, TOPTEN GANGS sorts by it descending). */
  exp: number;
  /** +0x02c the leader's given name. */
  leader: string;
  /** +0x04a today() at CREATE. */
  created: number;
  /** +0x04e the stored member count (a counter, not derived: it can drift, e.g. SYSOP GANGSIZE, GOD CHANGE GANG). */
  members: number;
  /** +0x050 GF_* bits. */
  flags: number;
  /** +0x055 experience past the 32-bit cap, +0x059 its wrap count. */
  overexp: number;
  overflows: number;
}

/** The key get_gang_data builds: upper-cased, cut at 19. */
export function gangKey(name: string): string {
  return name.slice(0, GANG_NAME_LEN).toUpperCase();
}

/** sameas() on two gang names: case-blind, whole string. */
export function sameGang(a: string, b: string): boolean {
  return a.toUpperCase() === b.toUpperCase();
}

/** Where the store writes through (the player DB in the server; nothing in the unit tests). */
export interface GangSink {
  saveGang(rec: GangRecord): void;
  deleteGang(key: string): void;
}

export class GangStore {
  private readonly byKey = new Map<string, GangRecord>();
  /** Each record's experience as last written: key 1's value in the file (SYS-gangs/btrieve-dup-update-order). */
  private readonly writtenExp = new Map<string, number>();
  private sink: GangSink | undefined;

  /** Boot: the saved records, then write through to `sink` from here on. */
  attach(sink: GangSink | undefined, saved: GangRecord[] = []): void {
    this.byKey.clear();
    this.writtenExp.clear();
    for (const r of saved) {
      this.byKey.set(r.key, { ...r });
      this.writtenExp.set(r.key, r.exp);
    }
    this.sink = sink;
  }

  /** get_gang_data: the record for a name in any case, or undefined. */
  get(name: string): GangRecord | undefined {
    return name === "" ? undefined : this.byKey.get(gangKey(name));
  }

  /**
   * Every record in key-1 duplicate-chain order: the order a btrieve key walk breaks a tie in (TOPTEN GANGS, SYS-topten/gangs).
   * Creation order, except that a write which changed a record's experience moved it last (`touch`; the player DB keeps the
   * same order in `gangs.exp_seq`, SYS-gangs/btrieve-dup-update-order).
   */
  inRecordOrder(): GangRecord[] {
    return [...this.byKey.values()];
  }

  /** Every record, in key order (btrieve key 0). */
  all(): GangRecord[] {
    return [...this.byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  /**
   * CREATE GANG's insert (:~5060-5080): a zeroed record, members 1, flags 0, exp 0, leader = the given name.
   * Returns undefined when the key exists; the verb's refusals run before this.
   */
  create(name: string, leader: string, today: number): GangRecord | undefined {
    const key = gangKey(name);
    if (this.byKey.has(key)) return undefined;
    const rec: GangRecord = { key, name: name.slice(0, GANG_NAME_LEN), exp: 0, leader, created: today, members: 1, flags: 0, overexp: 0, overflows: 0 };
    this.byKey.set(key, rec);
    this.writtenExp.set(key, rec.exp);
    this.sink?.saveGang(rec);
    return rec;
  }

  /** The DLL's `modified = 1`: a mutator changed `rec` in place; write it through. */
  touch(rec: GangRecord): void {
    // save_gang_from_buffer's DUPDBTV with a changed key-1 value re-inserts the record at the end of its new duplicate chain
    // (Btrieve docs; SYS-gangs/btrieve-dup-update-order). The DLL writes behind (a TOPTEN GANGS flushes every changed slot
    // first); the engine writes at once, so an experience change moves the record now (save timing, ADR-0021).
    if (this.writtenExp.get(rec.key) !== rec.exp && this.byKey.get(rec.key) === rec) {
      this.byKey.delete(rec.key);
      this.byKey.set(rec.key, rec);
      this.writtenExp.set(rec.key, rec.exp);
    }
    this.sink?.saveGang(rec);
  }

  /** Midnight pass 4 (:~6360-6385): delete every record with members == 0 or GF_DELETE. Returns the keys deleted. */
  purgeNightly(): string[] {
    const gone: string[] = [];
    for (const [key, r] of this.byKey) {
      if (r.members === 0 || r.flags & GF_DELETE) {
        this.byKey.delete(key);
        this.writtenExp.delete(key);
        this.sink?.deleteGang(key);
        gone.push(key);
      }
    }
    return gone;
  }
}

/**
 * add_experience's gang share (SYS-gangs/gang-exp-accrual): an award of more than 1 to a gang member
 * also counts for the gang, found by get_gang_data on the player's gang name (no record: nothing). The amount is the DLL's
 * signed `long`; the totals are unsigned 32-bit. While GF_OVERFLOW is clear, `overexp` and `overflows` are reset to 0 and the
 * amount goes to `exp`; when `exp` would wrap it is filled to 0xFFFFFFFF, the rest (the amount less the room that was left:
 * one more than a true 32-bit wrap) goes to `overexp`, and GF_OVERFLOW is set. While GF_OVERFLOW is set the amount goes to
 * `overexp`; when that wraps, `overexp` becomes the amount less its room and `overflows` (a 16-bit int) counts one more.
 * Only an award add_experience accepts reaches this (a refused one stops before it). Write-through (`touch`).
 */
export function accrueGangExperience(store: GangStore, gang: string, amount: number): void {
  const exp = amount | 0; // the `long exp` argument
  if (exp <= 1 || gang === "") return;
  const g = store.get(gang);
  if (!g) return;
  if (g.flags & GF_OVERFLOW) {
    const total = (g.overexp + exp) >>> 0;
    if (g.overexp > total) {
      g.overexp = (exp - ((0xffffffff - g.overexp) >>> 0)) >>> 0;
      g.overflows = s16(g.overflows + 1);
    } else {
      g.overexp = total;
    }
  } else {
    g.overexp = 0;
    g.overflows = 0;
    const total = (g.exp + exp) >>> 0;
    if (g.exp > total) {
      g.overexp = (exp - ((0xffffffff - g.exp) >>> 0)) >>> 0;
      g.exp = 0xffffffff;
      g.flags |= GF_OVERFLOW;
    } else {
      g.exp = total;
    }
  }
  store.touch(g);
}

/** A 16-bit `int` member count stepped down by one. */
const memberLess = (n: number): number => s16(n - 1);

/** The player fields remove_from_gang reads and writes. */
export interface GangMember {
  id: number;
  name: string;
  gang: string;
  gangLieutenant?: boolean;
  dirty?: boolean;
}

/**
 * remove_from_gang(unum, gangname): an ONLINE player leaves `gangname`. The player's invitations to it go
 * first, in any case. If the player is in that gang (sameas) and its record exists: the name is cleared, the lieutenant rank
 * goes, the count drops by one; if the player's given name is the leader's, GF_DISBANDED is set and every other online player
 * whose gang is sameas the record's name is stripped the same way (one member less each). Offline members keep the name until
 * load_player (`loadPlayerGang`). Returns whether the player was removed. The callers: the final death and suicide
 * (after save_permanent_info), LEAVE / UNINVITE / DISBAND (SYS-gangs/membership).
 */
export function removeFromGang(
  store: GangStore,
  invites: GangInvites,
  p: GangMember,
  gangname: string,
  online: Iterable<GangMember>,
  given: (q: GangMember) => string,
): boolean {
  invites.clear(p.id, gangname);
  if (!sameGang(p.gang, gangname)) return false;
  const g = store.get(p.gang);
  if (!g) return false;
  p.gang = "";
  p.gangLieutenant = false;
  p.dirty = true;
  g.members = memberLess(g.members);
  if (sameGang(given(p), g.leader)) {
    g.flags |= GF_DISBANDED;
    for (const q of online) {
      if (q === p || q.gang === "" || !sameGang(q.gang, g.name)) continue;
      g.members = memberLess(g.members);
      q.gang = "";
      q.gangLieutenant = false;
      q.dirty = true;
    }
  }
  store.touch(g);
  return true;
}

/**
 * delete_offline_mmud_user's gang step: a deleted character's gang (by the record's name) loses a
 * member, and GF_DISBANDED is set when the character's given name is the leader's. The character's other members are left to
 * load_player. Nothing is shown. (The DLL's `plr->gang != NULL` test is always true, so a gangless record looks up the empty
 * key: an empty cache slot or no record, harmless either way: no-finding: no record changes.)
 */
export function dropDeletedMember(store: GangStore, gang: string, given: string): void {
  const g = store.get(gang);
  if (!g) return;
  g.members = memberLess(g.members);
  if (sameGang(given, g.leader)) g.flags |= GF_DISBANDED;
  store.touch(g);
}

/** The player fields load_player's gang checks read and write. */
export interface LoadingMember {
  gang: string;
  gangLieutenant?: boolean;
  gangPromoted?: boolean;
  gangDemoted?: boolean;
}

/**
 * load_player's offline rank notices (SYS-gangs/offline-rank-notices): PF_PROMOTED sets the rank, PF_DEMOTED
 * takes it, each clearing its own bit. Returns the texts as the DLL prints them (each after ANSI_WHITE).
 */
export function loadPlayerRankNotices(p: LoadingMember): string[] {
  const out: string[] = [];
  if (p.gangPromoted) {
    p.gangLieutenant = true;
    p.gangPromoted = false;
    out.push(dll("1118:3fe"));
  }
  if (p.gangDemoted) {
    p.gangLieutenant = false;
    p.gangDemoted = false;
    out.push(dll("1118:431"));
  }
  return out;
}

/**
 * load_player's gang check (SYS-gangs/disband-lazy-cleanup): the lazy half of a disband. A member whose
 * gang record is GF_DISBANDED loses the rank and the name, the record one member (the gang-disbanded line, with the record's name); a member whose record is gone loses the name, with
 * the rank-stripped line (no line end) first when ranked, then the left-gang line (with the player's name for it). A record that is not disbanded
 * changes nothing. Returns the texts as the DLL prints them (each after ANSI_WHITE).
 */
export function loadPlayerGang(store: GangStore, p: LoadingMember): string[] {
  if (p.gang === "") return [];
  const g = store.get(p.gang);
  if (g) {
    if (!(g.flags & GF_DISBANDED)) return [];
    p.gangLieutenant = false;
    g.members = memberLess(g.members);
    store.touch(g);
    p.gang = "";
    return [dllf("1118:4c5", g.name)];
  }
  const out: string[] = [];
  if (p.gangLieutenant) {
    p.gangLieutenant = false;
    out.push(dll("1118:4ea"));
  }
  out.push(dllf("1118:51e", p.gang));
  p.gang = "";
  return out;
}

/**
 * The invitation list: one global singly linked list of {channel, gang}, memory only
 * lost on restart. The engine keys the channel as the session's player id. Quirks kept: the duplicate check looks at the
 * TAIL only (the newest invitation); there is no cap (MAXINVWALK 1000 is a walk guard on a list that cannot grow past the
 * online players' invitations in practice: no-finding: host safety bound, ADR-0015).
 */
export interface GangInvite {
  player: number;
  gang: string;
}

export class GangInvites {
  private list: GangInvite[] = [];

  /** invite_to_gang's list step: false on a duplicate of the tail; the gang-exists check is the caller's. */
  add(player: number, gang: string): boolean {
    const tail = this.list[this.list.length - 1];
    if (tail && tail.player === player && sameGang(tail.gang, gang)) return false;
    this.list.push({ player, gang: gang.slice(0, GANG_NAME_LEN) }); // strncpy 19 into the zeroed node
    return true;
  }

  /** join_gang's search: is there an invitation of `player` to `gang`? */
  has(player: number, gang: string): boolean {
    return this.list.some((i) => i.player === player && sameGang(i.gang, gang));
  }

  /** clear_gang_invitations: `gang` undefined clears all of the player's (quit, user leaves, JOIN), else that gang's. */
  clear(player: number, gang?: string): void {
    this.list = this.list.filter((i) => i.player !== player || (gang !== undefined && !sameGang(i.gang, gang)));
  }

  /** For the tests and the admin view. */
  entries(): readonly GangInvite[] {
    return this.list;
  }

  /** Tests only: replace the list (a driven case's hand-built list may hold neighbours `add` would refuse). */
  load(entries: GangInvite[]): void {
    this.list = entries.map((e) => ({ ...e }));
  }
}

/** What join_gang printed: the joiner's own line, and the line tell_gang sends the gang (the new member included). */
export interface JoinResult {
  joined: boolean;
  /** The joiner's line (CLRLINE + light blue when joined; plain otherwise). */
  self: string;
  /** The joined-your-gang line (with the given name) to every online member (tell_gang: SYS-gangs/broadgang-chat-lists owns the delivery). */
  gangLine?: string;
}

/**
 * join_gang(unum, gangname) (SYS-gangs/invitation-list): no record -> and nothing
 * changes (the invitations stay). Otherwise the first invitation of this player to `gangname` (sameas against the stored 19
 * characters) makes the player a member: one member more, the player's gang = the RECORD's name (overwriting any gang: the
 * caller refuses a member first), then to the gang. Without one
 * . Either way every invitation of the player is cleared. Driven: gang-invitations.json.
 */
export function joinGang(store: GangStore, invites: GangInvites, p: GangMember, given: string, gangname: string): JoinResult {
  const g = store.get(gangname);
  if (!g) return { joined: false, self: dllLine("11d8:3f") };
  let res: JoinResult;
  if (invites.has(p.id, gangname)) {
    g.members = s16(g.members + 1);
    store.touch(g);
    p.gang = g.name;
    res = { joined: true, self: dllLine("11d8:83", g.name), gangLine: dllLine("11d8:a1", given) };
  } else {
    res = { joined: false, self: dllLine("11d8:bc") };
  }
  p.dirty = true; // save_player
  invites.clear(p.id);
  return res;
}
