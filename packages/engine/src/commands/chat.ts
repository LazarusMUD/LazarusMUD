/**
 * Chat channels (SYS-chat): GOSSIP (0x7e), AUCTION (0x80), WHISPER / `/name` telepath (0x29) and
 * `>name` directed speech (0x7d). DLL (re-analyst 2026-10-12): `_CMD_GOSSIP`
 * 69019, `_CMD_AUCTION` 69084, `_TELL_GAME` 69460, `_CMD_WHISPER` 55772, `_GET_USER_NUMBER` 7285,
 * `_CMD_DIRECT_MESSAGE` 55868. Live 2026-10-12, 3 sessions (multisession/social.json): every
 * success line, the gossip-off toggle, and.
 *
 * Not produced by the engine, so their refusals cannot fire (no-finding: the producers are the
 * sysop channel ban HASKEY(0xF/0x10) and the PROFAN option YNOPT(0x34, off) — neither exists
 * in the engine): and the profanity line. The FORGET list
 * (`forgetCommand` below) produces the forgotten half of. SET TELEPATH (player.telepathBlocked)
 * produces both telepath refusals. The `>` gate on player+0x6e3&1 (line
 * ) has no writer in the DLL either.
 */
import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import { NTERMS } from "../world/state.js";
import type { Player } from "../types/player.js";
import { givenName } from "../player/names.js";
import { ljnsame, ambiguityLines } from "./items.js";
import { roomKey } from "../types/templates.js";
import { paletteColour, Slot } from "../player/palette.js";
import { atol } from "./get.js";
import { isMuted } from "./castUserTargetHooks.js";
import { dropResidue, takeResidue } from "./colors.js";
import type { WorldState } from "../world/state.js";
import type { ChatTag } from "@lazarus/protocol/messages";
import { chatRefusal, hearsChat } from "./chatRules.js";
import { DISCORD_NOTICE } from "./gossipRelay.js";
import { type DllId, dll, dllf, dllLine } from "../originals/text.js";

/** +0x6ef / +0x6f0 / +0x6ec: per-window receive limits, 3 at creation. */
export const CHANNEL_RATE_MAX = 3;

type Channel = {
  /** The chat pane's channel (SYS-platform-beta/client-chat-pane). */
  ch: "gossip" | "auction";
  verb: string;
  off: "gossipOff" | "auctionOff";
  count: "gossipCount" | "auctionCount";
  /** The receiver's own limit byte (+0x6ef / +0x6f0), set by SET MAXGOSSIP / MAXAUCTION (commands/prefs.ts). */
  max: "maxGossip" | "maxAuction";
  plural: string;
  /** The bare verb's toggle lines (turned off / turned on) and the two-line refusal while off. */
  text: { off: DllId; on: DllId; refused: readonly [DllId, DllId] };
};
const GOSSIP: Channel = {
  ch: "gossip", verb: "gossips", off: "gossipOff", count: "gossipCount", max: "maxGossip", plural: "gossip",
  text: { off: "11e8:269c", on: "11e8:2675", refused: ["11e8:26fe", "11e8:2737"] },
};
const AUCTION: Channel = {
  ch: "auction", verb: "auctions", off: "auctionOff", count: "auctionCount", max: "maxAuction", plural: "auction",
  text: { off: "11e8:27d2", on: "11e8:27aa", refused: ["11e8:2836", "11e8:2871"] },
};

/** One `_TELL_GAME` pass's rate gate: skipped once the counter passes the max, else counted. */
function passRate(p: Player, ch: Channel): boolean {
  const n = p[ch.count] ?? 0;
  if (n > (p[ch.max] ?? CHANNEL_RATE_MAX)) return false;
  p[ch.count] = n + 1;
  return true;
}

function channelCommand(name: string, ch: Channel): CommandHandler {
  return {
    name,
    priority: 50,
    execute(ctx) {
      const me = ctx.player;
      const text = (replayTail(ctx, 1) ?? ctx.args).trim();
      if (!text) {
        // (auction 27d2 / 27aa): bare verb is the only toggle (SET GOSSIP flips it too).
        me[ch.off] = !me[ch.off];
        me.dirty = true;
        ctx.send(dllLine(me[ch.off] ? ch.text.off : ch.text.on));
        return;
      }
      if (me[ch.off]) {
        // + 2737 (auction 2836 + 2871): not sent.
        ctx.send(`${dllLine(ch.text.refused[0])}\n${dllLine(ch.text.refused[1])}`);
        return;
      }
      const refused = chatRefusal(ctx.player, text, ctx.clock); // the host's mute and body cap (commands/chatLimit.ts, SYS-platform-beta/engine-input-line-260)
      if (refused) return void ctx.send(refused);
      // Two `_TELL_GAME(-1, mask)` passes (`_CMD_GOSSIP`): "%s gossips: " (no prompt), then the text
      // in palette slot 0xE + prompt. The sender is a recipient (skip-user 0xffff); a recipient with the channel off
      // is skipped; each pass runs the recipient's quota (`max < count` skips, else `count++`, `_TELL_GAME` 69501-69513),
      // so one message costs a recipient TWO ticks per MEDIUM window. Source-Confidence Likely: this is the decompile
      // read literally; the live capture aplusprefs.json (q1..q4 sent 150 ms apart, max 3) delivered q1-q3 and dropped q4,
      // which the double tick reproduces only if a MEDIUM reset fell between q1 and q2 (a single tick would deliver q4).
      // Settled live by aplusquota.json (2026-10-13): six gossips in one window deliver exactly two, the double tick.
      // The first pass carries the command's PRF residue to every recipient (takeResidue; live palette.json raw).
      const head = `${takeResidue(ctx)}${givenName(me)} ${ch.verb}: `;
      // The chat pane's tag (SYS-platform-beta/client-chat-pane): the head-only line over the quota is tagged too, as it arrives.
      const tag = (p: Player): ChatTag => (p.id === me.id ? { ch: ch.ch, who: givenName(me), mine: true } : { ch: ch.ch, who: givenName(me) });
      for (const p of ctx.world.allPlayers()) {
        if (p.hungUp || p[ch.off] || !hearsChat(p, me)) continue;
        const gotHead = passRate(p, ch);
        const gotBody = passRate(p, ch);
        if (gotHead && gotBody) ctx.sendToPlayer(p.id, `${head}${paletteColour(p, Slot.Channel)}${text}`, tag(p)); // slot 14 of the RECEIVER's palette
        else if (gotHead) ctx.sendToPlayerNoPrompt?.(p.id, head, tag(p));
      }
      // addon-discord-gossip D1 (not vanilla): a console add-on's relay carries the gossip out; the first time, the sender is told.
      if (ch === GOSSIP && ctx.world.gossipRelay.relay(givenName(me), text) && !me.discordNoticeSeen) {
        me.discordNoticeSeen = true;
        me.dirty = true;
        ctx.send(DISCORD_NOTICE);
      }
    },
  };
}

export const gossipCommand = channelCommand("gossip", GOSSIP);
export const auctionCommand = channelCommand("auction", AUCTION);

/**
 * `_GET_USER_NUMBER`: online players whose given name (+0x1e) `_LJNSAME`-matches; an exact
 * name wins at once; two or more prefix matches print the ambiguity list. Self is not excluded.
 */
function findUser(ctx: CommandContext, word: string): Player | "ambiguous" | null {
  const hits: Player[] = [];
  for (const p of ctx.world.playersInChannelOrder()) {
    if (p.hungUp || !ljnsame(word, givenName(p))) continue;
    if (givenName(p).toLowerCase() === word.toLowerCase()) return p;
    hits.push(p);
  }
  if (hits.length > 1) {
    ctx.send(ambiguityLines(hits.map(givenName)).join("\n"));
    return "ambiguous";
  }
  return hits[0] ?? null;
}

/** First word and the rest of the line (the `RSTRIN`-restored margv tail). */
/**
 * An RSTRIN reader on a queued line (F-231): its text is INPUT from margv word `k` after RSTRIN, which runs on into the last typed
 * line's leftover bytes (live session 57, queued-input-tail.json: a queued `gossip hi` over `.aaaa bbbb cccc ...` gossiped
 * "hi  cccc dddd eeee ffff gggg"). Null on a typed line, whose args already are that text. SYS-command-parsing/queued-input-tail.
 */
function replayTail(ctx: CommandContext, k: number): string | null {
  if (!ctx.replayed || !ctx.world.margv) return null;
  ctx.world.margv.rstrin();
  return ctx.world.margv.arg(k);
}

function countTelepath(target: Player, heard: boolean): void {
  if (heard) target.telepathCount = (target.telepathCount ?? 0) + 1;
  else target.ignoredTelepaths = (target.ignoredTelepaths ?? 0) + 1;
}

function splitWord(s: string): [string, string] {
  const m = s.match(/^(\S+)\s*(.*)$/s);
  return m ? [m[1], m[2].trim()] : ["", ""];
}

/**
 * WHISPER (0x29). The `/` shortcut hands over the raw rest of the token: `/name text` (name glued
 * to the slash) or `/ text` (slash alone).
 */
export const whisperCommand: CommandHandler = {
  name: "whisper",
  priority: 50,
  execute(ctx) {
    const slashForm = ctx.viaShortcut === true;
    const raw = ctx.args;
    let who: string;
    let text: string;
    if (slashForm) {
      if (raw.trim() === "") return void ctx.send(dllLine("11b8:1a66")); // `/` alone
      if (/^\s/.test(raw)) return void ctx.send(dllLine("11b8:1a87"));
      [who, text] = splitWord(raw);
      if (!text) return void ctx.send(dllLine("11b8:1a66")); // (MARGC==1)
    } else {
      [who, text] = splitWord(raw.trim());
      if (!who) return void ctx.send(dllLine("11b8:1a66"));
    }
    if (text) text = (replayTail(ctx, slashForm ? 1 : 2) ?? text).trim();
    const target = findUser(ctx, who);
    dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
    if (target === "ambiguous") return;
    const refused = chatRefusal(ctx.player, text, ctx.clock); // the host's mute and body cap, before any count moves (commands/chatLimit.ts)
    if (refused) return void ctx.send(refused);
    // `_CMD_WHISPER` : right after the name lookup (an ambiguous name already returned) the SENDER's own SET
    // TELEPATH OFF (6ed&0x20) refuses, whatever the target name is. Colour: none sourced; plain like the
    // sibling refusals here. (SYS-preferences/toggles)
    if (ctx.player.telepathBlocked) return void ctx.send(dllLine("11b8:1ab5"));
    if (!target) return void ctx.send(dllLine("11b8:1b9f"));
    if (target.id === ctx.player.id) return void ctx.send(dllLine("11b8:1b79")); // 1b79
    // the message passes iff the target's pageCount (+0x6eb) <= its maxPages (+0x6ec) AND the target is not
    // blocking telepaths (6ed&0x20) AND the sender is not in the target's forget list. Fail: the sender alone sees
    // (1b5e, reset prefix) and the target sees nothing
    // (`isUserForgotten`, SYS-chat/forget).
    // An ignored sender sees what anyone else would, the limit included, but uses none of the target's own count.
    const heard = hearsChat(target, ctx.player);
    const n = (target.telepathCount ?? 0) + (heard ? 0 : target.ignoredTelepaths ?? 0);
    // The chat pane's `who` on the Not Sent line is the target the sender's own word found online (WHO lists every player), never why.
    if (n > (target.maxPages ?? CHANNEL_RATE_MAX) || target.telepathBlocked || isUserForgotten(target, ctx.player)) return void ctx.send(`\x1b[0;37m${dllLine("11b8:1b5e")}`, { ch: "telepath", who: givenName(target), mine: true, ...(text ? { said: text } : {}) });
    countTelepath(target, heard);
    // `whisper name` with no text reaches the send with nothing to say (1b27); the "Sent" line after
    // it is unconfirmed live (SYS-chat/strings).
    if (!text) return void ctx.send(dllLine("11b8:1b27"));
    // + 1b13.
    // The label is the literal `ESC[32m`; the text is slot 13 of the RECEIVER's palette (0x1b13, +0xd0).
    if (heard) ctx.sendToPlayer(target.id, `\x1b[32m${dllLine("11b8:1b13", givenName(ctx.player), paletteColour(target, Slot.Telepath), text)}`, { ch: "telepath", who: givenName(ctx.player) });
    ctx.send(`\x1b[0;37m${dllLine("11b8:1b41", givenName(target))}`, { ch: "telepath", who: givenName(target), mine: true, said: text }); // 1b41
  },
};

/** `>name text` (0x7d): the target must stand in the room, unhidden. */
export const directCommand: CommandHandler = {
  name: "direct",
  priority: 50,
  execute(ctx) {
    const raw = ctx.args;
    if (/^\s/.test(raw) && raw.trim()) return void ctx.send(dllLine("11b8:1bd1"));
    const [who, typedText] = splitWord(raw);
    if (!who || !typedText) return void ctx.send(dllLine("11b8:1bb2")); // 1bb2
    const text = (replayTail(ctx, 1) ?? typedText).trim();
    const target = findUser(ctx, who);
    dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
    if (target === "ambiguous") return;
    const refused = chatRefusal(ctx.player, text, ctx.clock); // the host's mute and body cap (commands/chatLimit.ts)
    if (refused) return void ctx.send(refused);
    if (!target) return void ctx.send(dllLine("11b8:1b9f"));
    if (target.id === ctx.player.id) return void ctx.send(dllLine("11b8:1cba")); // 1cba
    if (isMuted(ctx.player, ctx.gameData)) return void ctx.send(`\x1b[0;32m${dllLine("11b8:1c27")}`); // after the target is found and before the room test
    const here = roomKey(ctx.player.room);
    if (roomKey(target.room) !== here || target.hidden) return void ctx.send(`\x1b[0;37m${dllLine("11b8:1ca0")}`, { ch: "room", mine: true, said: text }); // 1ca0
    const heard = hearsChat(target, ctx.player);
    countTelepath(target, heard); // no limit check here
    const me = givenName(ctx.player);
    if (heard) ctx.sendToPlayer(target.id, `\x1b[0;32m${dllLine("11b8:1c53", me, text)}`, { ch: "room", who: me }); // 1c53
    for (const o of ctx.world.allPlayers()) {
      if (o.id === ctx.player.id || o.id === target.id || roomKey(o.room) !== here || !hearsChat(o, ctx.player)) continue;
      ctx.sendToPlayer(o.id, `\x1b[0;32m${me} says (to ${givenName(target)}) "${text}"`, { ch: "room", who: me }); // 1c6a
    }
    ctx.send(`\x1b[0;37m${dllLine("11b8:1c80", givenName(target))}`, { ch: "room", who: givenName(target), mine: true, said: text }); // 1c80
  },
};

/**
 * `_TELL_GROUP(channel, skipUser)`: every in-game user in `_NTERMS` (user number) order whose
 * broadcast channel byte (+0x7a8 area) equals `channel`, except `skipUser`, reads the PRF buffer and
 * then a prompt. It consults no forget list, no SET MESSAGES level and no SET TELEPATH / RECEIVE flag.
 */
function channelMembers(world: WorldState, channel: number): Player[] {
  const num = (p: Player): number => world.channelOf(p.id) ?? p.id;
  return world
    .allPlayers()
    .filter((p) => !p.hungUp && (p.broadcastChannel ?? 0) === channel)
    .sort((a, b) => num(a) - num(b));
}

/**
 * `_CMD_JOIN`'s channel branch (live chanbroadcast.json): a first argument 1..255, or exactly
 * "0", sets the channel. The old channel's members (when it was not 0) read, the new channel's members (0
 * included), each with a prompt, and the joiner reads. Returns false for any other argument, which
 * `_CMD_JOIN` hands to FOLLOW (256, -1, a name, `gang <name>`).
 */
export function joinChannel(ctx: CommandContext, arg: string): boolean {
  const n = atol(arg);
  if (!((n > 0 && n < 256) || (n === 0 && arg === "0"))) return false;
  const me = ctx.player;
  const name = givenName(me);
  const old = me.broadcastChannel ?? 0;
  // The first `_TELL_GROUP` carries the command's PRF residue (takeResidue) and its CLRPRF drops it: the left
  // lines when there are any (even with nobody to read them), else the joined lines.
  if (old !== 0) {
    const r = takeResidue(ctx);
    for (const p of channelMembers(ctx.world, old)) if (p.id !== me.id) ctx.sendToPlayer(p.id, `${r}${dllLine("11b8:eaa", name, old)}`);
  }
  me.broadcastChannel = n;
  me.dirty = true;
  const r = takeResidue(ctx);
  for (const p of channelMembers(ctx.world, n)) if (p.id !== me.id) ctx.sendToPlayer(p.id, `${r}${dllLine("11b8:eca", name, n)}`);
  ctx.send(dllLine("11b8:eec", n));
  return true;
}

/**
 * BROADCAST (0x2b, `_CMD_BROADCAST`, spellings BR..BROADCAST and the `'` / `-` shortcuts, whose
 * leading character is the command, so the dispatcher hands the rest over untrimmed: `- dashed` keeps its space).
 * Channel 0: returns 0, the line is speech. On a channel, bare (MARGC 1 and not a shortcut token with text) prints
 * and the members, ", " between them (the sender included, user-number order). With text, `_TELL_GROUP`
 * (skip nobody) sends every member, the sender too, ESC[1;33m + `line <name> "<text>"` and a prompt
 * the sender's own end-of-command prompt makes a second one. A first character `'` or `-` of the text is dropped
 * (the verb form only: the shortcut form's was already taken as the command).
 */
export const broadcastCommand: CommandHandler = {
  name: "broadcast",
  priority: 50,
  execute(ctx): void | CommandOutcome {
    const me = ctx.player;
    const channel = me.broadcastChannel ?? 0;
    if (channel === 0) return { fallthrough: true };
    let text = ctx.args;
    const bare = text === "";
    if (!ctx.viaShortcut && (text[0] === "'" || text[0] === "-")) text = text.slice(1);
    if (bare) {
      const names = channelMembers(ctx.world, channel).map(givenName);
      return void ctx.send(`${dllLine("11b8:f89", channel)}\n${names.join(dll("11b8:fb1"))}`); // f47.. erase first
    }
    const refused = chatRefusal(ctx.player, text, ctx.clock); // the host's mute and body cap (commands/chatLimit.ts)
    if (refused) return void ctx.send(refused);
    const r = takeResidue(ctx);
    const who = givenName(me);
    for (const p of channelMembers(ctx.world, channel)) {
      if (!hearsChat(p, me)) continue;
      const tag: ChatTag = p.id === me.id ? { ch: "broadcast", who, mine: true, chan: channel } : { ch: "broadcast", who, chan: channel };
      ctx.sendToPlayer(p.id, `${r}\x1b[1;33m${dllLine("11b8:f71", who, text)}`, tag); // +
    }
  },
};

/** QUIET (0x34) and BRIEF (0x47) are one case; VERBOSE (0x35). Not toggles. With an argument: speech. */
export function displayModeCommand(name: string, brief: boolean): CommandHandler {
  return {
    name,
    priority: 50,
    execute(ctx) {
      if (ctx.args.trim()) return { fallthrough: true };
      ctx.player.brief = brief; // player+0x5e7: 0 brief, 1 verbose
      ctx.player.dirty = true;
      ctx.send(`${brief ? dllLine("1128:1dd") : dllLine("1128:1ed")}`);
    },
  };
}

export const quietCommand = displayModeCommand("quiet", true);
export const briefCommand = displayModeCommand("brief", true);
export const verboseCommand = displayModeCommand("verbose", false);

/**
 * `_IS_USER_FORGOTTEN(who, sender)`: an entry of `who`'s FORGET list SAMEAS the sender's name. Readers
 * telepath, party INVITE (55412, commands/party.ts) and gang invite (55339, frozen layer).
 */
export function isUserForgotten(who: Player, sender: Player): boolean {
  const name = givenName(sender).toLowerCase();
  return (who.forgetList ?? []).some((n) => n.toLowerCase() === name);
}

/**
 * FORGET (0x83, `_CMD_FORGET`; spellings FORGE, FORGET). Bare: the list (: line 1258:4
 *  and one "%s" per entry, newest first, or). With text: the rest of
 * the line, when it is 10 characters or fewer (else `_CMD_FORGET` returns 0 and the input goes on), goes to
 * an entry SAMEAS it is removed, else it is added at the
 * head while the list holds fewer than max(_NTERMS, 20), else line
 * . The text is stored as typed: no player lookup. Both edit lines end in LF, not CR.
 */
export const forgetCommand: CommandHandler = {
  name: "forget",
  priority: 50,
  execute(ctx): void | CommandOutcome {
    const list = (ctx.player.forgetList ??= []);
    const text = ctx.args.trim();
    if (!text) return void ctx.send(list.length ? [dllLine("1258:4"), ...list].join("\n") : dllLine("1258:16"));
    if (text.length >= 11) return { fallthrough: true };
    const i = list.findIndex((n) => n.toLowerCase() === text.toLowerCase());
    if (i >= 0) {
      list.splice(i, 1);
      return void ctx.send(dllf("1258:3d", text).slice(0, -1)); // ends in LF
    }
    if (list.length >= Math.max(NTERMS, 20)) return void ctx.send(dllLine("1258:5e"));
    list.unshift(text);
    ctx.send(dllf("1258:7d", text).slice(0, -1)); // ends in LF
  },
};
