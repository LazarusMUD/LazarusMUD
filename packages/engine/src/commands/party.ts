/**
 * The travel party (SYS-party): INVITE, JOIN/FOLLOW, PARTY, FRONT/MID/BACKRANK, SHARE, UNINVITE,
 * LEAVE, and the group primitives the movement follow and the leave paths share.
 *
 * DLL (re-analyst 2026-10-12): `_CMD_INVITE` 55268, `_CMD_FOLLOW` 53778
 * `_CMD_JOIN` 53905, `_DISPLAY_PARTY` 39804, `_CHANGE_USER_RANK` 7474, `_CMD_SHARE` 57972 /
 * `_SHARE_CURRENCY` 71532, `_CMD_UNINVITE` 55463, `_CMD_LEAVE` 53688. State: player+0x69c leader
 * (`leaderId`), +0x69e rank (`partyRank`), +0x69f five 16-bit slots (`partyMembers`). Strings live
 * oracle 2026-10-12 (multisession/social.json, 3 sessions): every line below that the capture shows.
 * The gang paths (INVITE MEMBER, JOIN GANG, LEAVE GANG, UNINVITE MEMBER, DISBAND GANG) are commands/gang.ts
 * (SYS-gangs/membership). JOIN's chat-channel form belongs to frozen Layer 8 (no-finding: channel layer frozen, ADR-0001).
 */
import { seesHidden } from "../player/seeHidden.js";
import { disbandGang, inviteMember, joinGangVerb, leaveGangVerb, uninviteMember } from "./gang.js";
import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import type { Player } from "../types/player.js";
import type { WorldState } from "../world/state.js";
import { givenName } from "../player/names.js";
import { labelledCell } from "./who.js";
import { ambiguityLines, ljnsame } from "./items.js";
import { findAnyActionTarget } from "./actionTarget.js";
import { isUserForgotten, joinChannel } from "./chat.js";
import { CastingType } from "../types/common.js";
import { roomKey } from "../types/templates.js";
import { atol, properCurrencyName } from "./get.js";
import { COIN_KEYS, matchCoinWord } from "../world/coins.js";
import { dropResidue, takeResidue } from "./colors.js";
import { dll, dllLine } from "../originals/text.js";

export const PARTY_SLOTS = 5;
const NONE = -1;

/** Who hears what: a line to one player, with or without the `_PRF_PROMPT` after it. */
export interface PartyIo {
  world: WorldState;
  tell(playerId: number, text: string, prompt: boolean): void;
}

export function partyIo(ctx: CommandContext): PartyIo {
  return {
    world: ctx.world,
    tell: (id, text, prompt) =>
      prompt || !ctx.sendToPlayerNoPrompt ? ctx.sendToPlayer(id, text) : ctx.sendToPlayerNoPrompt(id, text),
  };
}

/** The five slots, padded with -1 (a fresh or loaded player carries `[]`). */
export function slots(p: Player): number[] {
  while (p.partyMembers.length < PARTY_SLOTS) p.partyMembers.push(NONE);
  return p.partyMembers;
}

const online = (world: WorldState, id: number): Player | undefined => {
  if (id === NONE) return undefined;
  const p = world.getPlayer(id);
  return p && !p.hungUp ? p : undefined;
};

/** Offline slots are scrubbed to -1 as `_DISPLAY_PARTY` / `_CHANGE_USER_RANK` / `_SHARE_CURRENCY` walk them. */
function liveSlots(world: WorldState, me: Player): Player[] {
  const s = slots(me);
  const out: Player[] = [];
  for (let i = 0; i < PARTY_SLOTS; i++) {
    const m = online(world, s[i]);
    if (m) out.push(m);
    else s[i] = NONE;
  }
  return out;
}

const lead = (p: Player): number => p.leaderId ?? NONE;

/** `_DISPLAY_PARTY`'s in-party test (shared by `_CHANGE_USER_RANK` and `_SHARE_CURRENCY`). */
export function inParty(me: Player, m: Player): boolean {
  return (lead(m) === lead(me) || lead(m) === me.id || lead(me) === m.id) && (lead(me) !== NONE || lead(m) !== NONE);
}

/**
 * The members PARTY lists for `me` (online, in the party, not an invitee), without scrubbing slots. The party channel's
 * recipients (ADR-0032 decision 2, `net/partySignal.ts`).
 */
export function partyMates(world: WorldState, me: Player): Player[] {
  const out: Player[] = [];
  for (const id of slots(me)) {
    const m = online(world, id);
    if (m && m.id !== me.id && inParty(me, m)) out.push(m);
  }
  return out;
}

/** `_ADD_TO_GROUP(a, b, 0)` (invite): b into a's first empty slot; false if listed, full, or self. */
function addInvite(a: Player, b: Player): boolean {
  if (a.id === b.id) return false;
  const s = slots(a);
  if (s.includes(b.id)) return false;
  const i = s.indexOf(NONE);
  if (i < 0) return false;
  s[i] = b.id;
  return true;
}

/**
 * `_ADD_TO_GROUP(a, b, 1)` (join): only if b is already in a's list (invited). Then meshes: every
 * member of a's list gets a and every other member, each into its first empty slot.
 */
function addJoin(world: WorldState, a: Player, b: Player): boolean {
  if (!slots(a).includes(b.id)) return false;
  const members = slots(a).filter((id) => id !== NONE);
  for (const id of members) {
    const m = world.getPlayer(id);
    if (!m) continue;
    addInvite(m, a);
    for (const o of members) {
      const other = world.getPlayer(o);
      if (other) addInvite(m, other);
    }
  }
  return true;
}

/** `_REMOVE_FROM_GROUP(p)`: wipe p's list and scrub p from everyone's; ranks of emptied lists reset to mid. */
export function removeFromGroup(world: WorldState, p: Player): void {
  p.partyMembers = [];
  p.partyRank = 0;
  for (const o of world.allPlayers()) {
    const s = slots(o);
    const i = s.indexOf(p.id);
    if (i < 0) continue;
    s[i] = NONE;
    if (s.every((x) => x === NONE)) o.partyRank = 0;
  }
}

/**
 * `_STOP_FOLLOWING(leader, who)`: `who` stops following (only if it follows `leader`), leaves the
 * group and hears with a prompt. `who === null` (0xffff) disbands: every follower, then
 * the leader's own group (`DISBAND PARTY`, `_CLEANUP_WHEN_USER_LEAVES`, `_CHECK_KILL_USER`,
 * `_COMMIT_SUICIDE`).
 */
export function stopFollowing(io: PartyIo, leader: Player, who: Player | null, prompt = true): void {
  const line = `\x1b[1;34m${dllLine("1118:1bcb", givenName(leader))}`;
  if (who) {
    if (who.leaderId !== leader.id) return;
    who.leaderId = null;
    removeFromGroup(io.world, who);
    io.tell(who.id, line, prompt);
    return;
  }
  for (const f of io.world.allPlayers()) {
    if (f.leaderId !== leader.id) continue;
    f.leaderId = null;
    removeFromGroup(io.world, f);
    if (!f.hungUp) io.tell(f.id, line, true);
  }
  removeFromGroup(io.world, leader);
}

/**
 * `check_kill_user` at HP < 1: `_STOP_FOLLOWING(p, -1)`. Before the party is emptied, each follower in `p`'s room
 * keeps whom it followed (`leaderDropped`), for the party channel's `leader` route (net/partySignal.ts). Only they see the drop line;
 * a follower elsewhere is told nothing and keeps `lostFrom`, so its end of the follow goes the `heavy` route as any lost follow
 * (ADR-0032 amendment, owner s854). The check runs again on every slow tick while `p` is down, with nobody following by then, so it
 * only ever adds. Game state and output are `stopFollowing`'s alone.
 */
export function dropParty(io: PartyIo, p: Player): void {
  const room = roomKey(p.room);
  if (p.hp < 1) for (const f of io.world.allPlayers()) if (f.leaderId === p.id && !f.hungUp && roomKey(f.room) === room) f.leaderDropped = p.id;
  stopFollowing(io, p, null);
}

/** The followers `p`'s knock-down left are told nothing more: `p` died, logged off or follows someone (net/partySignal.ts). */
function forgetDroppedFollowers(world: WorldState, p: Player): void {
  for (const f of world.allPlayers()) if (f.leaderDropped === p.id) f.leaderDropped = null;
}

/** Nobody counts as lost from `p` any more: `p` disbanded, died or logged off (the `heavy` route, net/partySignal.ts). */
function forgetLost(world: WorldState, p: Player): void {
  for (const f of world.allPlayers()) if (f.lostFrom === p.id) f.lostFrom = null;
}

/** LEAVE, or FOLLOW alone: the member's own choice, so it is not lost (the `heavy` route, net/partySignal.ts). */
function leaveByChoice(ctx: CommandContext, leader: Player): void {
  ctx.player.lostFrom = null;
  stopFollowing(partyIo(ctx), leader, ctx.player);
}

/** A leaving player's party cleanup (`_CLEANUP_WHEN_USER_LEAVES` / death): disband, then drop their own follow. */
export function leaveParty(io: PartyIo, p: Player): void {
  stopFollowing(io, p, null);
  const leader = p.leaderId !== null ? io.world.getPlayer(p.leaderId) : undefined;
  if (leader) stopFollowing({ ...io, tell: () => {} }, leader, p);
  p.leaderId = null;
  p.droppedFrom = null;
  p.lostFrom = null;
  forgetLost(io.world, p);
  p.leaderDropped = null;
  forgetDroppedFollowers(io.world, p);
  removeFromGroup(io.world, p);
}

type Target = { kind: "player"; p: Player } | { kind: "ambiguous"; names: string[] } | { kind: "monster" } | { kind: "none" };

/** `_FIND_ACTION_TARGET` mask bits the party callers pass (disasm push before each call). */
export const FIND_MONSTERS = 0x01;
export const FIND_PLAYERS = 0x02;
export const FIND_NOT_SELF = 0x80;
/** FOLLOW 0x83; INVITE 0x82, UNINVITE 0x82, DRAG 0x82. */
export const MASK_FOLLOW = FIND_MONSTERS | FIND_PLAYERS | FIND_NOT_SELF;
export const MASK_USER_ONLY = FIND_PLAYERS | FIND_NOT_SELF;

/**
 * `_FIND_ACTION_TARGET` over the actor's room, for the monster and player bits.
 * Monsters first: every pass of the whole text (the last word dropped after each, at most 50) counts each
 * matching monster and adds it to the option list; a first-pass exact name returns at once. Players next,
 * matched on the first word only (SKPWRD): a hidden player (+0x5ec) is skipped unless it is the actor (or the
 * actor sees hidden, 6e3&0x20 = ability 57: `player/seeHidden.ts`); an exact given name
 * returns at once (F-198), every other match is counted, added and becomes the result. Two or more matches set
 * 0x20 (the line list) unless the last match was a monster (`*param_7 != 2`), so several
 * monsters alone give the first. SYS-party/name-ambiguity.
 */
export function findTarget(ctx: CommandContext, text: string, mask: number): Target {
  let count = 0;
  let type: "monster" | "player" | null = null;
  let result: Player | null = null;
  const options: string[] = [];
  if (mask & FIND_MONSTERS) {
    const monsters = ctx.world.monstersInRoom(ctx.player.room);
    let t = text.trim();
    for (let pass = 0; pass < 50 && t; pass++) {
      for (const m of monsters) {
        if (!ljnsame(t, m.name)) continue;
        type = "monster";
        count++;
        if (pass === 0 && t.toLowerCase() === m.name.toLowerCase()) return { kind: "monster" };
        options.push(m.name);
      }
      const cut = t.lastIndexOf(" ");
      if (cut <= 0) break;
      t = t.slice(0, cut).trimEnd();
    }
  }
  if (mask & FIND_PLAYERS) {
    const here = roomKey(ctx.player.room);
    const word = text.trim().split(/\s+/)[0] ?? "";
    for (const p of ctx.world.playersInChannelOrder()) {
      if ((mask & FIND_NOT_SELF) && p.id === ctx.player.id) continue;
      if (p.hungUp || roomKey(p.room) !== here || !ljnsame(word, p.name)) continue;
      // `_FIND_ACTION_TARGET`: a hidden player is found by itself and by a holder of the see-hidden flag
      if (p.hidden && p.id !== ctx.player.id && !seesHidden(ctx.player, ctx.gameData)) continue;
      type = "player";
      count++;
      result = p;
      if (givenName(p).toLowerCase() === word.toLowerCase()) return { kind: "player", p };
      options.push(givenName(p));
    }
  }
  if (count > 1 && type === "player") return { kind: "ambiguous", names: options };
  if (type === "player") return { kind: "player", p: result! };
  if (type === "monster") return { kind: "monster" };
  return { kind: "none" };
}

const pronoun = (p: Player): string => (p.gender === 1 ? "her" : "him"); // 'F' her, 'M' him

/** INVITE (0x5c). */
export const inviteCommand: CommandHandler = {
  name: "invite",
  priority: 50,
  execute(ctx) {
    const word = ctx.args.trim();
    if (!word) return void ctx.send(`\x1b[1;31m${dllLine("11b8:15b6")}`);
    ctx.player.sneaking = false;
    ctx.player.hidden = false;
    if (inviteMember(ctx)) return; // INVITE MEMBER {name} with a gang (commands/gang.ts)
    const t = findTarget(ctx, word, MASK_USER_ONLY);
    if (t.kind === "ambiguous") return void ctx.send(ambiguityLines(t.names).join("\n")); // 0x20
    dropResidue(ctx); // after the ambiguity list (printed with the residue): `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs (raw: `invite` success and refusal read no residue, its ambiguity list does)
    // Mask 0x82 yields only a player or nothing, so a room monster or item is "not here" too.
    // margv[1] after rstrin: the whole rest of the line (live s243: a gangless `line Hwarorc` -> line)
    if (t.kind !== "player") return void ctx.send(dllLine("11b8:15d9", word)); // 15d9
    const target = t.p;
    // (168c) is unreachable: the lookup above skips self.
    // `_IS_USER_FORGOTTEN(target, me)` before the rank write: the typed word (1614).
    if (isUserForgotten(target, ctx.player)) return void ctx.send(dllLine("11b8:1614", word));
    ctx.player.partyRank = 1; // unconditional: the inviter is line
    if (addInvite(ctx.player, target)) {
      ctx.sendToPlayer(target.id, `\x1b[1m\x1b[34m${dllLine("11b8:172d", givenName(ctx.player), pronoun(ctx.player))}`); // 172d
    }
    ctx.send(`\x1b[1m\x1b[34m${dllLine("11b8:174f", givenName(target))}`); // 174f, even when the add failed
  },
};

/** FOLLOW (0x30); JOIN (0x2a) tail-calls it for a user name. */
export const followCommand: CommandHandler = {
  name: "follow",
  priority: 50,
  execute(ctx) {
    const word = ctx.args.trim();
    if (!word) {
      const leader = ctx.player.leaderId !== null ? ctx.world.getPlayer(ctx.player.leaderId) : undefined;
      if (leader) return void leaveByChoice(ctx, leader);
      return void ctx.send(dllLine("11b8:d1f")); // d1f
    }
    const t = findTarget(ctx, word, MASK_FOLLOW);
    // `_TERMINATE_MULTIPLE_MATCHES(0)` when the lookup set 0x20.
    if (t.kind === "ambiguous") return void ctx.send(ambiguityLines(t.names).join("\n"));
    dropResidue(ctx); // after the ambiguity list (printed with the residue): `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs (prf-residue census)
    // The FOLLOW mask is 0x83 (players, room monsters, not self: disasm), so an item name is "not found"
    // and is unreachable (live partyhangup.json, floor and carried).
    if (t.kind === "none") return void ctx.send(dllLine("11b8:691"));
    if (t.kind === "monster") return void ctx.send(dllLine("11b8:dd9")); // dd9 (vanilla text; no-finding: the DLL itself stops here)
    const target = t.p;
    // (db9) is unreachable: the lookup above skips self.
    const mine = slots(ctx.player);
    for (let i = 0; i < PARTY_SLOTS; i++) if (mine[i] !== target.id) mine[i] = NONE; // my own invitees are dropped
    if (!addJoin(ctx.world, target, ctx.player)) return void ctx.send(dllLine("11b8:d9d")); // d9d
    ctx.player.leaderId = target.id;
    ctx.player.droppedFrom = null; // a rejoin or a new party ends the `down` route (net/partySignal.ts)
    ctx.player.lostFrom = target.id; // however this follow ends, the `heavy` route goes to this leader
    ctx.player.leaderDropped = null; // and the `leader` route, to this player and from it
    forgetDroppedFollowers(ctx.world, ctx.player);
    ctx.send(`\x1b[0;37m${dllLine("11b8:d68", givenName(target))}`); // d68 (no period)
    ctx.sendToPlayer(target.id, `\x1b[0;37m${dllLine("11b8:d82", givenName(ctx.player))}`); // d82
  },
};

/** JOIN (0x2a, `_CMD_JOIN`): a channel number joins that broadcast channel; a user name goes to `_CMD_FOLLOW`; the gang form is `joinGangVerb` (commands/gang.ts). */
export const joinCommand: CommandHandler = {
  name: "join",
  priority: 50,
  execute(ctx) {
    if (!ctx.args.trim()) return void ctx.send(dllLine("11b8:e29")); // e29
    // The first argument 1..255 or "0" is the broadcast channel (`joinChannel`, SYS-chat/channel-join-leave); then JOIN GANG
    // {name} (`joinGang`, gangless); every other argument is FOLLOW's.
    if (joinChannel(ctx, ctx.args.trim().split(/\s+/)[0])) return;
    if (joinGangVerb(ctx)) return;
    return followCommand.execute(ctx);
  },
};

const rankNames = () => [dll("1160:2845"), dll("1160:282c"), dll("1160:2839")] as const; // read at use

/** `%-N.Ns`: pad and truncate. */
const fit = (s: string, n: number) => s.slice(0, n).padEnd(n);
/** `%3.3s` of `SPR("%d", pct)`: right-justified, truncated to 3. */
const pct3 = (n: number) => String(n).slice(0, 3).padStart(3);

/** One `_DISPLAY_PARTY` row's fields: what the PARTY command prints about a member, and all the `party` push carries. */
export interface PartyRowFields {
  name: string;
  className: string;
  /** Mana (`M`) or kai (`K`) percent; null when it is 0, where the row prints blanks. */
  mana: { kind: "M" | "K"; pct: number } | null;
  hpPct: number;
  poisoned: boolean;
  /** `R` resting, `M` meditating. */
  state: "R" | "M" | null;
  /** +0x69e: 0 mid, 1 front, 2 back. */
  rank: 0 | 1 | 2;
}

export function partyRowFields(gameData: CommandContext["gameData"], p: Player): PartyRowFields {
  const cls = gameData.classes.get(p.classId);
  const manaPct = p.maxSp !== 0 ? Math.trunc((100 * p.sp) / p.maxSp) : 0; // +0x5f7 / +0x5f5 (the engine's sp)
  return {
    name: p.name,
    className: cls?.name ?? "",
    mana: manaPct !== 0 ? { kind: cls?.castingType === CastingType.Kai ? "K" : "M", pct: manaPct } : null,
    hpPct: Math.trunc((100 * p.hp) / p.maxHp),
    poisoned: !!p.poison, // player+0xbe
    state: p.resting ? "R" : p.meditating ? "M" : null,
    rank: (p.partyRank ?? 0) as 0 | 1 | 2,
  };
}

function partyRow(ctx: CommandContext, p: Player): string {
  const f = partyRowFields(ctx.gameData, p);
  const head = `  ${labelledCell(f.name, p.bot, 30)} ${fit(`(${f.className})`, 12)}`;
  const mana = f.mana ? ` [${f.mana.kind}:${pct3(f.mana.pct)}%]` : "         ";
  return `${head}${mana} [H:${pct3(f.hpPct)}%]${f.poisoned ? "P" : " "}${f.state ?? " "}${rankNames()[f.rank]}`;
}

export type PartyMemberView = ((PartyRowFields & { invited: false }) | { name: string; className: string; invited: true }) & { bot?: true };

/**
 * SYS-platform-beta/client-group-panel: what PARTY would print now, as data, for the client's group panel. The same
 * walk as `partyCommand` (the leader line, then each online slot: a member row, or `[Invited]`), but it changes nothing:
 * the command's scrubs of offline slots, a gone leader and the rank happen when the player types PARTY, not here.
 */
export function partyView(
  world: WorldState,
  gameData: CommandContext["gameData"],
  me: Player,
): { following: string | null; members: PartyMemberView[]; rank: 0 | 1 | 2; poisoned: boolean } {
  const leader = me.leaderId !== null ? world.getPlayer(me.leaderId) : undefined;
  const members: PartyMemberView[] = [];
  for (let i = 0; i < PARTY_SLOTS; i++) {
    const m = online(world, me.partyMembers[i] ?? NONE);
    if (!m) continue;
    // An invitee's row is its name and class only (27cd).
    const bot = m.bot ? { bot: true as const } : {}; // ADR-0031 d3: the client's BOT badge
    if (inParty(me, m)) members.push({ ...partyRowFields(gameData, m), invited: false, ...bot });
    else members.push({ name: m.name, className: gameData.classes.get(m.classId)?.name ?? "", invited: true, ...bot });
  }
  // v15-party-verbs (R2): my own rank (+0x69e), for the client's Your Rank tick. PARTY prints my own row with it
  // (`partyRow(ctx, me)` once I'm in a party), so the push shows nothing the command wouldn't. Likewise my own poison flag
  // (party-own-card-poison-mark): the P on that row is `partyRowFields(me).poisoned`, player+0xbe.
  // Never `lostFrom` here: it would tell a leader knocked down from one who disbanded, and the game's words are the same for both.
  return { following: leader ? givenName(leader) : null, members, rank: (me.partyRank ?? 0) as 0 | 1 | 2, poisoned: !!me.poison };
}

/** PARTY (0x65), `_DISPLAY_PARTY`. With any argument the dispatcher returns 0 (speech). */
export const partyCommand: CommandHandler = {
  name: "party",
  priority: 50,
  execute(ctx): void | CommandOutcome {
    if (ctx.args.trim()) return { fallthrough: true };
    const me = ctx.player;
    const out: string[] = [];
    if (me.leaderId !== null) {
      const leader = ctx.world.getPlayer(me.leaderId);
      if (leader) out.push(`\x1b[1m\x1b[36m${dllLine("1160:2786", givenName(leader))}`);
      else me.leaderId = null;
    }
    let rows = 0;
    const header = () => {
      if (rows++ === 0) out.push(`\x1b[0;37m${dllLine("1160:279d")}`); // 279d
    };
    for (const m of liveSlots(ctx.world, me)) {
      header();
      if (inParty(me, m)) out.push(partyRow(ctx, m));
      // 's %-30.30s / %-12.12s: each argument is already that width, so the padding leaves it as is (a bot's cell
      // keeps its label inside the 30).
      else out.push(dllLine("1160:27cd", labelledCell(m.name, m.bot, 30), fit(`(${ctx.gameData.classes.get(m.classId)?.name ?? ""})`, 12)));
    }
    if (rows === 0) {
      out.push(`\x1b[1;31m${dllLine("1118:1bec")}`); // (twin)
      me.partyRank = 0;
    }
    out.push(partyRow(ctx, me));
    ctx.send(out.join("\n"));
  },
};

/** `_CHANGE_USER_RANK(me, rank)`: FRONTRANK 1, MIDRANK 0, BACKRANK 2. Any argument: speech. */
function rankCommand(name: string, rank: 0 | 1 | 2): CommandHandler {
  return {
    name,
    priority: 50,
    execute(ctx): void | CommandOutcome {
      if (ctx.args.trim()) return { fallthrough: true };
      const me = ctx.player;
      const members = liveSlots(ctx.world, me);
      if (members.length === 0) {
        me.partyRank = 0;
        return void ctx.send(dllLine("1118:1bec"));
      }
      const front = members.filter((m) => m.partyRank === 1).length;
      const back = members.filter((m) => m.partyRank === 2).length;
      const isLeader = me.leaderId === null;
      const mine = me.partyRank ?? 0;
      const ONLY_FRONT = dllLine("1118:1cae"); // 1cae
      let others: string;
      let self: string;
      if (rank === 1) {
        others = dllLine("1118:1c19", givenName(me));
        self = dllLine("1118:1c49"); // 1c49
      } else if (rank === 2) {
        if (isLeader) return void ctx.send(dllLine("1118:1c7b")); // 1c7b
        if (front === 0 && mine === 1) return void ctx.send(ONLY_FRONT);
        if (front < back) return void ctx.send(dllLine("1118:1ceb")); // 1ceb
        others = dllLine("1118:1d34", givenName(me));
        self = dllLine("1118:1d63"); // 1d63
      } else {
        if (front === 0 && mine === 1) return void ctx.send(ONLY_FRONT);
        if (back === 0 && mine === 2) return void ctx.send(dllLine("1118:1d94")); // 1d94
        if (isLeader) return void ctx.send(dllLine("1118:1dd0")); // 1dd0
        others = dllLine("1118:1e08", givenName(me));
        self = dllLine("1118:1e34"); // 1e34
      }
      me.partyRank = rank;
      // Whole party, wherever they stand, no prompt after (live: the line ends the others' stream).
      // The `_TELL_GROUP` is the first flush: every member reads the command's PRF residue (live rank raws).
      const io = partyIo(ctx);
      const r = takeResidue(ctx);
      for (const m of members) if (inParty(me, m)) io.tell(m.id, `${r}${others}`, false);
      ctx.send(self);
    },
  };
}

export const frontrankCommand = rankCommand("frontrank", 1);
export const midrankCommand = rankCommand("midrank", 0);
export const backrankCommand = rankCommand("backrank", 2);

/** UNINVITE (0x5d), party path. */
export const uninviteCommand: CommandHandler = {
  name: "uninvite",
  priority: 50,
  execute(ctx) {
    const SYNTAX = `\x1b[1;31m${dllLine("11b8:1773")}`;
    const word = ctx.args.trim();
    if (!word) return void ctx.send(SYNTAX);
    if (uninviteMember(ctx)) return; // UNINVITE MEMBER {name} with a gang (commands/gang.ts)
    let t = findTarget(ctx, word, MASK_USER_ONLY);
    if (t.kind === "ambiguous") return void ctx.send(ambiguityLines(t.names).join("\n")); // 0x20
    dropResidue(ctx); // after the ambiguity list (printed with the residue): `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs (prf-residue census)
    if (t.kind === "none") {
      // `_FIND_ANY_ACTION_TARGET`: any online player, anywhere, by channel. Its loop runs while the result
      // (channel, 0 = none) is 0, so a match on channel 0 is overwritten by the next match (SYS-party/name-ambiguity-residuals).
      const p = findAnyActionTarget(ctx, word).player;
      if (p) t = { kind: "player", p };
    }
    if (t.kind !== "player") return void ctx.send(SYNTAX);
    const target = t.p;
    if (target.id === ctx.player.id) return void ctx.send(dllLine("11b8:18eb")); // 18eb
    if (target.lostFrom === ctx.player.id) target.lostFrom = null; // removed: not lost (the `heavy` route)
    stopFollowing(partyIo(ctx), ctx.player, target);
    const s = slots(ctx.player);
    const i = s.indexOf(target.id);
    if (i >= 0) s[i] = NONE;
    if (s.every((x) => x === NONE)) ctx.player.partyRank = 0;
    ctx.send(`\x1b[0;31m${dllLine("11b8:197f", givenName(target))}`);
  },
};

/** LEAVE (0x38): stop following. Not following: the chat-channel leave (frozen Layer 8) or speech. */
export const leaveCommand: CommandHandler = {
  name: "leave",
  priority: 50,
  execute(ctx): void | CommandOutcome {
    const leader = ctx.player.leaderId !== null ? ctx.world.getPlayer(ctx.player.leaderId) : undefined;
    if (!ctx.args.trim() && leader) return void leaveByChoice(ctx, leader);
    if (leaveGangVerb(ctx)) return; // LEAVE GANG (commands/gang.ts)
    // the channel leave: no-finding: channel layer frozen (ADR-0001).
    return { fallthrough: true };
  },
};

/** SHARE (0x7a) -> `_SHARE_CURRENCY`. */
export const shareCommand: CommandHandler = {
  name: "share",
  priority: 50,
  execute(ctx): void | CommandOutcome {
    const argv = ctx.args.trim().split(/\s+/).filter(Boolean);
    if (argv.length < 2) return void ctx.send(dllLine("11b8:302a"));
    // "a visible act": cmd_share clears sneaking and hiding once margc >= 3, before the amount / currency tests
    // (driven valid-arg-clears.json H-share_*: `share 0 gold`, `share 5 zzz` clear too; `share` and `share 5` keep both)
    ctx.player.sneaking = false;
    ctx.player.hidden = false;
    const amount = atol(argv[0]);
    const coin = matchCoinWord(argv[1]);
    // A bad amount or currency, or a third word other than WITH: 3075 (live: `share 0 gold`, `... to room`).
    if (amount <= 0 || coin < 0 || (argv.length > 2 && argv[2].toLowerCase() !== "with")) {
      return void ctx.send(dllLine("11b8:3075")); // 3075
    }
    const roomMode = argv[3]?.toLowerCase() === "room"; // b8a
    const me = ctx.player;
    const field = COIN_KEYS[coin];
    const have = me[field];
    const take = Math.min(amount, have);
    if (take === 0) return void ctx.send(dllLine("1210:327"));
    me[field] -= take;
    // `_SHARE_CURRENCY` (payout 71767/71847): a member with SET RECEIVE OFF (6ed&8) is silently
    // left out of both the divisor and the payout, with no line to anyone; the sharer keeps the remainder.
    const sees = seesHidden(me, ctx.gameData); // `_SHARE_CURRENCY`: `5ec == 0 || 6e3 & 0x20`
    const eligible = (o: Player) => (!o.hidden || sees) && !o.refuseGifts;
    const recipients = roomMode
      ? ctx.world.playersInChannelOrder().filter((o) => o.id !== me.id && !o.hungUp && roomKey(o.room) === roomKey(me.room) && eligible(o))
      : liveSlots(ctx.world, me).filter((o) => inParty(me, o) && eligible(o));
    const count = 1 + recipients.length;
    const share = Math.trunc(take / count);
    me[field] += share + (take - share * count);
    const name = (n: number) => properCurrencyName(n, coin); // `_PROPER_CURRENCY_NAME`
    for (const r of recipients) {
      r[field] += share;
      ctx.send(dllLine("11e8:21ba", givenName(r), share, name(share)));
      ctx.sendToPlayer(r.id, dllLine("11e8:21cd", givenName(me), share, name(share))); // 35c
      for (const o of ctx.world.allPlayers()) {
        if (o.id === me.id || o.id === r.id || roomKey(o.room) !== roomKey(me.room)) continue;
        ctx.sendToPlayer(o.id, dllLine("11e8:2087", givenName(me), givenName(r))); // 36f
      }
      r.dirty = true;
      ctx.saveNow?.(r);
    }
    me.dirty = true;
    ctx.saveNow?.(me, true); // the receivers' rows and the giver's in one batch, on disk before this returns (save-writer-background)
  },
};

/**
 * DISBAND (0x75) -> `_CMD_DISBAND`. Only MARGC == 2 is a form. `party`
 * runs `_STOP_FOLLOWING(me, 0xffff)`: every follower hears, and the caller hears nothing
 * (nor does a caller nobody follows). `gang` is `disbandGang` (commands/gang.ts; without a gang it refuses).
 * Anything else gets the red syntax line (live aplusverbs.json).
 */
export const disbandCommand: CommandHandler = {
  name: "disband",
  priority: 10,
  execute(ctx): void | CommandOutcome {
    const argv = ctx.args.trim().split(/\s+/).filter(Boolean);
    const word = argv.length === 1 ? argv[0].toLowerCase() : "";
    if (word === "party") {
      forgetLost(ctx.world, ctx.player);
      return void stopFollowing(partyIo(ctx), ctx.player, null);
    }
    if (word === "gang") {
      const r = disbandGang(ctx); // commands/gang.ts
      return r === true ? undefined : r;
    }
    ctx.send(`\x1b[1;31m${dllLine("11b8:21c3")}`);
  },
};
