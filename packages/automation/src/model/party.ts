/**
 * The travel party: the engine's `party` push (SYS-platform-beta/client-group-panel), the rows PARTY prints. A member row has
 * the H% and M%/K% PARTY shows (never absolute numbers), P, R/M and rank; an invitee's row is its name and class only.
 */
export interface PartyMember {
  /** The full name PARTY prints ("Alda Oak"). */
  name: string;
  className: string;
  invited: boolean;
  hpPct: number | null;
  mana: { kind: "M" | "K"; pct: number } | null;
  poisoned: boolean;
  state: "R" | "M" | null;
  /** 0 mid, 1 front, 2 back. */
  rank: 0 | 1 | 2;
  /** A character the server plays (ADR-0031 d3); present only for bots. */
  bot?: true;
}

export interface Party {
  /** The given name of the player this one follows. */
  following: string | null;
  members: PartyMember[];
  /** My own rank (0 mid, 1 front, 2 back), from the push's `rank` (parseParty sets it, 0 when the server
   * doesn't send it); absent on a Party built by hand. */
  rank?: 0 | 1 | 2;
  /** My own poison flag, from the push's `poisoned` (false when the server doesn't send it): the P PARTY prints on my own
   * row (party-own-card-poison-mark); absent on a Party built by hand. */
  poisoned?: boolean;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A malformed message yields null: the client keeps the last good party rather than guess. */
export function parseParty(msg: { following?: unknown; members?: unknown; rank?: unknown; poisoned?: unknown }): Party | null {
  if (!Array.isArray(msg.members)) return null;
  const members: PartyMember[] = [];
  for (const m of msg.members as Record<string, unknown>[]) {
    if (!m || typeof m.name !== "string") return null;
    const mana = m.mana as { kind?: unknown; pct?: unknown } | null | undefined;
    const rank = m.rank === 1 || m.rank === 2 ? m.rank : 0;
    members.push({
      name: m.name,
      className: typeof m.className === "string" ? m.className : "",
      invited: m.invited === true,
      hpPct: m.invited === true ? null : num(m.hpPct),
      mana: mana && (mana.kind === "M" || mana.kind === "K") && num(mana.pct) !== null ? { kind: mana.kind, pct: mana.pct as number } : null,
      poisoned: m.poisoned === true,
      state: m.state === "R" || m.state === "M" ? m.state : null,
      rank,
      ...(m.bot === true ? { bot: true as const } : {}),
    });
  }
  const rank = msg.rank === 1 || msg.rank === 2 ? msg.rank : 0;
  return { following: typeof msg.following === "string" ? msg.following : null, members, rank, poisoned: msg.poisoned === true };
}

/** The first word of a name: how the room lists a player ("Alda"). */
export const givenName = (name: string): string => name.trim().split(/\s+/)[0] ?? "";

/**
 * Who a room spell spares and a runner travels with: the leader followed and everyone PARTY lists, invitees included (the
 * engine's `_IS_VALID_TARGET` group test, `castNoTarget.ts` `isValidTarget`: leader, followers, and the five slots). Lower-cased
 * given names. A follower PARTY doesn't list is left out, which only holds a room spell that would have spared them.
 */
export function partyNames(party: Party | null): Set<string> {
  const out = new Set<string>();
  if (!party) return out;
  if (party.following) out.add(party.following.toLowerCase());
  for (const m of party.members) out.add(givenName(m.name).toLowerCase());
  return out;
}

/** The players here that aren't in the party (`partyNames`), in the room's order. */
export function strangers(players: readonly string[], party: Party | null): string[] {
  const mine = partyNames(party);
  return players.filter((p) => !mine.has(p.toLowerCase()));
}

/** Whether the player is in a party: following someone, or anyone joined (invitees alone aren't a party). */
export function inParty(party: Party | null): boolean {
  return !!party && (party.following !== null || party.members.some((m) => !m.invited));
}

/** Whether the player leads a party: follows nobody, and at least one member has joined. */
export function leadsParty(party: Party | null): boolean {
  return !!party && party.following === null && party.members.some((m) => !m.invited);
}
