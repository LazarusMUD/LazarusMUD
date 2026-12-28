import { useEffect, useRef, useSyncExternalStore } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { gameNow, gameSpeed } from "@lazarus/automation/model/gameClock";
import { hereList } from "@lazarus/automation/model/occupants";
import { ownerOf } from "../actions/layout.js";
import { bareName } from "@lazarus/automation/model/occupants";
import { givenName, type Party } from "@lazarus/automation/model/party";

/**
 * SYS-platform-beta/v15-help-target (owner pick s732 on the mockup page, option E): the Help Target is one
 * party member a player picks (a click on their party row, or Help Target on their verb ring in Here). A Spell key whose spell
 * can go on another player (`onUser`) casts on them: `c <spell> <name>`, the line the player could type. With none picked it
 * casts as before (on you). Away from the room the key dims, names who is missing, and sends nothing; it never casts on you.
 *
 * No flicker while following (owner condition): a follower's arrival reaches the client a few ms after the room frame
 * (measured s731: 2-8 ms), so the Help Target counts as away only once missing from Here for HELP_GRACE_MS (one game tick).
 * Until then the key stays as it was. A press in that window is held and sent when they arrive; if the window runs out it
 * is dropped and the key dims. Cleared when they leave the party (or the party is gone) and when this character logs off
 * (kept in memory only, per character). Everything here takes `now`: no ambient clock.
 */
// cap: budget one game tick (1 s): the s731 follow lag is 2-8 ms; a tick covers a busy server's frame spread with room to spare
export const HELP_GRACE_MS = 1000;

export interface HelpState {
  /** The given name, as PARTY and Here print it ("Brannoc"); null: no Help Target. */
  name: string | null;
  /** When they went missing from Here (game clock ms); null while here. */
  missingSince: number | null;
  /** A press made inside the window, sent when they arrive (before `until`) or dropped. */
  held: { line: string; until: number } | null;
}

export const NO_HELP: HelpState = { name: null, missingSince: null, held: null };

export type HelpWhere = "none" | "here" | "grace" | "away";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const inHere = (here: readonly string[], name: string) => here.some((p) => same(bareName(p), name));

/** Party members who can be a Help Target: joined (not invited), not the player. */
export function helpCandidates(party: Party | null | undefined, self: string): string[] {
  const me = givenName(self);
  return (party?.members ?? []).filter((m) => !m.invited && !same(givenName(m.name), me)).map((m) => givenName(m.name));
}

export function helpWhere(s: HelpState, now: number): HelpWhere {
  if (!s.name) return "none";
  if (s.missingSince === null) return "here";
  return now - s.missingSince < HELP_GRACE_MS ? "grace" : "away";
}

/** Picks a Help Target (one of `helpCandidates`); away at once if not in Here (no window: nothing was walking together). */
export function chooseHelp(name: string, here: readonly string[], now: number): HelpState {
  return { name, missingSince: inHere(here, name) ? null : now - HELP_GRACE_MS, held: null };
}

/**
 * A new Here list, party or clock reading. Returns the next state and a held line to send now (they arrived in time).
 * Leaving the party clears the Help Target (and drops a held press).
 */
export function observeHelp(s: HelpState, here: readonly string[], party: Party | null | undefined, self: string, now: number): { next: HelpState; send: string | null } {
  if (!s.name) return { next: s, send: null };
  if (!helpCandidates(party, self).some((n) => same(n, s.name!))) return { next: NO_HELP, send: null };
  if (inHere(here, s.name)) {
    const changed = s.missingSince !== null || s.held !== null;
    return { next: changed ? { ...s, missingSince: null, held: null } : s, send: s.held && now < s.held.until ? s.held.line : null };
  }
  const missingSince = s.missingSince ?? now;
  const held = s.held && now < s.held.until ? s.held : null;
  return { next: missingSince === s.missingSince && held === s.held ? s : { ...s, missingSince, held }, send: null };
}

/** A press of a key aimed at the Help Target: sent now (here), held (in the window), or nothing (away: the key is dimmed). */
export function pressHelp(s: HelpState, line: string, now: number): { next: HelpState; send: string | null } {
  const w = helpWhere(s, now);
  if (w === "grace") return { next: { ...s, held: { line, until: s.missingSince! + HELP_GRACE_MS } }, send: null };
  return { next: s, send: w === "away" ? null : line };
}

/** When the next change to `helpWhere` or a held press falls due (a timer re-reads then), or null. */
export function helpDueAt(s: HelpState): number | null {
  return s.name && s.missingSince !== null ? s.missingSince + HELP_GRACE_MS : null;
}

// The store: in memory, per character (lower-cased name), so logging off or reloading clears it.
const states = new Map<string, HelpState>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export const helpOf = (owner: string): HelpState => states.get(owner) ?? NO_HELP;
export function setHelp(owner: string, next: HelpState): void {
  if (helpOf(owner) === next) return;
  if (next.name) states.set(owner, next);
  else states.delete(owner);
  for (const fn of listeners) fn();
}
/** The clock passed a due time (the window ran out): a fresh copy, so readers re-read `helpWhere`. */
export function touchHelp(owner: string): void {
  const s = states.get(owner);
  if (s) setHelp(owner, { ...s });
}
export const useHelp = (owner: string): HelpState => useSyncExternalStore(subscribe, () => helpOf(owner), () => NO_HELP);

/**
 * Mounted once where the game state arrives (CharacterView): each Here list or party push is read against the Help Target
 * (a held press goes out when they arrive; leaving the party clears it), and a timer re-reads when the window runs out.
 */
export function useHelpWatch(state: GameState, send: (line: string) => void): void {
  const owner = ownerOf(state.characterName ?? "");
  const s = useHelp(owner);
  const stateRef = useRef(state);
  stateRef.current = state;
  const here = hereList(state).players;
  const hereKey = here.join("\u0000");
  useEffect(() => {
    const r = observeHelp(helpOf(owner), here, state.party, state.characterName ?? "", gameNow());
    setHelp(owner, r.next);
    // on a new Here list or party push only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, hereKey, state.party]);
  // Once per due time: re-read when the window runs out, even if it already has (a fast test clock can pass it before this runs).
  const touched = useRef<number | null>(null);
  useEffect(() => {
    const due = helpDueAt(s);
    if (due === null || touched.current === due) return;
    const t = setTimeout(() => {
      touched.current = due;
      const now = stateRef.current;
      const r = observeHelp(helpOf(owner), hereList(now).players, now.party, now.characterName ?? "", gameNow());
      setHelp(owner, r.next);
      touchHelp(owner);
    }, Math.max(0, (due - gameNow()) / gameSpeed()) + 5);
    return () => clearTimeout(t);
  }, [owner, s]);
}
