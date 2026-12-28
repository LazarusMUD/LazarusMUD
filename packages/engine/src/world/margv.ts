/**
 * The host's module-global input buffer and word table: `INPUT` (0xFF bytes), `INPLEN` and `MARGV` (128 far pointers), shared by
 * every channel. Modelled at byte level, because the DLL reads them past their contents:
 * - A typed line (MBBSEmu `ProcessChannelInput`, Majorbbs.cs:384): INPUT zeroed, the line copied in, INPLEN = its length,
 *   `parsin()`.
 * - `parsin()` (Majorbbs.cs:4342): the line up to its NUL is split on spaces in place and `margv[0..MARGC-1]` is set. Nothing else
 *   is written, so a slot past MARGC keeps the offset an earlier, longer line left there (any user's line) and reads whatever
 *   INPUT now holds at that offset. A slot no line has set is a NULL far pointer.
 * - `rstrin()` (Majorbbs.cs:3777): every NUL below INPLEN becomes a space again.
 * - A queued line's replay (`_EXECUTE_PENDING_COMMAND`): `STRCPY(INPUT, line)` and `PARSIN`. INPUT is not
 *   zeroed and INPLEN is not reset, so the next `RSTRIN` turns the copied line's NUL into a space and the bytes the last typed
 *   line left behind it join the line.
 * One departure (BF-008, mmud/docs/vanilla-bug-fixes.md): a replay joins leftover bytes only when the last typed line was the
 * same user's and not a password. Otherwise INPUT is zeroed first, so no one says another user's line (a telepath, a password)
 * aloud. The slot OFFSETS still cross users, as in vanilla: they carry word positions, not text.
 * A second (BF-021): a replay's INPLEN covers at least the replayed line, so a shorter line typed behind a queued chat never
 * cuts it (vanilla cut it at the first space past the short line's length; live s646). The raise is for that replay only: the next
 * one starts again from the last TYPED line's length, so it never joins the tail of a longer queued line (live s893,
 * engine-rig/scenarios/queued-line-tail.json).
 * INPUT holds UTF-16 code units, not bytes masked to 8 bits, so a typed U+011B can never become ESC.
 * Its size is the host's line cap (LINE_MAX + its NUL, commands/chatLimit.ts), not vanilla's 0xFF: a line the server accepts is
 * never cut here (SYS-platform-beta/engine-input-line-260, ADR-0021 host limit). Every line of 254 or fewer behaves as in vanilla.
 * Live 2026-10-22 (session 55, fixtures/session55/margv-live.json, SYS-quests/give-stale-margv): GIVE reads its "to" word and its
 * target past MARGC through stale slots, from any user's earlier line; a queued `say hello` replayed as "say hello  cccc dddd
 * eeee ffff" behind a longer typed line; a queued `give jug of cider` took "to hbardtmp" from the next typed line's leftovers.
 */
import { LINE_MAX } from "../commands/chatLimit.js";

/** INPUT's size: the longest accepted line and its NUL. */
const INPUT_UNITS = LINE_MAX + 1;

export class MargvTable {
  private readonly input = new Uint16Array(INPUT_UNITS + 1);
  private inplen = 0;
  /** INPLEN as the last typed line left it: vanilla's value, which no replay moves (execute_pending_command). */
  private typedLen = 0;
  /** Who typed the line INPUT holds, and whether it was a password (BF-008). */
  private lastOwner: number | undefined;
  private lastSecret = false;
  /** `margv[i]` as an offset into INPUT; `undefined` = never set (NULL). */
  private readonly offsets: (number | undefined)[] = [];
  /** `MARGC` after the last `parsin()`. */
  private margc = 0;

  /** The host's `ProcessChannelInput` for a typed line (CR stripped, nothing trimmed); `owner` = the typing player. */
  typed(line: string, owner?: number, secret = false): void {
    this.lastOwner = owner;
    this.lastSecret = secret;
    this.input.fill(0);
    this.write(line);
    this.typedLen = this.cString(0).length;
    this.inplen = this.typedLen;
    this.parsin();
  }

  /** `_EXECUTE_PENDING_COMMAND`'s `STRCPY(INPUT, line)` + `PARSIN`: INPLEN keeps the last typed line's length. */
  replay(line: string, owner?: number): void {
    const own = !this.lastSecret && owner === this.lastOwner;
    if (!own) {
      this.input.fill(0); // BF-008: no other user's (or password) bytes, and no padding from its length
      this.typedLen = 0;
    }
    this.write(line);
    // BF-021: INPLEN covers at least the replayed line, so RSTRIN restores all of it. Vanilla kept the last typed line's
    // INPLEN, and a shorter line typed behind a queued chat cut it at the first space past that length (live s646,
    // harness/fixtures/queued-chat-tail-s646.json: `gossip two alpha;beta ...` then `x` gossiped "two"). A longer last
    // line still runs on into its leftovers (F-231 kept).
    this.inplen = Math.max(this.typedLen, this.cString(0).length);
    this.lastOwner = owner; // INPUT now holds this player's bytes (any of an earlier owner's were zeroed above)
    this.lastSecret = false;
    this.parsin();
  }

  /** `PARSIN`: the line up to its NUL, split on spaces in place; `margv[0..MARGC-1]` set. */
  parsin(): void {
    if (this.input[0] === 0) {
      this.inplen = 0;
      this.typedLen = 0;
      this.margc = 0;
      return;
    }
    const len = this.cString(0).length;
    for (let i = 0; i < len; i++) if (this.input[i] === 0x20) this.input[i] = 0;
    this.offsets[0] = 0;
    let n = 1;
    for (let i = 0; i < len; i++) {
      if (this.input[i] !== 0) continue;
      i++;
      while (i < len && this.input[i] === 0) i++;
      if (i === len) break;
      this.offsets[n++] = i;
    }
    this.margc = n;
  }

  /**
   * `cmd_global`'s rewrite: with MARGC >= 2, `RSTRIN`, `strcpy(margv[0], margv[1])` (the rest of the line
   * from word 2, NUL included, copied forward over word 1 in place) and `PARSIN`. INPLEN is untouched, so the next `RSTRIN` joins
   * what the copy left behind its NUL (`global hi` → INPUT "hi\0bal hi"). False (nothing written) when MARGC < 2.
   */
  global(): boolean {
    if (this.margc < 2) return false;
    this.rstrin();
    const to = this.offsets[0] ?? 0;
    const from = this.offsets[1]!;
    let i = 0;
    for (; this.input[from + i] !== 0 && from + i < this.input.length; i++) this.input[to + i] = this.input[from + i];
    this.input[to + i] = 0;
    this.parsin();
    return true;
  }

  /** `margv[0..MARGC-1]` joined by single spaces: the words the later readers of a rewritten line parse. */
  words(): string {
    const out: string[] = [];
    for (let k = 0; k < this.margc; k++) out.push(this.arg(k) ?? "");
    return out.join(" ");
  }

  /** `RSTRIN`: every NUL below INPLEN back to a space. */
  rstrin(): void {
    for (let i = 0; i < this.inplen; i++) if (this.input[i] === 0) this.input[i] = 0x20;
  }

  /** INPUT read as a C string from offset 0. */
  line(): string {
    return this.cString(0);
  }

  /** `margv[k]` read as a C string (a word after `PARSIN`, the rest of the line after `RSTRIN`); null for a never-set slot. */
  arg(k: number): string | null {
    const at = this.offsets[k];
    return at === undefined ? null : this.cString(at);
  }

  private write(line: string): void {
    const n = Math.min(line.length, INPUT_UNITS - 1);
    for (let i = 0; i < n; i++) this.input[i] = line.charCodeAt(i);
    this.input[n] = 0;
  }

  private cString(at: number): string {
    let s = "";
    for (let i = at; i < this.input.length && this.input[i] !== 0; i++) s += String.fromCharCode(this.input[i]);
    return s;
  }
}
