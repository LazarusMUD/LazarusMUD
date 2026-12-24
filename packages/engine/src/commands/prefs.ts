/**
 * Preferences (SYS-preferences/toggles + /profile): SET (0x68, `_CMD_SET`)
 * bare PAGE (0x66, `_HANDLE_COMMANDS`) and PROFILE (0x4b, `_DISPLAY_PROFILE`).
 * Strings are (SET) and (PROFILE); every PRF ends in \r (one line each).
 * Oracle: multisession/aplusverbs.json (live 2026-10-13, hwarelf), diffed by harness/aplusVerbs.oracle.test.ts.
 *
 * Dispatch shape: MARGC == 1 lists the options; MARGC == 2 toggles (an unmatched keyword returns 0 -> the
 * line is spoken); MARGC == 3 is `keyword value` (an unmatched keyword returns 1 SILENTLY); MARGC >= 4 is
 * STATLINE [FULL] CUSTOM xxx. Keywords match by SAMETO (the typed word is a case-insensitive PREFIX of the
 * keyword) in the DLL's test order, so `set g` is gossip with two words and gender with three.
 */
import { sysopOptions } from "../data/sysopOptions.js";
import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import type { Player } from "../types/player.js";
import { atol } from "./get.js";
import { convertCurrency, deductCopperTaken, formatCoinsTaken, MULTIPLIERS } from "./currency.js";
import { LINE_CLEAR } from "./colors.js";
import { savePermanentInfo } from "../world/retainedExp.js";
import { STATLINE_CUSTOM, STATLINE_FULL, STATLINE_FULL_CUSTOM, STATLINE_OFF, STATLINE_STANDARD } from "./statline.js";
import { MESSAGES_HIGH, MESSAGES_LOW, MESSAGES_MEDIUM, PREF_DEFAULTS } from "../player/prefs.js";
import { dll, dllf, dllLine } from "../originals/text.js";
import { s16 } from "../util/int16.js";

/** 's colour, PROFILE's own PRF (the SET lines' leading `\x1b[0;37;40m` is the dispatch's residue, colors.ts). */
const PRF = "\x1b[0;37;40m";

/**
 * Host (MCV) options the engine reads. `keepExp` is KEEPEXP (YNOPT 0x3f, line after final
 * death?): the oracle install has it off, so `set keep` prints a second line and
 * PROFILE appends (aplusverbs.json), and the death / reroll reader (world/retainedExp.ts) is
 * dead. A sysop turns it on with `KEEPEXP=YES` in the engine config (index.ts); the beta keeps it off. The enabled regime
 * is driven: save_permanent_info.json, keepexp_suicide.json, keepexp_kill.json (SYS-preferences/keep-exp).
 */
export const hostOptions = {
  get keepExp(): boolean {
    return sysopOptions.KEEPEXP;
  },
  set keepExp(on: boolean) {
    sysopOptions.KEEPEXP = on;
  },
};

/**
 * GENDERGO option (NUMOPT 0x41, -1..32000): the gold cost of `set gender`. The shipped MCV value
 * is 0 (free; SYS-gender-change/cost owns confirming the option mapping). A negative value refuses.
 */
const genderChangeCost = (): number => sysopOptions.GENDERGO;

/** `%c` of : the say character (server.ts: `.`). */
const SAY_CHAR = ".";

/** `SAMETO(typed, keyword)`: the typed word is a case-insensitive prefix of the keyword. */
function sameto(typed: string, keyword: string): boolean {
  return typed.length > 0 && keyword.toLowerCase().startsWith(typed.toLowerCase());
}

/** One reply: the first line carries the command's PRF residue (the dispatch's, colors.ts), further PRFs on their own lines. */
function reply(ctx: CommandContext, ...lines: string[]): void {
  ctx.send(lines.join("\n"));
}

function changed(p: Player): void {
  p.dirty = true;
}

// ---- the toggle messages (state AFTER the change), shared by the MARGC==2 and MARGC==3 forms ----

const M = {
  get keepOn() { return dllLine("11b8:225a"); },
  get keepDisabled() { return dllLine("11b8:2294"); },
  get keepOff() { return dllLine("11b8:2225"); },
  get technical() { return dllLine("11b8:22ed"); }, // (the 3-arg form says "techincal", 2a0b)
  get technicalTypo() { return dllLine("11b8:2a0b"); },
  get fantasy() { return dllLine("11b8:22bf"); },
  get gossipOn() { return dllLine("11b8:2324"); },
  get gossipOff() { return dllLine("11b8:234b"); },
  get auctionOn() { return dllLine("11b8:2380"); },
  get auctionOff() { return dllLine("11b8:23a8"); },
  get talkSlow() { return dllLine("11b8:23e2"); },
  get talkFast() { return dllLine("11b8:23fd"); },
  get responsesVerbose() { return dllLine("11b8:2422"); },
  get responsesBrief() { return dllLine("11b8:244d"); },
  get interruptOff() { return dllLine("11b8:2480"); },
  get interruptOn() { return dllLine("11b8:24b2"); },
  get warnOff() { return dllLine("11b8:24f1"); },
  get warnOn() { return dllLine("11b8:252e"); },
  get telepathAllowed() { return dllLine("11b8:2579"); },
  get telepathBlocked() { return dllLine("11b8:259f"); },
  get entrancesSeen() { return dllLine("11b8:25cc"); },
  get entrancesBlocked() { return dllLine("11b8:2610"); },
  get followNormal() { return dllLine("11b8:2661"); },
  get followBlind() { return dllLine("11b8:269d"); },
  get receiveOn() { return dllLine("11b8:26e5"); },
  get receiveOff() { return dllLine("11b8:271d"); },
  get pageOk() { return dllLine("11b8:2751"); },
  get pageOff() { return dllLine("11b8:276b"); }, // (with the period; bare `page` prints it without)
  get gangAll() { return dllLine("11b8:2786"); },
  get gangOnline() { return dllLine("11b8:27aa"); },
  get maxPagesUsage() { return dllLine("11b8:27df"); },
  get msgLow() { return dllLine("11b8:2826"); },
  get msgHigh() { return dllLine("11b8:2856"); },
  get msgMedium() { return dllLine("11b8:287b"); },
  get talkFastLine() { return dllLine("11b8:2d78"); },
  get talkSlowLine() { return dllLine("11b8:2dc2", SAY_CHAR); },
} as const;

const V = {
  get interrupt() { return dllLine("11b8:2a73"); }, // (also `receive`'s invalid-value line: DLL typo)
  get gossip() { return dllLine("11b8:2a95"); },
  get auction() { return dllLine("11b8:2ab4"); },
  get keep() { return dllLine("11b8:2ad8"); },
  get responses() { return dllLine("11b8:2b03"); }, // (DLL typo: says "interrupt")
  get messages() { return dllLine("11b8:2b3c"); },
  get warning() { return dllLine("11b8:2b68"); },
  get gang() { return dllLine("11b8:2b8f"); },
  get telepath() { return dllLine("11b8:2bb0"); },
  get palette() { return dllLine("11b8:2c8b"); },
  get entrances() { return dllLine("11b8:2cab"); },
  get page() { return dllLine("11b8:2ccf"); },
  get statline() { return dllLine("11b8:2cfd"); },
  get follow() { return dllLine("11b8:2d4e"); },
  get talk() { return dllLine("11b8:2dfb"); },
  get style() { return dllLine("11b8:2a43"); },
  get gender() { return dllLine("11b8:29a3"); },
} as const;

const setOptions = (): string => dllLine("11b8:2e27");

// ---- setters (each returns the reply lines for the state it leaves) ----

const setKeep = (p: Player, on: boolean): string[] => {
  p.keepExp = on;
  return on ? [M.keepOn, ...(hostOptions.keepExp ? [] : [M.keepDisabled])] : [M.keepOff];
};
const setStyle = (p: Player, technical: boolean, typo = false): string[] => {
  p.technicalStyle = technical;
  return [technical ? (typo ? M.technicalTypo : M.technical) : M.fantasy];
};
const setGossipBlocked = (p: Player, blocked: boolean): string[] => {
  p.gossipOff = blocked;
  return [blocked ? M.gossipOff : M.gossipOn];
};
const setAuctionBlocked = (p: Player, blocked: boolean): string[] => {
  p.auctionOff = blocked;
  return [blocked ? M.auctionOff : M.auctionOn];
};
/** `talk`/`speech`: byte +0x5ea, 1 = Fast. `withLine` is the 3-arg form's explanatory line. */
const setTalk = (p: Player, fast: boolean): string[] => {
  p.talkFast = fast;
  return [fast ? M.talkFast : M.talkSlow];
};
const setBriefResponses = (p: Player, brief: boolean): string[] => {
  p.briefResponses = brief;
  return [brief ? M.responsesBrief : M.responsesVerbose];
};
const setInterrupt = (p: Player, on: boolean): string[] => {
  p.pvpInterrupt = on;
  return [on ? M.interruptOn : M.interruptOff];
};
const setWarning = (p: Player, on: boolean): string[] => {
  p.evilWarnings = on; // F-100: 6ed & 0x10, read by combat/evilPoints.ts
  return [on ? M.warnOn : M.warnOff];
};
const setTelepathBlocked = (p: Player, blocked: boolean): string[] => {
  p.telepathBlocked = blocked;
  return [blocked ? M.telepathBlocked : M.telepathAllowed];
};
const setEntrancesBlocked = (p: Player, blocked: boolean): string[] => {
  p.entrancesBlocked = blocked;
  return [blocked ? M.entrancesBlocked : M.entrancesSeen];
};
const setFollowBlind = (p: Player, blind: boolean): string[] => {
  p.followBlind = blind;
  return [blind ? M.followBlind : M.followNormal];
};
const setRefuse = (p: Player, refuse: boolean): string[] => {
  p.refuseGifts = refuse;
  return [refuse ? M.receiveOff : M.receiveOn];
};
const setPaging = (p: Player, ok: boolean): string[] => {
  p.pagingOk = ok;
  return [ok ? M.pageOk : M.pageOff];
};
const setGangOnline = (p: Player, online: boolean): string[] => {
  p.gangOnlineOnly = online;
  return [online ? M.gangOnline : M.gangAll];
};
const setMessages = (p: Player, level: number): string[] => {
  p.messageLevel = level;
  return [level === MESSAGES_LOW ? M.msgLow : level === MESSAGES_MEDIUM ? M.msgMedium : M.msgHigh];
};

/** The `on`/`off` value words: the DLL tests one before the other, which only matters for a bare `o`. */
function onOff(v: string, offFirst: boolean): boolean | null {
  const on = (): boolean | null => (sameto(v, "on") ? true : null);
  const off = (): boolean | null => (sameto(v, "off") ? false : null);
  return offFirst ? (off() ?? on()) : (on() ?? off());
}

// ---- MARGC == 2 : toggles ----

type Toggle = { key: string; run: (p: Player) => string[] };

const TOGGLES: Toggle[] = [
  { key: "keep", run: (p) => setKeep(p, !(p.keepExp ?? PREF_DEFAULTS.keepExp)) },
  { key: "style", run: (p) => setStyle(p, !(p.technicalStyle ?? false)) },
  { key: "gossip", run: (p) => setGossipBlocked(p, !p.gossipOff) },
  { key: "auction", run: (p) => setAuctionBlocked(p, !p.auctionOff) },
  { key: "speech", run: (p) => setTalk(p, !p.talkFast) },
  { key: "talk", run: (p) => setTalk(p, !p.talkFast) },
  { key: "responses", run: (p) => setBriefResponses(p, !(p.briefResponses ?? false)) },
  { key: "interrupt", run: (p) => setInterrupt(p, !(p.pvpInterrupt ?? false)) },
  { key: "warning", run: (p) => setWarning(p, !p.evilWarnings) },
  { key: "telepath", run: (p) => setTelepathBlocked(p, !(p.telepathBlocked ?? false)) },
  { key: "entrances", run: (p) => setEntrancesBlocked(p, !(p.entrancesBlocked ?? false)) },
  { key: "follow", run: (p) => setFollowBlind(p, !(p.followBlind ?? false)) },
  { key: "receive", run: (p) => setRefuse(p, !(p.refuseGifts ?? false)) },
  { key: "page", run: (p) => setPaging(p, !(p.pagingOk ?? PREF_DEFAULTS.pagingOk)) },
  { key: "gang", run: (p) => setGangOnline(p, !(p.gangOnlineOnly ?? false)) },
  { key: "maxpages", run: () => [M.maxPagesUsage] },
  {
    key: "messages",
    // +0x70b cycle: 0 -> 0x14 -> 0x0a -> 0 (any other byte reads as 0x14's successor, 0x0a).
    run: (p) => {
      const l = p.messageLevel ?? MESSAGES_HIGH;
      return setMessages(p, l === MESSAGES_HIGH ? MESSAGES_LOW : l !== MESSAGES_MEDIUM ? MESSAGES_MEDIUM : MESSAGES_HIGH);
    },
  },
];

// ---- MARGC == 3 : keyword value ----

type Keyed = { key: string; run: (p: Player, v: string) => string[] };
const bad = (text: string) => [text];

/** `maxpages`/`maxgossip`/`maxauction`: ATOL, clamped to 255 above only, stored as a byte. */
const maxSetter = (field: "maxPages" | "maxGossip" | "maxAuction", fmt: (n: number) => string) => (p: Player, v: string): string[] => {
  let n = atol(v);
  if (n > 0xff) n = 0xff;
  p[field] = n & 0xff;
  return [fmt(n & 0xff)];
};

/** The DLL's MARGC==3 SAMETO order (region). */
const VALUED: Keyed[] = [
  { key: "maxpages", run: maxSetter("maxPages", (n) => dllLine("11b8:28a6", n)) }, // 28a6
  { key: "maxgossip", run: maxSetter("maxGossip", (n) => dllLine("11b8:28c4", n)) }, // 28c4
  { key: "maxauction", run: maxSetter("maxAuction", (n) => dllLine("11b8:28e6", n)) }, // 28e6
  // gender is dispatched separately (it needs the context's gold and gender fields)
  { key: "gender", run: () => [] },
  {
    key: "style",
    run: (p, v) =>
      sameto(v, "technical") ? setStyle(p, true, true) : sameto(v, "fantasy") ? setStyle(p, false) : bad(V.style),
  },
  { key: "interrupt", run: (p, v) => { const o = onOff(v, false); return o === null ? bad(V.interrupt) : setInterrupt(p, o); } },
  { key: "gossip", run: (p, v) => { const o = onOff(v, true); return o === null ? bad(V.gossip) : setGossipBlocked(p, !o); } },
  { key: "auction", run: (p, v) => { const o = onOff(v, true); return o === null ? bad(V.auction) : setAuctionBlocked(p, !o); } },
  { key: "keep", run: (p, v) => { const o = onOff(v, true); return o === null ? bad(V.keep) : setKeep(p, o); } },
  {
    key: "responses",
    run: (p, v) =>
      sameto(v, "brief") ? setBriefResponses(p, true) : sameto(v, "verbose") ? setBriefResponses(p, false) : bad(V.responses),
  },
  {
    key: "messages",
    run: (p, v) =>
      sameto(v, "High") ? setMessages(p, MESSAGES_HIGH)
      : sameto(v, "Medium") ? setMessages(p, MESSAGES_MEDIUM)
      : sameto(v, "Low") ? setMessages(p, MESSAGES_LOW)
      : bad(V.messages),
  },
  // receive reuses the INTERRUPT invalid-value line (DLL typo).
  { key: "receive", run: (p, v) => { const o = onOff(v, false); return o === null ? bad(V.interrupt) : setRefuse(p, !o); } },
  { key: "warning", run: (p, v) => { const o = onOff(v, false); return o === null ? bad(V.warning) : setWarning(p, o); } },
  {
    key: "gang",
    run: (p, v) => (sameto(v, "online") ? setGangOnline(p, true) : sameto(v, "all") ? setGangOnline(p, false) : bad(V.gang)),
  },
  { key: "telepath", run: (p, v) => { const o = onOff(v, false); return o === null ? bad(V.telepath) : setTelepathBlocked(p, !o); } },
  {
    key: "palette",
    run: (p, v) => {
      const n = ["0", "1", "2", "3"].findIndex((d) => sameto(v, d));
      if (n < 0) return bad(V.palette);
      p.palette = n;
      return [dllLine((["11b8:2bd9", "11b8:2c06", "11b8:2c33", "11b8:2c60"] as const)[n])];
    },
  },
  { key: "entrances", run: (p, v) => { const o = onOff(v, false); return o === null ? bad(V.entrances) : setEntrancesBlocked(p, !o); } },
  {
    key: "page",
    run: (p, v) => {
      if (sameto(v, "on") || sameto(v, "ok")) return setPaging(p, true);
      return sameto(v, "off") ? setPaging(p, false) : bad(V.page);
    },
  },
  {
    // statline on/off/full are SILENT (sets +0x5eb and prints nothing).
    key: "statline",
    run: (p, v) => {
      const mode = sameto(v, "on") ? STATLINE_STANDARD : sameto(v, "off") ? STATLINE_OFF : sameto(v, "Full") ? STATLINE_FULL : null;
      if (mode === null) return bad(V.statline);
      p.statlineMode = mode;
      return [];
    },
  },
  {
    key: "follow",
    run: (p, v) => (sameto(v, "blind") ? setFollowBlind(p, true) : sameto(v, "normal") ? setFollowBlind(p, false) : bad(V.follow)),
  },
  { key: "speech", run: (p, v) => talkValue(p, v) },
  { key: "talk", run: (p, v) => talkValue(p, v) },
];

function talkValue(p: Player, v: string): string[] {
  // The speed is set silently; the printed line explains the new mode.
  if (sameto(v, "fast")) {
    p.talkFast = true;
    return [M.talkFastLine];
  }
  if (sameto(v, "slow")) {
    p.talkFast = false;
    return [M.talkSlowLine];
  }
  return bad(V.talk);
}

/**
 * `set gender male|female`: GENDERGO < 0 refuses before the value is read
 * otherwise `_CHECK_CURRENCY` for that many GOLD, then the option; success stores the letter at +0x7b9 and PRFs
 * the spinner (290a). A positive cost prints `line ` (2934) + the `_DEDUCT_CURRENCY` coins + 2942/2974.
 * Driven over cost -1/0/1/50/32000 x wallet x option (pilot_set_gender.json, prefs.drivenTrace.test.ts).
 */
function setGender(ctx: CommandContext, value: string): string[] {
  const p = ctx.player;
  const cost = genderChangeCost();
  if (cost < 0) return [dllLine("11b8:29e6")]; // (before the value is read)
  const price = cost * MULTIPLIERS[2]; // the cost is passed as the gold long
  if (convertCurrency(p.runic, p.platinum, p.gold, p.silver, p.copper) < price) return [dllLine("11b8:29c7")]; // 29c7
  const male = sameto(value, "male");
  if (!male && !sameto(value, "female")) return [V.gender];
  p.gender = male ? 0 : 1;
  const spinner = `${LINE_CLEAR}\x1b[1;37m`; // PRF 290a: the host-rendered form of its two `ESC[[` runs
  if (cost < 1) return [spinner + (male ? dllLine("11b8:295a") : dllLine("11b8:298e"))]; // 295a / 298e
  const taken = deductCopperTaken(p, price)!;
  return [`${spinner}${dll("11b8:2934")}${formatCoinsTaken(taken)}${male ? dllLine("11b8:2942") : dllLine("11b8:2974")}`]; // 2934 + 2942 / 2974
}

/** The rest of the line after the first `n` whitespace-separated words (the RSTRIN-restored tail). */
function tailAfter(raw: string, n: number): string {
  let rest = raw.trim();
  for (let i = 0; i < n; i++) rest = rest.replace(/^\S+\s*/, "");
  return rest;
}

export const setCommand: CommandHandler = {
  name: "set",
  priority: 10,
  execute(ctx): void | CommandOutcome {
    const p = ctx.player;
    const words = ctx.args.trim().split(/\s+/).filter(Boolean);
    const margc = words.length + 1;

    if (margc === 1) return void reply(ctx, setOptions());

    if (margc === 2) {
      // `suicide` is tried first; its password prompt is a server-side input state (net/server.ts `set sui…`).
      if (sameto(words[0], "suicide")) return;
      const t = TOGGLES.find((e) => sameto(words[0], e.key));
      if (!t) return { fallthrough: true }; // unmatched: returns 0 -> the line is spoken
      const lines = t.run(p);
      changed(p);
      return void reply(ctx, ...lines);
    }

    if (margc === 3) {
      const e = VALUED.find((x) => sameto(words[0], x.key));
      if (!e) return; // unmatched keyword: returns 1, silent
      const lines = e.key === "gender" ? setGender(ctx, words[1]) : e.run(p, words[1]);
      changed(p);
      if (lines.length > 0) reply(ctx, ...lines);
      return;
    }

    // MARGC >= 4: STATLINE [FULL] CUSTOM xxx (silent; the string is cut to 60 characters).
    if (!sameto(words[0], "statline")) return;
    let skip = 2;
    let full = false;
    if (margc > 4 && sameto(words[1], "full")) {
      if (!sameto(words[2], "custom")) return;
      skip = 3;
      full = true;
    } else if (!sameto(words[1], "custom")) return;
    // SET STATLINE with CUSTOM stores mode 3 (SL_CUSTOM), with FULL and then CUSTOM mode 4 (SL_FULLCUSTOM; cmd_set margc > 3). `rstrin`
    // puts the spaces back, so the text is `margv[3]` (`margv[4]`) to the end of the line, trailing blanks kept; cut to STATLINELEN (60).
    const margv = ctx.world?.margv;
    let text: string;
    if (margv) {
      margv.rstrin();
      text = margv.arg(skip + 1) ?? "";
    } else {
      text = tailAfter(ctx.args, skip);
    }
    p.customStatline = text.slice(0, 0x3c);
    p.statlineMode = full ? STATLINE_FULL_CUSTOM : STATLINE_CUSTOM;
    changed(p);
    // The custom line is kept only in the permanent record, so cmd_set saves it here, with the
    // usual keep value: the kept experience is the one this character would leave now.
    savePermanentInfo(ctx.world?.retainedExp, p, ctx.gameData);
  },
};

/**
 * PAGE (0x66), bare only: toggles +0x6d2 and prints the NEW state without a period, then `_SAVE_PLAYER` (an
 * event save). `page <user> ...` falls to speech (MARGC != 1). Live: aplusverbs.json steps 3-6.
 */
export const pageCommand: CommandHandler = {
  name: "page",
  priority: 10,
  execute(ctx): void | CommandOutcome {
    if (ctx.args.trim() !== "") return { fallthrough: true };
    const p = ctx.player;
    p.pagingOk = !(p.pagingOk ?? PREF_DEFAULTS.pagingOk);
    reply(ctx, dllLine("1128:2cc", p.pagingOk ? "Ok" : "Off")); // 1128 string (no period)
    changed(p);
    ctx.saveNow?.(p);
  },
};

const yn = (b: boolean) => (b ? "Yes" : "No");

/**
 * Whole minutes played: the banked lifetime minutes (+0x7a7, unsigned long) plus this session's half-minute counter / 2 (+0x6f3, a SIGNED
 * int: display_profile `%lu` of `sesstime/2+lifemins`, so a counter past 32767 half-minutes divides to a negative that wraps the
 * unsigned sum; driven 2026-10-30, SYS-regen/session-play-minutes).
 */
export function lifeMinutes(p: Player): number {
  const half = s16(p.halfMinutes ?? 0);
  return ((p.lifetimeMinutes ?? 0) + Math.trunc(half / 2)) >>> 0;
}

/**
 * PROFILE (0x4b), bare only (`profile <x>` is spoken). Labels are padded literally to 20 columns. Omitted:
 * line is printed for a gang member only (SYS-gangs/settings-gang-view). Omitted: the sysop
 * lines / "Debug:" (no sysop in the engine; no-finding: the engine has no sysop accounts).
 */
export const profileCommand: CommandHandler = {
  name: "profile",
  priority: 10,
  execute(ctx): void | CommandOutcome {
    if (ctx.args.trim() !== "") return { fallthrough: true };
    const p = ctx.player;
    const d = PREF_DEFAULTS;
    const statusline =
      p.statlineMode === STATLINE_STANDARD ? "On"
      : p.statlineMode === STATLINE_FULL ? "Full"
      : p.statlineMode === STATLINE_OFF ? "Off"
      : p.customStatline; // modes 3/4: the custom string
    const level = p.messageLevel ?? d.messageLevel;
    const gossip = !p.gossipOff;
    const auction = !p.auctionOff;
    const lines = [
      // the command's PRF residue (the dispatch's), (colour + cursor-home), then the life line (%lu)
      `${PRF}\x1b[79D\x1b[K${dllLine("1160:2406", lifeMinutes(p))}`,
      dllLine("1160:2426", p.brief ? "Brief" : "Verbose"),
      dllLine("1160:244c", statusline),
      dllLine("1160:2470", p.broadcastChannel ?? d.broadcastChannel),
      dllLine("1160:2488", p.talkFast ? "Fast" : "Slow"),
      dllLine("1160:24aa", p.followBlind ? "Blind" : "Normal"),
      dllLine("1160:24cf", p.pvpInterrupt ? "On" : "Off"),
      dllLine("1160:24e7", p.refuseGifts ? "Disabled" : "Enabled"),
      dllLine("1160:2510", yn(p.evilWarnings)),
      dllLine("1160:252f", yn(!p.telepathBlocked)),
      dllLine("1160:2547", yn(p.entrancesBlocked ?? false)),
      dllLine("1160:255f", yn(gossip), p.maxGossip ?? d.maxGossip),
      dllLine("1160:258c", yn(auction), p.maxAuction ?? d.maxAuction),
      // only a gang member sees how BROADGANG lists the gang
      ...(p.gang ? [dllLine("1160:25b9", p.gangOnlineOnly ? "Online" : "All")] : []),
      // The keep-exp line has no line end of its own: the KEEPEXP-off note continues it, then a bare \r.
      `${dllf("1160:25dc", yn(p.keepExp ?? d.keepExp))}${hostOptions.keepExp ? "" : dll("1160:25f3")}`,
      dllLine("1160:260d", level === MESSAGES_HIGH ? "High" : level === MESSAGES_MEDIUM ? "Medium" : "Low"),
      dllLine("1160:262e", (p.pagingOk ?? d.pagingOk) ? "Ok" : "Off", p.maxPages ?? d.maxPages),
      dllLine("1160:265e", p.briefResponses ? "Brief" : "Verbose"),
      dllLine("1160:2676", p.technicalStyle ? "Technical" : "Fantasy"),
      dllLine("1160:26a0", p.palette ?? d.palette),
    ];
    if (p.suicidePassword === "") lines.push(`\x1b[1;31;40m${dllLine("1160:26b8")}`); // 1ee7 + 26b8
    ctx.send(lines.join("\n"));
  },
};
