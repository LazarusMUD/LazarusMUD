import type { CommandHandler, CommandContext } from "./dispatch.js";
import type { Player } from "../types/player.js";
import { C } from "./colors.js";
import { paletteColour, hpColour, Slot } from "../player/palette.js";
import { calcExpNeededOld } from "../player/leveling.js";
import { convertCurrency } from "./currency.js";
import { dll, dllf, dllLine } from "../originals/text.js";
import { s16 } from "../util/int16.js";
import { givenName } from "../player/names.js";

export const STATLINE_OFF = 0;
export const STATLINE_STANDARD = 1;
export const STATLINE_FULL = 2;
export const STATLINE_CUSTOM = 3;
/** `SET STATLINE line ` (SL_FULLCUSTOM): prints like the custom line; a FULL-style empty line redraws the room (net/server.ts). */
export const STATLINE_FULL_CUSTOM = 4;

export const statlineCommand: CommandHandler = {
  name: "statline",
  priority: 10,
  execute(ctx: CommandContext) {
    // DLL dispatcher case 0x4a: `_MARGC == 2` and the arg SAMEAS "on"/"off"/"full"
    // (mode); anything else (no arg, unknown arg, extra words) → the bright-red
    // prompt. (`statline custom...` is NOT a DLL spelling here — customising is `set statline`.)
    const lower = ctx.args.trim().toLowerCase();

    if (lower === "on") {
      ctx.player.statlineMode = STATLINE_STANDARD;
    } else if (lower === "off") {
      ctx.player.statlineMode = STATLINE_OFF;
    } else if (lower === "full") {
      ctx.player.statlineMode = STATLINE_FULL;
    } else {
      ctx.send(`${C.bRed}${dllLine("1128:24e")}`);
    }
  },
};

/** What the expansion reads besides the player: `%X` needs the race and class experience modifiers (undefined = the record is missing). */
export interface SubstituteContext {
  /** race exp modifier + class exp modifier (`rac->exp + cls->exp`, substitute_string). */
  expSum?: number;
  /** `%t`: the caller's title text (an action passes its target's name, handle_ljn_actions); undefined = NULL = "nothing". */
  title?: string;
}

const SUBSTMAX = 196;
/** Every character the switch of `_SUBSTITUTE_STRING` has a case for (digits, `%`, the code letters). */
const CODE_LETTERS = "01234567%hBNULHfbrmMcpPitdwnxX";

/**
 * `_SUBSTITUTE_STRING` (substitute_string): a small state machine over the template. State 0 is plain text, 1 follows a `%`
 * 2 follows `%f`, 3 follows `%b`. A code that applies appends its piece; a character that is not part of a code is copied (with the part of a
 * code read before it only when it is no code letter at all: `%z` stays `%z`; a digit after a plain `%` or a letter after `%f` is copied alone:
 * `%5` gives `5`, `%fh` gives `h`). Expansion stops once 196 characters were counted, the code in progress still finishing; the pending
 * `%` / `%f` / `%b` prefix a non-code character gives back is not counted. `%d` switches the prompt colour on and colours later `%h`; any colour
 * code switches that off again. Driven: SYS-statline/token-table (statline-prompt.json).
 */
export function substituteStatline(format: string, p: Player, ctx: SubstituteContext = {}): string {
  const PROMPT = paletteColour(p, Slot.Prompt);
  let out = "";
  let len = 0;
  let state = 0;
  let hpcol = false;
  // The expansion counts the characters the DLL wrote: its colour strings are the 20-byte Worldgroup forms (`ESC[[` + the SGR + `|` + four
  // space-backspace pairs + `]`), so a palette colour costs 13 more than its SGR here (an empty cell costs nothing).
  const wire = (colour: string): number => (colour === "" ? 0 : colour.length + 13);
  const copy = (piece: string, cost: number = piece.length): void => {
    out += piece;
    len += cost;
    state = 0;
  };
  for (let i = 0; i < format.length && len < SUBSTMAX; i++) {
    const ch = format[i]!;
    if (ch >= "0" && ch <= "7" && (state === 2 || state === 3)) {
      hpcol = false;
      // (sic) `%b1` is green (42), as `%b2`: the original's red background is 41
      copy(state === 2 ? `\x1b[3${ch}m` : `\x1b[4${ch === "1" ? "2" : ch}m`);
      continue;
    }
    if (ch === "%") {
      if (state === 0) {
        state = 1;
        continue;
      }
      copy("%%");
      continue;
    }
    if (state === 1) {
      let piece: string | undefined;
      switch (ch) {
        case "h":
          if (hpcol) {
            const hc = hpColour(p, p.hp, p.maxHp);
            copy(`${hc}${s16(p.hp)}${PROMPT}`, wire(hc) + String(s16(p.hp)).length + wire(PROMPT));
            continue;
          }
          piece = String(s16(p.hp));
          break;
        case "B": piece = "\x1b[1m"; break;
        case "N": piece = "\x1b[0m"; break;
        case "U": piece = "\x1b[4m"; break;
        case "L": piece = "\x1b[5m"; break;
        case "R": piece = "\x1b[7m"; break;
        case "H": piece = String(s16(p.maxHp)); break;
        case "f": state = 2; continue;
        case "b": state = 3; continue;
        case "r":
          if (p.resting) piece = dll("1238:2f6");
          else if (p.meditating) piece = dll("1238:302");
          else {
            state = 0; // neither: the code shows nothing
            continue;
          }
          break;
        case "m": piece = String(s16(p.sp)); break;
        case "M": piece = String(s16(p.maxSp)); break; // (%d of an unsigned field: 65535 prints -1)
        case "c": piece = String(convertCurrency(p.runic, p.platinum, p.gold, p.silver, p.copper) >>> 0); break;
        case "p": piece = p.gender === 1 ? "her" : "his"; break;
        case "P": piece = p.gender === 1 ? "her" : "him"; break;
        case "i": piece = givenName(p); break; // plr->firstname: the given name only
        case "t": piece = ctx.title ?? "nothing"; break; // prf_custom_statline passes no title; an action its target's name
        case "d":
          hpcol = true;
          copy(PROMPT, wire(PROMPT));
          continue;
        case "w": piece = p.evilWarnings ? "On" : "Off"; break;
        case "n": piece = "\r"; break;
        case "x": piece = String(p.xp >>> 0); break;
        case "X":
          if (ctx.expSum !== undefined) {
            // `left = needed - exp` is a C long (the subtraction wraps in 32 bits); below zero shows 0
            const left = (calcExpNeededOld(p.level, ctx.expSum) - p.xp) | 0;
            piece = String(left < 0 ? 0 : left);
          }
          break; // (no race or class record: the X falls out as plain text)
      }
      if (piece !== undefined) {
        copy(piece);
        continue;
      }
    }
    // Not a code that applies. The part of a code read so far is given back only for a character that is no code letter at all.
    if (!CODE_LETTERS.includes(ch)) out += state === 1 ? "%" : state === 2 ? "%f" : state === 3 ? "%b" : "";
    state = 0;
    len++;
    out += ch;
  }
  return out;
}

// `_PRF_PROMPT`: every colour is the VIEWER's palette (player/palette.ts). The labels are
// slot 2 (`ESC[0;37m` under palette 0), the HP number `_GET_HP_COLOUR` (slot 3 above half the maximum, slot 4 above a
// quarter, else 5; empty under palettes 0 and 1 for slot 3), a caster's MA number the fixed slot 3.

export function formatPrompt(hp: number, maxHp: number, sp: number, maxSp: number, mode: number, player?: Player, spLabel: string = "MA", sub: SubstituteContext = {}): string {
  const RST = paletteColour(player, Slot.Prompt);
  // A byte above FULL (3 custom, 4 full custom, anything else) is the player's own line, even an empty one (`prf_prompt`)
  // the prompt colour and the expansion, nothing else (no rest tag: `%r` is the only way to show it). F-043: no colon is appended.
  if (mode > STATLINE_FULL && player) return `${RST}${substituteStatline(player.customStatline, player, sub)}`;
  {
    switch (mode) {
      // Oracle (2026-06-13): the default/ON statline shows the spell pool iff the
      // character HAS one (maxSp > 0). A fresh Mage shows "[HP=26/MA=12]"; a
      // warrior and an L1 Mystic (both maxSp=0) show "[HP=28]". `set statline on`
      // and `set statline full` rendered the same HP/pool prompt for a caster, so
      // STANDARD and FULL share this logic. (F-008)
      case STATLINE_STANDARD:
      case STATLINE_FULL: {
        const hpCol = hpColour(player, hp, maxHp);
        const flag = restingFlag(player);
        // Driven (statline-prompt.json R-*): a character WITHOUT a spell pool has the rest / meditate tag inside the bracket ("[HP=30 (Resting) ]:",
        // oracle rest-toggle); one WITH a pool has it after the colon ("[HP=30/MA=7]: (Resting) "; prf_prompt's two format strings).
        // "[HP=%s%d%s/%s=%s%d%s]:%s" (with a pool) / "[HP=%s%d%s%s]:" (without).
        if (maxSp > 0) return `${RST}${dllf("1238:33a", hpCol, hp, RST, spLabel, paletteColour(player, Slot.HpHigh), sp, RST, flag)}`;
        return `${RST}${dllf("1238:35a", hpCol, hp, RST, flag)}`;
      }
      case STATLINE_OFF:
        // A bare white ">" with no rest/meditate tag (oracle n4c-statline-off).
        return `${RST}>`;
      default:
        return ">"; // a custom mode asked without a player to read (not reachable from a session)
    }
  }
}

/** The bracketed rest/meditate indicator (with its surrounding spaces), or "". */
function restingFlag(player?: Player): string {
  if (player?.resting) return dll("1238:2f6");
  if (player?.meditating) return dll("1238:302");
  return "";
}
