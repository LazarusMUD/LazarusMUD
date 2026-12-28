/**
 * SYS-platform-beta/v15-party-verbs (J1, owner s734): the invites waiting for this player, for the Party view's invite rows
 * with Join. The game keeps no list a player can read (an invite is one line to the invitee); the client
 * keeps the inviters seen since the last party change:
 * - an invite line adds its inviter (`GameState.invitesReceived` counts them, by lower-cased given name);
 * - joining anyone (`party.following` set) clears the list;
 * - an inviter gone from the online list is dropped (their invite went with them);
 * - a new connection starts empty (its counts start over, so a count that falls resets the list).
 * One list per character (`listFor`): every character open in the page feeds its own on each render, so one list for the page
 * let one character's render empty another's invites, or show them as its own (SYS-platform-beta/wrong-character-sweep).
 * Pure: `step` is fed the same GameState slices on every render and changes nothing unless one of them changed.
 */
import { givenName, type Party } from "@lazarus/automation/model/party";

export interface InvitesView {
  /** Whose invites these are (`GameState.characterName`; null before the game names it, when no invite can have come). */
  characterName: string | null;
  invitesReceived: Readonly<Record<string, number>>;
  party: Party | null;
  /** Who is online, as the `online` push lists them (empty until the first push: then nobody is dropped). */
  playersOnline: readonly { name: string }[];
}

export class InvitesWaiting {
  private seen: Readonly<Record<string, number>> = {};
  private waiting: string[] = [];
  private last: InvitesView | null = null;
  private names: string[] = [];

  /** The inviters waiting, as the online list spells their given names, oldest first. */
  step(v: InvitesView): string[] {
    const l = this.last;
    if (l && l.invitesReceived === v.invitesReceived && l.party === v.party && l.playersOnline === v.playersOnline) return this.names;
    this.last = v;
    const counts = v.invitesReceived;
    if (Object.entries(this.seen).some(([k, c]) => (counts[k] ?? 0) < c)) this.waiting = []; // a new connection
    for (const [k, c] of Object.entries(counts)) {
      if (c > (this.seen[k] ?? 0)) this.waiting = [...this.waiting.filter((w) => w !== k), k];
    }
    this.seen = counts;
    if (v.party?.following) this.waiting = [];
    const online = new Map(v.playersOnline.map((p) => [givenName(p.name).toLowerCase(), givenName(p.name)]));
    if (online.size > 0) this.waiting = this.waiting.filter((k) => online.has(k));
    const names = this.waiting.map((k) => online.get(k) ?? k.charAt(0).toUpperCase() + k.slice(1));
    if (names.length !== this.names.length || names.some((n, i) => n !== this.names[i])) this.names = names;
    return this.names;
  }
}

const lists = new Map<string, InvitesWaiting>();
function listFor(name: string | null): InvitesWaiting {
  const key = (name ?? "").toLowerCase();
  let list = lists.get(key);
  if (!list) lists.set(key, (list = new InvitesWaiting()));
  return list;
}
export const invitesWaiting = (v: InvitesView): string[] => listFor(v.characterName).step(v);
