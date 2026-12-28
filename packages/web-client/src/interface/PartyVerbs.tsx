/**
 * SYS-platform-beta/v15-party-verbs + party-tab-no-menu (owner s847, the `card` pick; it replaces s734's one Party menu): the party's
 * own commands as plain controls on the Lazarus Party tab (modules/social.tsx `LazarusParty` places them). The Original keeps its panel.
 * Every control sends the game's own verb, so the game's replies and refusals print as typed:
 * - Your Rank (in a party): `frontrank` / `midrank` / `backrank`, never greyed; the pressed one is the push's own rank (`party.rank`).
 * - Disband Party (a leader: `disband party`) or Leave Party (a follower: `leave`; without a leader `leave` is speech). Asks once in place.
 * - Invite to Party: the players here outside the party, `invite <name>`; a crowd folds.
 * - Join (`join <name>`) on each invite waiting (invitesWaiting.ts); Cancel Invite (`uninvite <name>`) on an invitee's row.
 */
import { useEffect, useId, useRef, useState } from "react";
import { useEscapeLayer } from "../components/escapeLayer.js";
import { inParty, strangers, type Party } from "@lazarus/automation/model/party";
import { invitesWaiting, type InvitesView } from "./invitesWaiting.js";
import "./partyVerbs.css";

export const RANK_ITEMS = [
  { cmd: "frontrank", label: "Front", rank: 1 },
  { cmd: "midrank", label: "Middle", rank: 0 },
  { cmd: "backrank", label: "Back", rank: 2 },
] as const;

export interface PartyControls {
  /** Given names to invite, with the line each sends. */
  invite: { name: string; send: string }[];
  /** Your Rank: shown in a party only. */
  ranks: { label: string; send: string; ticked: boolean }[] | null;
  /** The way out: Disband Party for a leader, Leave Party for a follower; none outside a party. */
  end: { label: "Disband Party" | "Leave Party"; send: string } | null;
}

/** What this party and the players here (`hereList(state).players`) offer. A player whose own invite waits has Join, so no Invite too. */
export function partyControls(party: Party | null, here: readonly string[], waiting: readonly string[] = []): PartyControls {
  const joined = inParty(party);
  const asked = new Set(waiting.map((w) => w.toLowerCase()));
  const leader = joined && party!.following === null;
  return {
    invite: strangers(here, party).filter((n) => !asked.has(n.toLowerCase())).map((n) => ({ name: n, send: `invite ${n}` })),
    ranks: joined ? RANK_ITEMS.map((r) => ({ label: r.label, send: r.cmd, ticked: (party!.rank ?? 0) === r.rank })) : null,
    end: !joined ? null : leader ? { label: "Disband Party", send: "disband party" } : { label: "Leave Party", send: "leave" },
  };
}

/**
 * Whether the Party view shows. Original: in a party. Lazarus also shows it with only invitees of your own (so Cancel Invite
 * has a row) or an invite waiting (so Join does).
 */
export function partyShown(v: InvitesView, lazarus: boolean): boolean {
  // Fed on every call, in a party too: the list must see the join that clears it (U44 live run 1 kept a stale invite past
  // a join and Leave Party, so the view stayed open).
  const waiting = invitesWaiting(v);
  if (inParty(v.party)) return true;
  if (!lazarus) return false;
  return (v.party?.members.length ?? 0) > 0 || waiting.length > 0;
}

const Plus = () => (
  <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><path d="M5.5 1v9M1 5.5h9" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
);

/** Your Rank, one button each; the pressed one follows the push, not the press (the game may refuse). */
export function RankChoice({ ranks, send }: { ranks: NonNullable<PartyControls["ranks"]>; send(line: string): void }) {
  return (
    <div className="party-line-chips" role="group" aria-label="Your Rank">
      {ranks.map((r) => (
        <button key={r.send} type="button" className="vl-chip" aria-pressed={r.ticked} title={`Sends: ${r.send}`} onClick={() => send(r.send)}>{r.label}</button>
      ))}
    </div>
  );
}

/**
 * Leave Party / Disband Party. Asks once in place; Cancel takes the focus and stands last, so a double click (vellumParty.spec.ts)
 * or a held Enter never leaves the party. Give it a `key` of the line it sends: a party that changes hands stops asking.
 */
export function LeaveParty({ end, leader, send }: { end: NonNullable<PartyControls["end"]>; leader: string | null; send(line: string): void }) {
  const [asking, setAsking] = useState(false);
  const leave = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) cancel.current?.focus();
    else if (asked.current) leave.current?.focus();
    asked.current = asking;
  }, [asking]);
  useEscapeLayer(() => setAsking(false), { open: asking });
  if (!asking) return <button ref={leave} type="button" className="vl-stamp pv-leave" onClick={() => setAsking(true)}>{end.label}</button>;
  return (
    <div className="pv-ask" role="group" aria-label={end.label}>
      <span>{leader ? `Leave ${leader}'s party?` : "Break up the party?"}</span>
      <button type="button" className="vl-stamp on" title={`Sends: ${end.send}`} onClick={() => { send(end.send); setAsking(false); }}>{end.label}</button>
      <button ref={cancel} type="button" className="vl-stamp" onClick={() => setAsking(false)}>Cancel</button>
    </div>
  );
}

// cap: internal the names shown before a crowded room folds, about two lines on a computer and three on a phone
export const INVITE_NAMES = 8;

/** One button per player here outside the party. They stand under the members, and a crowd folds behind Show All. */
export function InvitePlayers({ invite, send }: { invite: PartyControls["invite"]; send(line: string): void }) {
  const [all, setAll] = useState(false);
  const head = useId();
  if (invite.length === 0) return null;
  const folds = invite.length > INVITE_NAMES + 1; // one more name takes no more room than the button that would show it
  return (
    <div className="pv-names" role="group" aria-labelledby={head}>
      <h4 id={head}>Invite to Party</h4>
      {(folds && !all ? invite.slice(0, INVITE_NAMES) : invite).map((i) => (
        <button key={i.name} type="button" className="vl-chip" aria-label={`Invite ${i.name}`} title={`Sends: ${i.send}`} onClick={() => send(i.send)}><Plus />{i.name}</button>
      ))}
      {folds && <button type="button" className="lz-bar-tool pv-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show Fewer" : `Show All ${invite.length}`}</button>}
    </div>
  );
}

/** J1: each invite waiting, with Join (`join <Name>`). */
export function InvitesWaitingRows({ names, send }: { names: readonly string[]; send(line: string): void }) {
  if (names.length === 0) return null;
  return (
    <div className="pv-invites">
      {names.map((n) => (
        <div key={n} className="pv-invite">
          <span><b>{n}</b> invited you</span>
          <button type="button" className="lz-bar-tool" title={`Sends: join ${n}`} onClick={() => send(`join ${n}`)}>Join</button>
        </div>
      ))}
    </div>
  );
}

/** X1: on a waiting invitee's row (`uninvite <name>`). */
export function CancelInvite({ name, send }: { name: string; send(line: string): void }) {
  return (
    <button type="button" className="lz-bar-tool pv-x" title={`Sends: uninvite ${name}`}
      onClick={() => send(`uninvite ${name}`)}>Cancel Invite</button>
  );
}
