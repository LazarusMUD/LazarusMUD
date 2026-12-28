/**
 * Canonical gameplay SGR codes (oracle-verified). The vanilla game renders
 * gameplay content as white-on-BLACK and switches the foreground for labels and
 * values — crucially, every gameplay color carries an explicit `;40` black
 * background (the engine historically omitted it, which the color channel of the
 * oracle harness now catches; see project_color_diffing / harness/color.ts).
 *
 * Source: live captures of `inventory`/`wealth`/`health` on a base human warrior
 * (fixtures newhaven-entrance-{inventory,wealth,health}) — oracle emits `37;40`
 * for plain content, `32;40` for labels ("Wealth:", "Encumbrance:"), `36;40` for
 * values. The statline prompt is the one exception: it is `37` with NO background.
 *
 * These are absolute (foreground + black background), so emitting one switches
 * the foreground while keeping the black background — matching how vanilla codes
 * each segment. Use these instead of bare `\x1b[3Nm` for any gameplay output.
 */
export const C = {
  /** White on black — the base color for ordinary gameplay text. */
  white: "\x1b[37;40m",
  /** Green on black — field labels (e.g. "Wealth:", "Encumbrance:"). */
  green: "\x1b[32;40m",
  /** Cyan on black — field values (amounts, weights). */
  cyan: "\x1b[36;40m",
  /** Yellow on black. */
  yellow: "\x1b[33;40m",
  /** Red on black. */
  red: "\x1b[31;40m",
  /** Bright white on black — room descriptions. */
  bWhite: "\x1b[1;37;40m",
  /** Bright cyan on black — room names and the room "You notice ... here." line. */
  bCyan: "\x1b[1;36;40m",
  /**
   * Bright green / bright magenta on black. No longer the exits label or the "Also here:" line: both are palette slots
   * (player/palette.ts; live `0;32` / `0;35`, the goldens' bold-and-black is the colour channel's join, preferences.md).
   */
  bGreen: "\x1b[1;32;40m",
  bMagenta: "\x1b[1;35;40m",
  /** Bright red on black — error replies (e.g.). */
  bRed: "\x1b[1;31;40m",

  // ----- No-background variants -----------------------------------------------
  // A second family of gameplay colors that vanilla emits WITHOUT the `;40` black
  // background. These appear in `look` at a creature/item/spell and in social
  // dispatch replies ("You say ...") — oracle-verified against fixtures
  // look-at-{club,self,corwyn,self-geared}, dispatch-{entrance,guild-corwyn},
  // action-equip-verbs. (Room descriptions, by contrast, DO carry `;40` — see the
  // backgrounded set above. The set a message uses is per the DLL, not uniform.)
  /** White, no background — `look <item>` description prose (look-at-club). */
  whiteNb: "\x1b[37m",
  /** Green, no background — the `experience` / stat-screen labels (wire: `\e[32mExp:`). */
  greenNb: "\x1b[32m",
  /**
   * Palette slot 12 (green) with a reset first — the socials (`_HANDLE_LJN_ACTIONS` PRFs, and
   * `_TELL_ROOM` sends the same slot to each viewer) and the speech echo (wire: `\e[0;32mYou say "..."`). F-179.
   */
  greenReset: "\x1b[0;32m",
  /** Cyan, no background — `experience` values (Exp/Level/needed amounts). */
  cyanNb: "\x1b[36m",
  /** Yellow, no background — weapon-removal notice. */
  yellowNb: "\x1b[33m",
  /** ANSI_BROWN (`ESC[0;33m`), the attributes reset first — cmd_drop's room lines. */
  brown: "\x1b[0;33m",
  /** Bright cyan, no background — creature/player NAME header + worn-slot labels in `look`. */
  bCyanNb: "\x1b[1;36m",
  /** Bright white, no background — `look` at a creature/player DESCRIPTION prose. */
  bWhiteNb: "\x1b[1;37m",
  /** Bright yellow, no background — line in `look`. */
  bYellowNb: "\x1b[1;33m",
  /** Bright green, no background — equipped item names (and "Nothing") in `look`. */
  bGreenNb: "\x1b[1;32m",
  /** Bright red, no background — the 2-handed / off-hand equip refusals (equip-pairs-refusals). */
  bRedNb: "\x1b[1;31m",
  /** Bold, then red, as two codes: PRF (the no-smash refusal; live aplus3 step 58 `ESC[1mESC[31m`). */
  boldThenRed: "\x1b[1m\x1b[31m",

  /** SGR reset — the `\e[0m` the DLL's bankbook balance line drops before the coin name (live n4c-bank-godfrey). */
  reset: "\x1b[0m",
} as const;

/**
 * The PRF residue of a dispatched command (SYS-chat/listener-reset-prefix). `_HANDLE_COMMANDS` PRFs
 * `ESC[[ESC[0;37;40m|<pad>]` (an ANSI terminal keeps `ESC[0;37;40m`), at, the shared entry of
 * the dispatch switch: every parsed command passes it, a downed player's table commands too (they jump to 013e);
 * only the downed refusal and unparsed speech skip it. Nothing flushes it before the handler runs, so the first
 * send of the command carries it: `_TELL_USER`, `_TELL_GROUP` and `_TELL_GAME` all send the buffer from its start
 * (the last two save `_PRFPTR` and cut back to it per recipient, so every recipient gets it), and their `CLRPRF`
 * drops it for whatever follows. Live (chanbroadcast.json, palette.json raw): channel join/left/broadcast and
 * gossip/auction listeners read it before the host's line clear; a second `_TELL_GROUP` in the same command does not.
 * Sites outside SYS-chat that model it carry the literal (party rank lines, toggles); the room-listener sites are
 * SYS-host-services/prf-residue-room.
 */
export const COMMAND_RESIDUE = "\x1b[0;37;40m";

/**
 * The DLL's spinner/line-clear PRF run `ESC[[ESC[79D ESC[K|<backspaces>]`: the host sends an ANSI terminal the part before `|`
 * (live givedrag.json: `ESC[79DESC[K` ahead of the ambiguity list). The engine sends those rendered bytes, never the `ESC[[` notation.
 */
export const LINE_CLEAR = "\x1b[79D\x1b[K";

/**
 * The residue as dispatch state (SYS-host-services/prf-residue-room; census mmud/docs/systems/prf-residue-census.md).
 * The live dispatch sets `pending` per parsed command; the context's first send (typer, room or other user) carries
 * it and consumes it. A handler whose DLL path CLRPRFs before its first send (`_TERMINATE_MULTIPLE_MATCHES(1)` after
 * an item / target lookup, `_GET_USER_NUMBER` on a match) calls `dropResidue`; a group send that reaches several
 * recipients (`_TELL_GROUP` / `_TELL_GAME`) takes it once with `takeResidue` and prefixes every copy. Left pending
 * after a handler that sent nothing, it rides the prompt (`_PRF_PROMPT` + `_TELL_USER` of the leftover buffer).
 * Context builders without a dispatch (tests, recasts, a follower's context) leave `residue` unset: no residue.
 */
export interface CommandResidue { pending: boolean }

/** Consume the residue for a send the caller makes itself: the bytes to prefix, or "" when none is pending. */
export function takeResidue(ctx: { residue?: CommandResidue }): string {
  if (!ctx.residue?.pending) return "";
  ctx.residue.pending = false;
  return COMMAND_RESIDUE;
}

/**
 * The DLL's PRF buffer is one global that only `tell_user` / `clrprf` empty: text a finished cast left in it (the unflushed resist line of an
 * autocombat tick's `_CAST_NO_TARGET`, SYS-spells/resist-line-tick-leak) rides the NEXT `tell_user` / `tell_room` of ANY player. The server holds it
 * here and each session's next game text (narrative or prompt) carries it first (net/session.ts); a CLRPRF site drops it (`dropResidue`).
 */
export interface PrfCarry { text: string }

/**
 * `_TELL_ROOM` / `_TELL_GAME` / `_TELL_GROUP` / `_TELL_GANG` set `msgend=prfptr` on entry, so a carried leftover is part of the
 * message for EVERY listener, and the closing `clrprf()` drops it whether anybody heard or not (F-312 G-1). `deliver` sends one listener's copy
 * (text, then prompt); each starts with the carry restored, so the session's send prefixes it. Returns the number of listeners `counted`
 * (`_TELL_ROOM` leaves a hidden listener out of its count while still telling it, driven key tell-fanout r-hidden1).
 */
export function tellListeners<T>(
  carry: PrfCarry | undefined,
  listeners: Iterable<T>,
  deliver: (listener: T) => void,
  counted: (listener: T) => boolean = () => true,
): number {
  const lead = carry?.text ?? "";
  let n = 0;
  for (const l of listeners) {
    if (carry) carry.text = lead;
    deliver(l);
    if (counted(l)) n++;
  }
  if (carry) carry.text = "";
  return n;
}

/** A CLRPRF before the command's first send: nothing carries the residue (nor a tick cast's leftover resist line, which sits in the same buffer). */
export function dropResidue(ctx: { residue?: CommandResidue; prfCarry?: PrfCarry }): void {
  if (ctx.residue) ctx.residue.pending = false;
  if (ctx.prfCarry) ctx.prfCarry.text = "";
}
