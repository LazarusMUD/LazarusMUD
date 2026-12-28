/**
 * SYS-gangs/membership and its siblings: the gang verbs with a gang in existence.
 * The store and the list are world/gangs.ts (s241/s242); these are the player-facing verbs over them.
 *
 *   CREATE GANG|GUILD {name} cmd_create
 *   INVITE MEMBER {name} cmd_invite's gang branch (the party branch is commands/party.ts)
 *   UNINVITE MEMBER {name} cmd_uninvite's gang branch, remove_offline_user_from_gang
 *   JOIN GANG {name} cmd_join -> join_gang
 *   LEAVE GANG cmd_leave
 *   DISBAND GANG cmd_disband + the SUBST_DISBAND answer (`answerDisband`)
 *   PROMOTE / DEMOTE {name} cmd_promote, cmd_demote (:7071)
 *   BROADGANG / BG / GB cmd_broadgang, display_online_gang_members / display_gang_members
 *
 * Live: engine-rig/scenarios/gang-membership.json (s243, three users, diffed against the oracle).
 *
 * Host-pacing and save-timing (ADR-0015, ADR-0021 §0): the all-members list is paged one record per poll in the DLL; it is sent
 * whole. It reads the SAVED character records, so a member promoted or exiled since its last save shows the old state in vanilla;
 * the engine overlays the online players: a vanilla bug fix (BF-017, owner 2026-11-04).
 * The `'text` / `-text` branch of cmd_broadgang is dead: the parser maps those lines to CMD_BROADCAST (no-finding
 * unreachable).
 */
import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import type { Player } from "../types/player.js";
import type { ChatTag } from "@lazarus/protocol/messages";
import { C, LINE_CLEAR, dropResidue } from "./colors.js";
import { givenName } from "../player/names.js";
import { seesHidden } from "../player/seeHidden.js";
import { ambiguityLines } from "./items.js";
import { findAnyActionTarget } from "./actionTarget.js";
import { findTarget, MASK_USER_ONLY } from "./party.js";
import { isUserForgotten } from "./chat.js";
import { GF_DISBANDED, joinGang, removeFromGang, sameGang, type GangRecord } from "../world/gangs.js";
import { dosDateTime } from "../world/shopRestock.js";
import { defaultClock } from "../util/rng.js";
import { NTERMS } from "../world/state.js";
import { chatRefusal, hearsChat } from "./chatRules.js";
import { dll, dllLine, dllf } from "../originals/text.js";
import { s16 } from "../util/int16.js";

const NORMAL = "\x1b[0;37;40m"; // ANSI_NORMAL
const LTRED = "\x1b[1;31m"; // ANSI_LTRED
const LTBLUE = "\x1b[1;34m"; // ANSI_LTBLUE
const GREEN = "\x1b[0;32m"; // ANSI_GREEN
const BROWN = "\x1b[0;33m"; // ANSI_BROWN
const LTBLUE_CLR = `${LINE_CLEAR}${LTBLUE}`;
const LTRED_CLR = `${LINE_CLEAR}${LTRED}`;
const LTREDBLK_CLR = `${LINE_CLEAR}${C.bRed}`;

export const GANG_MINEXP = 100000;
const GANGNAMELEN = 19;

type Ctx = CommandContext;

/** sameas(): whole string, case-blind. */
const sameas = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
/** sameto(shorter, longer): `shorter` opens `longer`, case-blind (an empty word opens anything). */
const sameto = (typed: string, keyword: string): boolean => keyword.toLowerCase().startsWith(typed.toLowerCase());
/** The words after the command (MARGV[1..]). */
const words = (ctx: Ctx): string[] => ctx.args.trim().split(/\s+/).filter(Boolean);
/** RSTRIN's MARGV[n]: the rest of the line from word n (counting the command word as 0), as typed. */
function restFrom(ctx: Ctx, n: number): string {
  let s = ctx.args.trim();
  for (let i = 1; i < n; i++) s = s.replace(/^\S+\s*/, "");
  return s;
}
const fullName = (p: Player): string => p.name; // "%s %s", firstname lastname
const pad29 = (s: string): string => s.slice(0, 29).padEnd(29); // %-29.29s

/** The player's gang record (get_gang_data on player.gang), or undefined when gangless or gone. */
const gangOf = (ctx: Ctx, p: Player = ctx.player): GangRecord | undefined => (p.gang ? ctx.world.gangs.get(p.gang) : undefined);
const isLeader = (g: GangRecord, p: Player): boolean => sameas(givenName(p), g.leader);
const online = (ctx: Ctx): Player[] => ctx.world.playersInChannelOrder().filter((o) => !o.hungUp);

/**
 * tell_gang: the text, then that listener's prompt, to every player in the game whose gang is `gang` (sameas)
 * in channel order, the speaker included. The `unum` argument is unused in the DLL, so the speaker's own command prompt follows
 * its copy (live: the speaker's double prompt). `typed`: the text is a player's own words, so whoever ignores them is left out.
 */
export function tellGang(ctx: Ctx, gang: string, text: string, typed?: { by: Player; tag: (listener: Player) => ChatTag }): void {
  for (const o of online(ctx)) if (!!o.gang && sameGang(o.gang, gang) && (!typed || hearsChat(o, typed.by))) ctx.sendToPlayer(o.id, text, typed?.tag(o));
}

/** remove_from_gang with the world's store, list and online players. */
function removeOnline(ctx: Ctx, p: Player, gang: string): boolean {
  return removeFromGang(ctx.world.gangs, ctx.world.gangInvites, p, gang, online(ctx), (q) => givenName(q as Player));
}

/**
 * The WCCUSERS first-name lookups of remove_offline_user_from_gang / cmd_promote / cmd_demote (key 1, case-sensitive zstring:
 * keys_t attributes 0x102). `capitalFirst` = UNINVITE's order (the first letter upper-cased before the exact try). After a miss
 * the name is rewritten "Name" (first upper, rest lower: UNINVITE) or only its first letter upper-cased (PROMOTE / DEMOTE),
 * and only the two Btrieve neighbours are tried: agebtv (the first name at or after it, bytewise: the key is case-sensitive),
 * then alebtv (at or before it), each taken only when its first name is sameas the name (cmd_promote
 * / cmd_demote). Live s244: an offline `promote hWARELF` ("HWARELF" sorts before "Hwarelf", and the at-or-before record is
 * another name) is the Syntax line. Returns the record and the name as the DLL left it (it is echoed).
 */
function findSaved(ctx: Ctx, typed: string, capitalFirst: boolean): { row?: Player; name: string } {
  const rows = [...(ctx.savedCharacters?.all() ?? [])].sort((a, b) => (givenName(a) < givenName(b) ? -1 : givenName(a) > givenName(b) ? 1 : 0));
  let name = capitalFirst ? typed.charAt(0).toUpperCase() + typed.slice(1) : typed;
  const exact = rows.find((r) => givenName(r) === name);
  if (exact) return { row: exact, name };
  name = capitalFirst ? typed.charAt(0).toUpperCase() + typed.slice(1).toLowerCase() : typed.charAt(0).toUpperCase() + typed.slice(1);
  const ge = rows.find((r) => givenName(r) >= name);
  if (ge && sameas(givenName(ge), name)) return { row: ge, name };
  const le = rows.filter((r) => givenName(r) <= name).pop();
  return { row: le && sameas(givenName(le), name) ? le : undefined, name };
}

/** CREATE (0x70, cmd_create). Under three words it is not a command (speech); any other second word is silent. */
export const createCommand: CommandHandler = {
  name: "create",
  priority: 10,
  execute(ctx): void | CommandOutcome {
    const w = words(ctx);
    if (w.length < 2) return { fallthrough: true };
    const what = w[0].toLowerCase();
    if (what === "gang" || what === "guild") {
      const p = ctx.player;
      if (p.xp < GANG_MINEXP) return void ctx.send(dllLine("11b8:1e5b")); // exprem < GANG_MINEXP && expbil == 0
      if (!!p.gang) return void ctx.send(dllLine("11b8:1e93"));
      const name = restFrom(ctx, 2); // rstrin(): margv[2] is the rest of the line from the name on
      if (name.length > GANGNAMELEN) return void ctx.send(dllLine("11b8:1ed1", name));
      if (sameas(name, "None")) return void ctx.send(dllLine("11b8:1f00"));
      if ([...name].some((ch) => ch.toUpperCase() > "~" || ch.toUpperCase() < " ")) {
        return void ctx.send(dllLine("11b8:1f28"));
      }
      const taken = ctx.world.gangs.get(name);
      if (taken) {
        // one tell: the leader line only while the gang is not disbanded (a disbanded name stays taken until the midnight purge)
        const lines = [dllLine("11b8:1f64")];
        if (!(taken.flags & GF_DISBANDED)) lines.push(dllLine("11b8:1f95", taken.leader, taken.name));
        return void ctx.send(lines.join("\n"));
      }
      const rec = ctx.world.gangs.create(name, givenName(p), dosDateTime((ctx.clock ?? defaultClock).now()).date);
      if (!rec) return void ctx.send(dllLine("11b8:1fbd"));
      p.gang = name;
      p.dirty = true; // cmd_create does not save the player; the change rides the next save (save timing is host, ADR-0021)
      return void ctx.send(dllLine("11b8:1fae"));
    }
    // CREATE ROOM: the owned-room checks are dead code; the gang-house line always prints
    if (what === "room") return void ctx.send(`${NORMAL}${dllLine("11b8:b8f")}`);
  },
};

/**
 * INVITE MEMBER {name} (cmd_invite's gang branch): taken when there are three words or more, the player has a gang whose record
 * exists and the first word opens MEMBER. Returns false for the party branch. The party branch also gets `line x` from
 * a gangless player (SYS-gangs/invite-member-gangless).
 */
export function inviteMember(ctx: Ctx): boolean {
  const w = words(ctx);
  const p = ctx.player;
  if (w.length < 2 || !p.gang) return false;
  const g = gangOf(ctx);
  if (!g || !sameto(w[0], "member")) return false;
  if (!isLeader(g, p) && !p.gangLieutenant) {
    ctx.send(`${LTREDBLK_CLR}${dllLine("11b8:16ac")}`);
    return true;
  }
  const typed = restFrom(ctx, 1); // the messages quote margv[1]: "member <name>" (sic)
  const name = restFrom(ctx, 2);
  let t = findTarget(ctx, name, MASK_USER_ONLY);
  if (t.kind === "none") {
    const any = findAnyActionTarget(ctx, name);
    t = any.player ? { kind: "player", p: any.player } : any.monster ? { kind: "monster" } : t;
  }
  if (t.kind === "ambiguous") {
    ctx.send(ambiguityLines(t.names).join("\n"));
    return true;
  }
  dropResidue(ctx);
  if (t.kind === "none") return void ctx.send(dllLine("11b8:15d9", typed)), true;
  if (t.kind !== "player") return void ctx.send(`${C.bRed}${dllLine("11b8:15f1")}`), true;
  const target = t.p;
  if (target.id === p.id) return void ctx.send(`${LTRED_CLR}${dllLine("11b8:168c")}`), true;
  if (target.hidden && !seesHidden(p, ctx.gameData)) return void ctx.send(dllLine("11b8:15d9", typed)), true;
  if (isUserForgotten(target, p)) return void ctx.send(dllLine("11b8:1614", typed)), true;
  // invite_to_gang: the gang must exist (it does: checked above), and the tail must not be the same invitation
  if (ctx.world.gangInvites.add(target.id, p.gang)) {
    ctx.sendToPlayer(target.id, `${LTBLUE_CLR}${p.gangLieutenant ? dll("11b8:162b") : dll("11b8:1637")}${dllLine("11b8:1644", givenName(p), p.gang)}`);
  }
  ctx.send(`${LTBLUE_CLR}${dllLine("11b8:1664", givenName(target))}`);
  return true;
}

/** UNINVITE MEMBER {name} (cmd_uninvite's gang branch): the same entry test as INVITE MEMBER. Returns false for the party branch. */
export function uninviteMember(ctx: Ctx): boolean {
  const w = words(ctx);
  const p = ctx.player;
  if (w.length < 2 || !p.gang) return false;
  const g = gangOf(ctx);
  if (!g || !sameto(w[0], "member")) return false;
  if (!isLeader(g, p) && !p.gangLieutenant) {
    ctx.send(`${LTREDBLK_CLR}${dllLine("11b8:190d")}`);
    return true;
  }
  if (sameas(g.leader, w[1])) return void ctx.send(`${NORMAL}${dllLine("11b8:1791")}`), true; // margv[2] before rstrin
  const name = restFrom(ctx, 2);
  const t = findTarget(ctx, name, MASK_USER_ONLY);
  if (t.kind === "ambiguous") {
    ctx.send(ambiguityLines(t.names).join("\n"));
    return true;
  }
  dropResidue(ctx);
  let target: Player | undefined = t.kind === "player" ? t.p : undefined;
  if (t.kind === "none") target = findAnyActionTarget(ctx, name).player;
  if (!target) {
    // not a player in the game (nothing, or a monster): remove_offline_user_from_gang on the saved record
    const { row, name: shown } = findSaved(ctx, name, true);
    const rg = row && !!row.gang && sameGang(row.gang, p.gang) ? ctx.world.gangs.get(row.gang) : undefined;
    if (!row || !rg) return void ctx.send(dllLine("11b8:15d9", shown)), true;
    row.gang = "";
    row.gangLieutenant = false;
    rg.members = s16(rg.members - 1);
    ctx.world.gangs.touch(rg);
    ctx.savedCharacters?.save(row); // removing a leader this way does not disband (sic)
    ctx.send(dllLine("11b8:17c0", shown));
    return true;
  }
  if (target.id === p.id) return void ctx.send(`${LTRED_CLR}${dllLine("11b8:18eb")}`), true;
  if (target.gangLieutenant && !isLeader(g, p)) return void ctx.send(`${NORMAL}${dllLine("11b8:1805")}`), true;
  if (isLeader(g, target) && p.gangLieutenant) {
    ctx.send(`${NORMAL}${dllLine("11b8:183c")}`);
    return true;
  }
  const rank = p.gangLieutenant ? dll("11b8:162b") : dll("11b8:1637"); // read before the removal (the remover keeps its rank)
  const gang = p.gang;
  if (removeOnline(ctx, target, gang)) {
    ctx.sendToPlayer(target.id, `${LTBLUE_CLR}${rank}${dllLine("11b8:1891", givenName(p), gang)}`);
    ctx.send(`${LTBLUE_CLR}${dllLine("11b8:18ad", givenName(target))}`);
  } else {
    ctx.send(`${LTRED_CLR}${dllLine("11b8:18d2", givenName(target))}`);
  }
  return true;
}

/** `JOIN GANG {name}` (cmd_join: `margc > 2 && sameto(margv[1], "gang")`). Returns false for FOLLOW's forms. */
export function joinGangVerb(ctx: Ctx): boolean {
  const w = words(ctx);
  if (w.length < 2 || !sameto(w[0], "gang")) return false;
  const p = ctx.player;
  if (!!p.gang) return void ctx.send(dllLine("11b8:e68")), true;
  const res = joinGang(ctx.world.gangs, ctx.world.gangInvites, p, givenName(p), restFrom(ctx, 2));
  if (res.joined) {
    ctx.send(`${LTBLUE_CLR}${res.self}`);
    tellGang(ctx, p.gang, `${LTBLUE_CLR}${res.gangLine!}`);
  } else {
    ctx.send(res.self);
  }
  // join_gang's save_player (+ cmd_join's second one); durable: the gang record's member count is already on disk
  if (res.self !== dllLine("11d8:3f")) ctx.saveNow?.(p, true);
  return true;
}

/** `LEAVE GANG` (cmd_leave, exactly two words). Returns false for the other LEAVE forms (commands/party.ts). */
export function leaveGangVerb(ctx: Ctx): boolean {
  const w = words(ctx);
  if (w.length !== 1 || !sameas(w[0], "gang")) return false;
  const p = ctx.player;
  if (!p.gang) return void ctx.send(`${LTBLUE_CLR}${dllLine("11b8:cc6")}`), true;
  const g = gangOf(ctx);
  if (!g || isLeader(g, p)) {
    ctx.send(dllLine("11b8:c82")); // also for a missing record (sic)
    return true;
  }
  const gang = p.gang;
  ctx.sendToRoom(`${LTBLUE_CLR}${givenName(p)} has left ${gang}.`, true);
  ctx.send(`${LTBLUE_CLR}${dllLine("11b8:c6f", gang)}`);
  removeOnline(ctx, p, gang);
  ctx.saveNow?.(p, true); // durable: the gang record is already on disk (save-writer-background)
  return true;
}

/**
 * `line ` (cmd_disband, exactly two words). The leader is asked and the next typed line is the answer (`answerDisband`)
 * the question has no line end and no prompt (RC_NOPROMPT). Returns undefined when this is not the gang form.
 */
export function disbandGang(ctx: Ctx): CommandOutcome | true | undefined {
  const p = ctx.player;
  if (!p.gang) return void ctx.send(dllLine("11b8:21a5")), true;
  const g = gangOf(ctx);
  if (!g) {
    // internal_error and the name is cleared: the player is in no gang (nothing is shown)
    p.gang = "";
    p.dirty = true;
    return true;
  }
  if (!isLeader(g, p)) return void ctx.send(dllLine("11b8:2159")), true;
  const q = dllf("11b8:2133", g.name);
  if (ctx.askDisband) ctx.askDisband(q);
  else ctx.send(q);
  return { noPrompt: true };
}

/**
 * The SUBST_DISBAND answer (ljngame_sttrou): one word opening with Y disbands: the two lines to the gang (each
 * member's prompt after them, the leader's too), remove_from_gang on the leader (GF_DISBANDED, every online member stripped),
 * then the leader's prompt again. Anything else keeps the gang. `send` / `prompt` are the leader's session.
 */
export function answerDisband(ctx: Ctx, line: string, prompt: () => void): void {
  const w = line.trim().split(/\s+/).filter(Boolean);
  const p = ctx.player;
  if (w.length === 1 && w[0][0]!.toUpperCase() === "Y") {
    const g = gangOf(ctx);
    if (g) {
      tellGang(ctx, p.gang, `${dllLine("1120:6c04", g.name)}\n${dllLine("1120:6c29")}`);
      removeOnline(ctx, p, p.gang);
      p.dirty = true;
      prompt();
    }
    return;
  }
  ctx.send(dllLine("1120:6c72"));
  prompt();
}

/**
 * PROMOTE / DEMOTE (cmd_promote / cmd_demote). Bare: the syntax line. Otherwise only `verb {name}` (two words) from a gang
 * member does anything, and only for the leader. The member is looked for with find_any_action_target, which answers a CHANNEL:
 * 0 is "nobody", so a member on channel 0 (and a name that finds nobody, for a leader on channel 0) is taken for the user-file
 * path (live s243: `promote zzz` from the channel-0 leader printed the self line).
 */
function rankCommand(verb: "promote" | "demote"): CommandHandler {
  const up = verb === "promote";
  return {
    name: verb,
    priority: 10,
    execute(ctx) {
      const w = words(ctx);
      if (w.length === 0) return void ctx.send(`${C.bRed}Syntax: ${verb.toUpperCase()} {user name}`);
      const p = ctx.player;
      if (w.length !== 1 || !p.gang) return;
      const g = gangOf(ctx);
      if (!g || !isLeader(g, p)) return; // (a missing record is a NULL dereference in the DLL; load_player clears such a name)
      const found = findAnyActionTarget(ctx, w[0]);
      // A monster match answers the monster's active number, which cmd_promote / cmd_demote then use as a channel
      // (find_any_action_target, find_monster_in_memory, get_player).
      const target = found.player ? ctx.world.channelOf(found.player.id) ?? 0 : (found.monster?.instanceId ?? 0);
      if ((ctx.world.channelOf(p.id) ?? 0) === target) {
        return void ctx.send(up ? dllLine("11b8:30c7") : dllLine("11b8:3311"));
      }
      if (target !== 0) {
        // get_player(target): past the channels it is internal_error(msg, -1), which only mails the report, and NULL: nothing
        // but the prompt. At target == NTERMS the DLL reads one record past the region (an off-by-one): the engine takes it as
        // past the channels (vanilla-bug-fixes.md BF-015). A channel with nobody in the game holds the record clear_player
        // zeroed (gang ""), so it is "not in your gang". A channel at the main menu (the web picker) is that too after a quit
        // (clear_player) or before entering, and after a final death: `delete_player` re-reads the deleted record
        // into the channel (gcrbtv) but `clear_player` zeroes it on the next line (s273).
        // A player seated past the host's channels (ADR-0015 capacity, as world/state.ts `buildPlayersInOnlineOrder`) is a
        // player like any other: only a monster's number past the channels takes this exit.
        if (!found.player && target >= NTERMS) return;
        const t = found.player ?? ctx.world.playersInChannelOrder().find((o) => ctx.world.channelOf(o.id) === target);
        if (!t) return void ctx.send(up ? dllLine("11b8:310d") : dllLine("11b8:3348"));
        if (!sameGang(t.gang, p.gang)) {
          return void ctx.send(up ? dllLine("11b8:310d") : dllLine("11b8:3348"));
        }
        if (up && isLeader(g, t)) return void ctx.send(dllLine("11b8:3145"));
        t.gangLieutenant = up;
        t.dirty = true;
        const line = up ? dllLine("11b8:316c") : dllLine("11b8:337d");
        (ctx.sendToPlayerNoPrompt ?? ctx.sendToPlayer)(t.id, line); // tell_user with no prf_prompt (live)
        return void ctx.send(up ? dllLine("11b8:31aa", givenName(t)) : dllLine("11b8:33a0", givenName(t)));
      }
      // the user file: exactly as typed, then with the first letter upper-cased, the nearest names at or after / before it
      const { row } = findSaved(ctx, w[0], false);
      // (sic) no record: the Syntax line is PRF'd but not told; it rides the prompt (SYS-gangs/offline-rank-notices drives it)
      if (!row) return void ctx.send(`${C.bRed}Syntax: ${verb.toUpperCase()} {user name}`);
      const shown = givenName(row);
      if (!(!!row.gang && sameGang(row.gang, p.gang))) {
        return void ctx.send(up ? dllLine("11b8:32c1", shown) : dllLine("11b8:34af"));
      }
      if (up && row.gangLieutenant) return void ctx.send(dllLine("11b8:31e0", shown));
      // DEMOTE's 'is not a lieutenant' test is `!flags&PF_LIEUTENANT`, always 0: every member gets the notice
      if (up) row.gangPromoted = true;
      else row.gangDemoted = true;
      ctx.savedCharacters?.save(row);
      ctx.send(up ? dllLine("11b8:3276", shown) : dllLine("11b8:3465", shown));
    },
  };
}
export const promoteCommand = rankCommand("promote");
export const demoteCommand = rankCommand("demote");

/**
 * BROADGANG / BG / GB (cmd_broadgang). With words: line to the gang (tell_gang). Bare: the member list
 * (online only with SET GANG ONLINE, PF_GANGONLINE). Gangless: the refusal.
 */
export const broadgangCommand: CommandHandler = {
  name: "broadgang",
  priority: 10,
  execute(ctx): void | CommandOutcome {
    const p = ctx.player;
    const w = words(ctx);
    if (w.length > 0 && !!p.gang) {
      // The chat pane's gang channel (SYS-platform-beta/client-chat-pane); the speaker's own copy is its echo.
      const who = givenName(p);
      const refused = chatRefusal(p, restFrom(ctx, 1), ctx.clock); // the host's mute and body cap
      if (refused) return void ctx.send(refused);
      return void tellGang(ctx, p.gang, `${LINE_CLEAR}${GREEN}${dllLine("11b8:20e3", who, BROWN, restFrom(ctx, 1))}`,
        { by: p, tag: (o) => (o.id === p.id ? { ch: "gang", who, mine: true } : { ch: "gang", who }) });
    }
    if (w.length === 0 && !!p.gang) {
      const g = ctx.world.gangs.get(p.gang);
      if (!g) return { noPrompt: true }; // the list functions return at once, and RC_NOPROMPT leaves no prompt (SYS-gangs/noprompt-gang-paths)
      ctx.send((p.gangOnlineOnly ? onlineMemberList(ctx, g) : memberList(ctx, g)).join("\n"));
      return; // the list's own prf_prompt is the dispatcher's prompt here
    }
    ctx.send(`${LINE_CLEAR}${dllLine("11b8:210c")}`);
  },
};

/** The online leader by exact given name (get_user_number(leader, 1)). */
const onlineLeader = (ctx: Ctx, g: GangRecord): Player | undefined => online(ctx).find((o) => givenName(o) === g.leader);

/** display_online_gang_members: leader, then online lieutenants, then online members, each in channel order. */
export function onlineMemberList(ctx: Ctx, g: GangRecord): string[] {
  const out = [dllLine("1160:2996", g.name)];
  const leader = onlineLeader(ctx, g);
  out.push(leader ? dllLine("1160:29ab", fullName(leader)) : dllLine("1160:29bf", g.leader));
  const members = online(ctx).filter((o) => sameGang(o.gang, g.name) && !sameas(givenName(o), g.leader));
  for (const o of members) if (o.gangLieutenant) out.push(dllLine("1160:29dd", fullName(o)));
  for (const o of members) if (!o.gangLieutenant) out.push(pad29(fullName(o)));
  return out;
}

/**
 * display_gang_members + display_next_gang_member: the heading with the stored count (the disbanded
 * note), the leader, then every character of the gang but the leader in WCCUSERS key-2 order (`exp` +0x3c, the total; past a
 * billion the engine sorts on the total: no-finding: unreachable regime). Key 2 is DESCENDING
 * (keys_t attributes 0x147, Btrieve 0x40): the highest experience first, equal experience in key-2 chain order (`savedCharacters.all()`, players.exp_seq:
 * a character moves last when a save changes its experience; SYS-gangs/btrieve-dup-update-order). MBBSEmu ignores the
 * flag and walks it ascending (OR-row in mmud/docs/oracle-repairs.md); the engine follows the original. The walk stops once the
 * count of members shown (from 1, the leader) reaches the stored member count, so a drifted count cuts the list short.
 */
export function memberList(ctx: Ctx, g: GangRecord): string[] {
  const out = [dllLine("1160:29ff", g.name, g.members)];
  if (g.flags & GF_DISBANDED) out.push(dllLine("1160:2a10"));
  const leader = onlineLeader(ctx, g);
  out.push(leader ? dllLine("1160:2a2f", fullName(leader)) : dllLine("1160:2a4b", g.leader));
  const live = new Map(online(ctx).map((o) => [o.id, o]));
  const rows = (ctx.savedCharacters?.all() ?? [...live.values()]).map((r) => live.get(r.id) ?? r);
  for (const o of live.values()) if (!rows.some((r) => r.id === o.id)) rows.push(o); // an online character not saved yet
  const order = rows.map((r, i) => ({ r, i })).sort((a, b) => b.r.xp - a.r.xp || a.i - b.i);
  // one record per poll: a member (not the leader) is shown and counted; then the walk stops once the count reaches the stored
  // member count (listidx >= listmax), so the first record is always read
  let shown = 1;
  for (const { r } of order) {
    if (!!r.gang && sameGang(r.gang, g.name) && !sameas(givenName(r), g.leader)) {
      shown++;
      const tag = r.gangLieutenant ? "[Lieutenant]" : "";
      out.push(live.has(r.id) ? `${LINE_CLEAR}${pad29(fullName(r))} - Online ${tag}` : `${LINE_CLEAR}${pad29(fullName(r))} ${tag}`);
    }
    if (shown >= g.members) break;
  }
  return out;
}
