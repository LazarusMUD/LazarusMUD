import type { CharacterList } from "../hooks/useGameConnection.js";
import { givenName, type Party } from "@lazarus/automation/model/party";
import type { QuitState } from "@lazarus/automation/model/stream/game-state";
import { gameLine } from "../copy/gameText.js";

/**
 * Companions (companions.md §3-§4, §8 client plan): several of the account's characters online in one window, each an
 * ordinary session on its own socket. These are the pure parts the shell, the views and the characters panel share.
 */

/** What one mounted character view reports up to the shell for its status card (only what its own session was shown). */
export interface CharacterStatus {
  name: string;
  hp: number;
  maxHp: number;
  ma: number | null;
  maxMa: number | null;
  poolLabel: string | null;
  room: string;
  inCombat: boolean;
  connected: boolean;
  /** The order it is running (travel, a loop, auto-combat, Come to Me), or null. */
  order: string | null;
  /** Its room key (`map:room`, the route finder's), or null before the first room. */
  roomId: string | null;
  /** The permadeath sheet is up (it died). */
  dead: boolean;
  /** The given name it follows (its party push), or null. */
  following: string | null;
  /** A party push has come on this view's socket; before it, `following` null means "not known yet", not "left". */
  partyKnown: boolean;
  /** Lower-cased given names of its party's joined members, and of those it has invited (its party push). */
  members: readonly string[];
  invited: readonly string[];
  /** Why its travel or loop stopped on its own ("Stopped: …"), while that stop is the latest word; else null. */
  stuck: string | null;
  /** Come to Me can't plan a route to the primary: why ("needs the crypt key"); else null. */
  cantReach: string | null;
  /** Its quit as its lines show it (`matchers.ts` quitLine): meditating, interrupted, refused; null before any. */
  quitting: QuitState | null;
  /** The meditation's beats so far (the terminal's dots). */
  quitBeats: number;
  /** It waits for a knocked-out member and will be logged out for inactivity soon (`inactiveAlert.ts`); absent = no. */
  inactive?: boolean;
}

/** What the shell can do to a mounted view that is not on screen. */
export interface CharacterHandle {
  /** Send a line as that character. */
  send(command: string): void;
  /** Quit as the player would type it: the view's runners stand down first (Leave, Leave all, Sign out). */
  leave(): void;
  /** Ask its socket for the account's list (the panel). */
  requestCharacters(): void;
  /** In the game, or on its own way back into it: a page reload now comes straight back here (client-reload-lands-in-list). */
  playing(): boolean;
  /** Give its command line the keyboard, on a computer (a phone keeps its on-screen keyboard shut), as when it comes on screen. */
  focus(): void;
}

/** One mounted character view. `slot` undefined = the server's first character (the picker had no list). */
export interface ViewEntry {
  key: number;
  slot?: number;
  /** Entered from the panel while another character played: auto-combat goes on as it arrives (§3.2). */
  alt: boolean;
  /** The player saw this character's offline card, so the entry carries `offlineAck` (ADR-0027 amended s353). */
  offlineAck?: boolean;
  /** Entered by a page reload, not by the player (SYS-platform-beta/client-reload-lands-in-list). */
  returning?: boolean;
}

/** Per-slot identity colours (§4 "Unmistakable identity"). Mid-tone, readable on the dark and light skins. */
const WHO_COLORS = ["#4aa8d8", "#d89a3a", "#5bb36a", "#d0607e", "#9a7ad6", "#3fb8a8"];
export function whoColor(slot: number | undefined): string {
  const i = slot === undefined || slot < 1 ? 0 : (slot - 1) % WHO_COLORS.length;
  return WHO_COLORS[i]!;
}

/** The running order's one-line label for the status card, travel first. */
export function orderLabel(
  travel: { running: boolean; target: string; note: string } | null | undefined,
  loop: { running: boolean; path: string; note: string } | null | undefined,
  auto: { on: boolean; note: string } | null | undefined,
): string | null {
  if (travel?.running) return `Travel: ${travel.target}${travel.note ? ` (${travel.note})` : ""}`;
  if (loop?.running) return `Loop: ${loop.path}${loop.note ? ` (${loop.note})` : ""}`;
  if (auto?.on) return `Auto-combat${auto.note ? `: ${auto.note}` : ""}`;
  return null;
}

/** The party fields of a status, from the party push (`party.ts`). */
export function partyFields(party: Party | null): Pick<CharacterStatus, "following" | "partyKnown" | "members" | "invited"> {
  const low = (n: string) => givenName(n).toLowerCase();
  return {
    following: party?.following ?? null,
    partyKnown: party !== null,
    members: (party?.members ?? []).filter((m) => !m.invited).map((m) => low(m.name)),
    invited: (party?.members ?? []).filter((m) => m.invited).map((m) => low(m.name)),
  };
}

/**
 * A travel or loop status note that means the run gave up on its own (an alert, §4 "stuck"). The player's own stops
 * ("Stopped: you typed …", "Stopped: you moved.") and a run replaced by the next one ("Stopped.") are not.
 */
export function stuckNote(status: { running: boolean; note: string } | null | undefined): string | null {
  if (!status || status.running) return null;
  const n = status.note;
  if (!n.startsWith("Stopped: ") || n.startsWith("Stopped: you typed") || n === "Stopped: you moved.") return null;
  return n.slice("Stopped: ".length);
}

/** Come to Me's reason from the planner's refusal ("No route: needs the crypt key." → "needs the crypt key"). */
export function reachReason(refusal: string): string {
  return refusal.replace(/^No route:\s*/, "").replace(/\.$/, "");
}

/** The Come to Me order's card label (§3.3). */
export function comeToLabel(primary: string, travel: { running: boolean; note: string } | null | undefined, cantReach: string | null): string {
  if (cantReach) return `Come to ${primary}: can't reach you: ${cantReach}`;
  if (travel?.running) return `Coming to ${primary}${travel.note ? ` (${travel.note})` : ""}`;
  if (travel?.note.startsWith("Done")) return `With ${primary}`;
  if (travel?.note.startsWith("Stopped: ") && travel.note !== "Stopped.") return `Come to ${primary}: ${travel.note}`;
  return `Coming to ${primary}`;
}

/** Group state between the primary and an alt, for the panel's Join group button (§3.4). */
export type JoinState = "grouped" | "join" | "apart";
export function joinState(primary: CharacterStatus | undefined, alt: CharacterStatus | undefined): JoinState {
  if (!primary || !alt || !primary.name || !alt.name) return "apart";
  const lead = givenName(primary.name).toLowerCase();
  const me = givenName(alt.name).toLowerCase();
  if (alt.following?.toLowerCase() === lead || primary.members.includes(me)) return "grouped";
  if (alt.roomId && alt.roomId === primary.roomId && !alt.dead && !primary.dead && alt.connected && primary.connected) return "join";
  return "apart";
}

export type Rank = "front" | "mid" | "back";
/**
 * The character joined a group between two statuses: a party push named a new leader (SYS-platform-beta/
 * party-join-sends-battle-row). Leaving a group resets its ranks to mid (engine `_REMOVE_FROM_GROUP`), so every join, from
 * the panel, typed or a death Rejoin, re-sends the character's own rank. A fresh socket's first push is not a join.
 */
export function joinedBetween(prev: CharacterStatus | undefined, next: CharacterStatus): boolean {
  return !!next.name && next.partyKnown && joinedLeader(prev?.partyKnown ? prev.following : undefined, next.following);
}

/** A new leader between two party pushes; `prev` undefined = no push seen yet (party-join-sends-battle-row). */
export function joinedLeader(prev: string | null | undefined, next: string | null): boolean {
  return prev !== undefined && !!next && next.toLowerCase() !== (prev ?? "").toLowerCase();
}
/** The game command that sets a rank (`commands/party.ts` FRONTRANK/MIDRANK/BACKRANK). */
export const rankCommand = (rank: Rank): string => `${rank}rank`;

export type AlertKind = "death" | "lowHp" | "stuck" | "separated" | "cantReach" | "quit" | "inactive";
export interface CompanionAlert {
  kind: AlertKind;
  text: string;
  /** `separated`: the leader it stopped following, so the alert can go once it follows that leader again. */
  leader?: string;
}
/** Below this share of max HP an unwatched character raises the low-HP alert (once per drop below it). */
export const LOW_HP = 1 / 3;
const isLow = (s: CharacterStatus): boolean => s.maxHp > 0 && s.hp / s.maxHp < LOW_HP;

/**
 * The alerts a character you aren't watching raises between two of its statuses (§4): death, low HP, a run that gave up, a follow that ended, Come to Me can't reach you. Only on the change, so each fires once.
 */
export function alertsBetween(prev: CharacterStatus | undefined, next: CharacterStatus): CompanionAlert[] {
  if (!prev || !next.name) return [];
  const out: CompanionAlert[] = [];
  const who = givenName(next.name);
  if (next.dead && !prev.dead) return [{ kind: "death", text: `${who} has died.` }];
  // Again at the mortal wound: a character already low when you looked away (switching answers its alert) would
  // otherwise fall to its death in silence (live pass s283, companions-lowhp-alert-missed).
  if (isLow(next) && next.connected && (!isLow(prev) || (next.hp < 1 && prev.hp >= 1))) out.push({ kind: "lowHp", text: lowHpText(next) });
  if (next.stuck && next.stuck !== prev.stuck) out.push({ kind: "stuck", text: `${who} stopped: ${next.stuck}` });
  // SYS-platform-beta/ws-resume-companion-false-separated: a fresh socket has no party push yet; only a push that drops the
  // leader means the character left.
  if (prev.following && !next.following && next.partyKnown && !next.dead) out.push({ kind: "separated", text: `${who} has stopped following ${prev.following}.`, leader: prev.following });
  if (next.cantReach && next.cantReach !== prev.cantReach) out.push({ kind: "cantReach", text: `${who} can't reach you: ${next.cantReach}.` });
  if ((next.quitting === "interrupted" || next.quitting === "refused") && next.quitting !== prev.quitting) out.push({ kind: "quit", text: `${who} ${quitStopped(next.quitting)}` });
  if (next.inactive && !prev.inactive) out.push({ kind: "inactive", text: `${who} will be logged out soon for inactivity.` });
  return out;
}

/** The low-HP alert's words for a status: its HP now, or the game's words for below 1 HP (role mortallyWounded) once it is. */
export function lowHpText(s: CharacterStatus): string {
  const who = givenName(s.name);
  return s.hp < 1 ? `${who} is ${gameLine("mortallyWounded", "bleeding out")} (${s.hp}/${s.maxHp}).` : `${who} is low on HP (${s.hp}/${s.maxHp}).`;
}

/**
 * Shown alerts kept current with their characters' statuses (live pass s281 saw "low on HP (8/30)" stay beside a later
 * mortal-wound refusal): a low-HP alert shows the HP now, and goes once its character is back over a third, has died
 * (the death alert says so) or is gone; a can't-reach alert goes once the order can reach again; a
 * stopped-following alert goes once it follows that same leader again (separated-alert-stays); an inactivity alert goes once a line is sent or the wait is over. Returns `alerts` itself when nothing changed.
 */
export function refreshAlerts<A extends CompanionAlert & { key: number }>(alerts: readonly A[], statuses: Readonly<Record<number, CharacterStatus>>): readonly A[] {
  let changed = false;
  const out: A[] = [];
  for (const a of alerts) {
    const s = statuses[a.key];
    // A can't-reach alert answers itself once the order can reach you again (or the character is gone).
    if (a.kind === "cantReach") { if (s?.cantReach) out.push(a); else changed = true; continue; }
    if (a.kind === "separated" && a.leader && s?.following?.toLowerCase() === a.leader.toLowerCase()) { changed = true; continue; }
    if (a.kind === "inactive") { if (s?.inactive) out.push(a); else changed = true; continue; }
    if (a.kind !== "lowHp") { out.push(a); continue; }
    if (!s || s.dead || !isLow(s)) { changed = true; continue; }
    const text = lowHpText(s);
    if (text !== a.text) { changed = true; out.push({ ...a, text }); } else out.push(a);
  }
  return changed ? out : alerts;
}

/** Two statuses equal for the card (the views report on every game-state change; the shell re-renders only on a change). */
export function sameStatus(a: CharacterStatus | undefined, b: CharacterStatus): boolean {
  if (!a) return false;
  return a.name === b.name && a.hp === b.hp && a.maxHp === b.maxHp && a.ma === b.ma && a.maxMa === b.maxMa &&
    a.poolLabel === b.poolLabel && a.room === b.room && a.inCombat === b.inCombat && a.connected === b.connected &&
    a.order === b.order && a.roomId === b.roomId && a.dead === b.dead && a.following === b.following && a.partyKnown === b.partyKnown &&
    a.members.join() === b.members.join() && a.invited.join() === b.invited.join() && a.stuck === b.stuck && a.cantReach === b.cantReach &&
    a.quitting === b.quitting && a.quitBeats === b.quitBeats && !!a.inactive === !!b.inactive;
}

/** The view showing `slot` (or, with no slot known, the one whose character has that name). */
export function viewFor(views: readonly ViewEntry[], statuses: Readonly<Record<number, CharacterStatus>>, slot: number, name?: string): ViewEntry | undefined {
  return views.find((v) => v.slot === slot) ??
    (name ? views.find((v) => v.slot === undefined && statuses[v.key]?.name.toLowerCase() === name.toLowerCase()) : undefined);
}

export type PanelAction = "switch" | "leave" | "enter";

export interface PanelRow {
  slot: number;
  name: string;
  detail: string;
  /** Mounted in this window. */
  view?: ViewEntry;
  active: boolean;
  /** In the game (here, on another device, or held in reconnect grace). */
  online: boolean;
  actions: PanelAction[];
  /** Why Enter is not offered, when it isn't. */
  note?: string;
}

/**
 * The characters panel's rows (§3.2): every named slot. A mounted character can be switched to (unless on screen) and
 * left; one online elsewhere (or held) can be entered, which re-attaches it; an offline one can be entered while fewer
 * than `onlineCap` are in the game. Without a cap from the server, one character at a time (CHARSONLINE 1).
 */
export function panelRows(list: CharacterList, views: readonly ViewEntry[], statuses: Readonly<Record<number, CharacterStatus>>, activeKey: number | null): PanelRow[] {
  const cap = list.onlineCap ?? 1;
  const named = list.characters.filter((c) => c.name);
  const onlineCount = named.filter((c) => c.online || viewFor(views, statuses, c.slot, c.name)).length;
  return named.map((c) => {
    const view = viewFor(views, statuses, c.slot, c.name);
    const active = !!view && view.key === activeKey;
    const online = !!c.online || !!view;
    const detail = [c.race, c.className, c.level !== undefined ? `level ${c.level}` : undefined].filter(Boolean).join(" ");
    const actions: PanelAction[] = [];
    let note: string | undefined;
    if (view) {
      if (!active) actions.push("switch");
      actions.push("leave");
    } else if (online || onlineCount < cap) {
      actions.push("enter");
    } else {
      note = `${onlineCount} of ${cap} in the realm`;
    }
    return { slot: c.slot, name: c.name!, detail, ...(view ? { view } : {}), active, online, actions, ...(note ? { note } : {}) };
  });
}

/** A phrase with its first letter upper case. */
function capitalized(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Why a quit did not go through, after the character's name. */
function quitStopped(q: "interrupted" | "refused"): string {
  return q === "interrupted" ? "could not leave: attacked while meditating." : `could not leave: ${gameLine("mortallyWounded", "bleeding out")}.`;
}

/** Where one character stands in a leave the shell started (SYS-platform-beta/companions-leave-all). */
export type LeaveState = "waiting" | "meditating" | "interrupted" | "refused" | "offline";
export interface LeaveRow {
  key: number;
  name: string;
  slot?: number;
  state: LeaveState;
  text: string;
}

/**
 * The rows of a leave in progress: each character still mounted that was asked to quit. `waiting` until its meditation
 * line arrives; `offline` when its socket is down (a quit can't reach the game). The meditation's text mirrors the
 * terminal's dots, which are the game's own countdown.
 */
export function leaveRows(keys: readonly number[], views: readonly ViewEntry[], statuses: Readonly<Record<number, CharacterStatus>>): LeaveRow[] {
  const rows: LeaveRow[] = [];
  for (const key of keys) {
    const view = views.find((v) => v.key === key);
    if (!view) continue;
    const s = statuses[key];
    const name = s?.name ? givenName(s.name) : "Your character";
    const slot = view.slot !== undefined ? { slot: view.slot } : {};
    let state: LeaveState;
    let text: string;
    if (s && !s.connected) [state, text] = ["offline", "Not connected. The game didn't get your quit."];
    else if (s?.quitting === "meditating") [state, text] = ["meditating", `Meditating ${".".repeat(1 + 3 * s.quitBeats)}`];
    else if (s?.quitting === "interrupted") [state, text] = ["interrupted", "Attacked while meditating."];
    else if (s?.quitting === "refused") [state, text] = ["refused", `${capitalized(gameLine("mortallyWounded", "bleeding out"))}: the game won't let it leave.`];
    else [state, text] = ["waiting", "Leaving…"];
    rows.push({ key, name, ...slot, state, text });
  }
  return rows;
}

/** Names for a leave question: "Ann", "Ann and Bob", "Ann, Bob and Cal". */
export function namesList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
