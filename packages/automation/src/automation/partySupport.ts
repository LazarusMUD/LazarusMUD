import { TypedLines } from "./typedLines.js";
import { givenName, type Party } from "../model/party.js";
import type { KnownSpell } from "../model/stream/game-state.js";
import { castVerb } from "./combat.js";
import type { DueReason } from "./reasons.js";
import { RefusedHeals } from "./refusedHeals.js";
import type { DroppedMembers } from "./droppedMembers.js";
import { askedTargets, CurePicker, memberCureSpell, type CureTarget } from "./partyCure.js";
import type { CureAsk, PartyAil, PartyTell } from "../model/partySignal.js";
import { healListSet, memberListHeal, memberListMark } from "./healList.js";
import { castsHeldBlindCures, curesMembersHeldBlind, curesMembersOn, DEFAULT_PROFILE, healKeepMana, healsMembersOn, type CombatProfile } from "./profile.js";

/**
 * SYS-platform-beta/client-party-support: heal and cure party members out of combat, from what PARTY shows (the `party` push:
 * H% and P, never absolute HP) and the spells' reach in the `self` push (`selfView.ts` `spellReach`: a user-target code names
 * the member, a party kind reaches the group). Only members in the room: the engine casts at no one elsewhere
 * (`castUserTarget.ts` 6edd). Instant spells only; lasting heals (regeneration) are the buffs row's (client-buffs).
 * In a fight (`fightHeal`, automation-healing-redesign, owner s619): heals below `partyFightHealBelow`, after your own; then
 * (automation-party-cure-in-fight, owner s647) a cure for a poisoned member when `partyCure` and `fightCure` are on.
 * Between fights a heal spends only the mana over the heal keep (`healKeepMana`); a fight heal and a cure ignore it.
 * With a heal list (automation-heal-list-one-limit, owner s736) the list is the one limit: a member is healed by the list's
 * first entry their own H% is under (in a fight its in-fight entries), and the party % fields are not read.
 */
export type SupportSettings = Partial<Pick<CombatProfile, "partyHealBelow" | "partyFightHealBelow" | "partyHeal" | "partyCure" | "fightCure" | "partyAid" | "healSpells" | "healKeep" | "cureHeldBlind" | "healList" | "healListSeeded" | "healListSeeded">>;

/**
 * automation-cures-beyond-poison-review (b), the party half (`partyCure.ts`): what the leader's pick and a curer's asks read.
 * Absent = the host doesn't carry it (no held/blind cures for members).
 */
export interface MemberCureView {
  /** This character's name. */
  self?: string;
  /** `GameState.partyAils` / `cureAsks` / `partyBuffs` (`frees`, `clearsSight`). */
  partyAils?: Readonly<Record<string, PartyAil>>;
  cureAsks?: Readonly<Record<string, CureAsk>>;
  partyBuffs?: Readonly<Record<string, { up?: readonly string[]; frees?: true; clearsSight?: true }>>;
}

/** The host's part of a member cure: the clock, and `HeavyMembers.heldHere` (members our move dropped held, here now). */
export interface CureClock {
  now: number;
  heldHere?: readonly string[];
}

export interface SupportView extends MemberCureView {
  party: Party | null;
  /** Every player in the room, as the room lists them. */
  roomPlayers: readonly string[];
  spells: readonly KnownSpell[];
  ma: number | null;
  /** The most mana (the heal keep is sized from it); absent = unknown. */
  maxMa?: number | null;
  kai?: boolean;
  /** No cast sent this round (`combat.ts` CastRound); absent = ready. */
  castReady?: boolean;
  /** `GameState.castRefused`: a heal or cure the game refused outright is not sent again (`RefusedHeals`). */
  castRefused?: number;
  /** The character's level: a changed one forgets the refused heals (`RefusedHeals`); absent = unknown. */
  level?: number;
  /** The room this character stands in (party-heal-sneaking-member: one room view per member and room); absent = unknown. */
  room?: string | null;
  /** Members who dropped and left the party list (`DroppedMembers`): healed too while down here (heal-knocked-out-member). */
  dropped?: Pick<DroppedMembers, "down" | "dropCount" | "displayName" | "gotUp" | "deepest">;
  /** Fizzle lines seen, by spell name (`GameState.castFails`): whether a heal at a downed member took. */
  castFails?: Readonly<Record<string, number>>;
}

/** Heals at one downed member off the party list, for one drop (`PartySupport.downHere`). */
interface DownHeals {
  count: number;
  /** Casts since one last took. */
  n: number;
  /** The least HP the casts that took can have given. */
  healed: number;
  /** The cast not yet judged: the mana and the fizzles as it went, and its spell's least heal. */
  sent: { ma: number; fails: number; min: number } | null;
}

/** No command: the cast waits for the next round. */
export interface SupportStep {
  command: string | null;
  note: string;
}

/** Casts at one member whose H% (or P) hasn't improved before it gives up on them (heals miss and fizzle). */
// cap: safety retry count (4 casts) at a member whose H% does not improve
const MAX_CASTS = 4;

/** party-heal-sneaking-member: a member still missing after a room view gets another one this long after, in the same room. */
// cap: safety re-look interval (30 s) for a hurt member the room view didn't list (hidden, or in another room)
export const LOOK_AGAIN_MS = 30_000;
/** Room views per member and room: a member who stays hidden (`hide`) gets no more until this character moves. */
// cap: safety look count (2) per member and room, so a hidden member is never probed on a loop
export const LOOKS_PER_ROOM = 2;
/** What a runner shows while it sends that room view. */
export const LOOK_NOTE = "looking for a party member";
/** What a runner shows while it sends the bare Enter after a kill (automation-ground-refresh-enter). */
export const KILL_ENTER_NOTE = "checking the ground after the kill";

const fizzles = (v: SupportView) => Object.values(v.castFails ?? {}).reduce((a, b) => a + b, 0);
const avg = (s: KnownSpell) => (s.healAmount ? (s.healAmount.min + s.healAmount.max) / 2 : 0);

/** One try fewer: the game refused the line. */
const less = (n: number): number => Math.max(0, n - 1);

export class PartySupport {
  /** Per member (lower-cased given name): casts since their H% last rose or their poison cleared, and the H% then. */
  private casts = new Map<string, { n: number; hp: number | null; poisoned: boolean }>();

  /** Set for one `next`: a cast went this round. */
  private waiting = false;

  /** The leader's pick of a curer for a held or blind member (`partyCure.ts`), and its `cure` asks not yet sent. */
  private picker = new CurePicker();
  private tells: PartyTell[] = [];
  /** Per "<member>:<ail>": held/blind casts at them since it was last asked for (gives up after MAX_CASTS, like heals). */
  private ailCasts = new Map<string, number>();
  /** party-heal-sneaking-member: per member (lower-cased given name), the room and time of its last room view; the one due. */
  private looked = new Map<string, { room: string | null; at: number; n: number }>();
  private lookDue = false;
  /** heal-knocked-out-member: per downed member off the party list (lower-cased given name). */
  private downs = new Map<string, DownHeals>();

  /** Both shared with the runner's `CombatLayer`. */
  constructor(private readonly heals: RefusedHeals = new RefusedHeals(), private readonly typed: TypedLines = new TypedLines()) {}

  /**
   * party-heal-sneaking-member (owner HIGH): a bare Enter (the brief room view, no room line:) when a member
   * this client would heal or cure is missing from the here list, else null; once. A member who sneaked in had no arrival
   * line, so the list (the engine's `occupants`, following only what the terminal announced) leaves them out until a room
   * view, which lists them (skips only a hidden player). The runner sends it as its step. Under a status line other
   * than FULL the empty line shows only the prompt, and no `look` stands in for it (owner s723, automation-ground-refresh-enter).
   */
  takeLook(): string | null {
    const due = this.lookDue;
    this.lookDue = false;
    return due ? "" : null;
  }

  /** The leader's `cure` asks from the last `next`/`fightHeal`, once. */
  takeTells(): PartyTell[] {
    const t = this.tells;
    this.tells = [];
    return t;
  }

  /** Between fights: cure, then heal a member under `partyHealBelow` with the mana over the heal keep. */
  next(s: SupportSettings, v: SupportView, at?: CureClock): SupportStep | null {
    return this.step(s, v, false, at);
  }

  /**
   * In a fight (automation-healing-redesign): heal a member here under `partyFightHealBelow` (0 = never), the round's one
   * cast after your own fight heal and AID; else cure a poisoned member (automation-party-cure-in-fight, owner s647: heals
   * first, a heal never waits for a cure). The heal keep is not held back (it is kept for fights).
   */
  fightHeal(s: SupportSettings, v: SupportView, at?: CureClock): SupportStep | null {
    return this.step(s, v, true, at);
  }

  /**
   * automation-silent-feature-sweep (b): why a member's heal or cure that is due isn't cast, for the run line (`careReasons`), one
   * line per cause (the most hurt member). Read only; the marks are `step`'s.
   */
  waits(s: SupportSettings, seen: SupportView, fight: boolean): DueReason[] {
    if (seen.ma === null) return [];
    const v = { ...seen, spells: seen.spells.filter((k) => !k.lasting && this.heals.allowed(k)) };
    const ma = seen.ma;
    const byList = healListSet(s);
    const below = !healsMembersOn(s) ? 0 : byList ? memberListMark(s, v.spells, fight)
      : fight ? s.partyFightHealBelow ?? DEFAULT_PROFILE.partyFightHealBelow : s.partyHealBelow ?? DEFAULT_PROFILE.partyHealBelow;
    const cures = curesMembersOn(s) && (!fight || (s.fightCure ?? DEFAULT_PROFILE.fightCure));
    const healMa = fight ? ma : ma - healKeepMana(s, v);
    const reach = (k: KnownSpell) => !!(k.onUser || k.onParty);
    const heals = (hp: number, most: number) => (byList ? !!memberListHeal(s, v.spells, hp, fight, most)
      : hp < below && v.spells.some((k) => k.healAmount && reach(k) && k.mana <= most));
    const curesWith = (most: number) => cures && v.spells.some((k) => k.cures && reach(k) && k.mana <= most);
    const here = new Set(v.roomPlayers.map((p) => p.toLowerCase()));
    const self = v.self ? givenName(v.self).toLowerCase() : null;
    const pool = v.kai ? "kai" : "mana";
    const out = new Map<string, DueReason>();
    const say = (cause: string, text: string) => { if (!out.has(cause)) out.set(cause, { key: `mate:${text}`, text }); };
    const members = (v.party?.members ?? []).filter((m) => !m.invited).sort((a, b) => (a.hpPct ?? 100) - (b.hpPct ?? 100));
    for (const m of members) {
      const who = givenName(m.name);
      const key = who.toLowerCase();
      const heal = m.hpPct !== null && heals(m.hpPct, Infinity);
      const cure = m.poisoned && curesWith(Infinity);
      if (!heal && !cure) continue;
      if (!here.has(key)) {
        if (self !== null && key !== self) say("unseen", `can't see ${who}`);
      } else if ((this.casts.get(key)?.n ?? 0) >= MAX_CASTS) say("given-up", `${heal ? "heals" : "cures"} don't help ${who}`);
      else if (heal && !heals(m.hpPct!, healMa)) say("mana", `no ${pool} to heal ${who}`);
      else if (!heal && !curesWith(ma)) say("mana", `no ${pool} to cure ${who}`);
    }
    for (const [key, d] of this.downs) if (below > 0 && d.n >= MAX_CASTS && v.dropped) say("given-up", `heals don't help ${v.dropped.displayName(key)}`);
    return [...out.values()];
  }

  private step(s: SupportSettings, seen: SupportView, fight: boolean, at?: CureClock): SupportStep | null {
    this.heals.settle(seen);
    const v = { ...seen, spells: seen.spells.filter((k) => this.heals.allowed(k)) };
    this.waiting = v.castReady === false;
    const party = v.party;
    const down = this.downHere(v);
    if (!party && down.length === 0) return null;
    if (v.ma === null) {
      // A leader with no mana casts nothing but still picks a curer and asks it (`CurePicker` tells; owner pick s686).
      this.ailTargets(s, v, fight, at);
      return null;
    }
    const here = new Set(v.roomPlayers.map((p) => p.toLowerCase()));
    const byList = healListSet(s);
    // automation-heal-list-one-limit: with a list, a member is due under the list's highest mark that reaches members.
    // U47 pick 3 F: Heal Party Members off, or Heal With Spells off, = no member heals.
    const healBelow = !healsMembersOn(s) ? 0 : byList
      ? memberListMark(s, v.spells, fight)
      : fight ? s.partyFightHealBelow ?? DEFAULT_PROFILE.partyFightHealBelow : s.partyHealBelow ?? DEFAULT_PROFILE.partyHealBelow;
    // member-cure-needs-heal-spells (owner s856): Heal With Spells off = no cures at members either.
    const cure = curesMembersOn(s) && (!fight || (s.fightCure ?? DEFAULT_PROFILE.fightCure));
    const ma = v.ma;
    const usable = (k: KnownSpell) => !k.lasting && k.mana <= ma;
    const healMa = fight ? ma : ma - healKeepMana(s, v);
    const healable = (k: KnownSpell) => !k.lasting && k.mana <= healMa;
    const verb = castVerb(v);

    const members = (party?.members ?? []).filter((m) => !m.invited && here.has(givenName(m.name).toLowerCase()));
    for (const m of members) this.track(m.name, m.hpPct, m.poisoned);
    const open = members.filter((m) => (this.casts.get(givenName(m.name).toLowerCase())?.n ?? 0) < MAX_CASTS);
    // One downed and listed again at H 0% by the leader's invite is healed as a downed one, by name.
    const standing = open.filter((m) => !down.includes(givenName(m.name).toLowerCase()));

    const cast = (k: KnownSpell, ...to: Parameters<PartySupport["cast"]>): SupportStep => {
      const out = this.cast(...to);
      if (out.command) this.heals.goes(k, v);
      return out;
    };
    const cureStep = (): SupportStep | null => {
      if (cure) {
        const poisoned = open.filter((m) => m.poisoned);
        if (poisoned.length > 0) {
          const group = v.spells.find((k) => k.cures && k.onParty && usable(k));
          const one = v.spells.find((k) => k.cures && k.onUser && usable(k));
          const who = givenName(poisoned[0].name);
          if (one && poisoned.length === 1) return cast(one, who, `${verb} ${one.short} ${who}`, `curing ${who}`);
          if (group) return cast(group, who, `${verb} ${group.short}`, `curing the party`, poisoned.map((m) => givenName(m.name)));
          if (one) return cast(one, who, `${verb} ${one.short} ${who}`, `curing ${who}`);
        }
      }
      return null;
    };
    const listStep = (): SupportStep | null => {
      const pick = (m: Party["members"][number]) => (m.hpPct === null ? undefined : memberListHeal(s, v.spells, m.hpPct, fight, healMa));
      const hurt = standing.filter((m) => pick(m)).sort((a, b) => (a.hpPct ?? 0) - (b.hpPct ?? 0));
      if (hurt.length === 0) return null;
      const k = pick(hurt[0])!;
      const who = givenName(hurt[0].name);
      if (k.onUser) return cast(k, who, `${verb} ${k.short} ${who}`, `healing ${who} (H ${hurt[0].hpPct}%)`);
      return cast(k, who, `${verb} ${k.short}`, `healing the party`, hurt.map((m) => givenName(m.name)));
    };
    const healStep = (): SupportStep | null => {
      if (healBelow <= 0) return null;
      if (byList) return listStep();
      if (healBelow > 0) {
        const hurt = standing.filter((m) => m.hpPct !== null && m.hpPct < healBelow).sort((a, b) => (a.hpPct ?? 0) - (b.hpPct ?? 0));
        if (hurt.length > 0) {
          const biggest = (list: KnownSpell[]) => list.sort((a, b) => avg(b) - avg(a))[0];
          const group = biggest(v.spells.filter((k) => k.healAmount && k.onParty && healable(k)));
          const one = biggest(v.spells.filter((k) => k.healAmount && k.onUser && healable(k)));
          const who = givenName(hurt[0].name);
          if (group && (hurt.length > 1 || !one)) return cast(group, who, `${verb} ${group.short}`, `healing the party`, hurt.map((m) => givenName(m.name)));
          if (one) return cast(one, who, `${verb} ${one.short} ${who}`, `healing ${who} (H ${hurt[0].hpPct}%)`);
        }
      }
      return null;
    };
    /**
     * SYS-platform-beta/heal-knocked-out-member: a member knocked out of the party list, by name only (the game's party heals pass
     * them over). Their H% isn't known: down is under every mark (H 0%). After the members still up: an aided one is in no danger.
     */
    const downStep = (): SupportStep | null => {
      if (healBelow <= 0) return null;
      const byName = v.spells.filter((k) => k.onUser && k.healAmount && healable(k));
      const k = byList ? memberListHeal(s, byName, 0, fight, healMa) : byName.sort((a, b) => avg(b) - avg(a))[0];
      const key = down.find((d) => this.mayHealDown(d, v));
      if (!k || key === undefined) return null;
      const who = v.dropped!.displayName(key);
      const note = `healing ${who} (down)`;
      if (this.waiting) return { command: null, note: `${note} next round` };
      const d = this.downs.get(key)!;
      d.n++;
      d.sent = { ma, fails: fizzles(v), min: k.healAmount!.min };
      this.heals.goes(k, v);
      const command = this.typed.typing(`${verb} ${k.short} ${who}`, () => {
        d.n = less(d.n);
        d.sent = null;
      });
      return { command, note };
    };
    // automation-cures-beyond-poison-review (b): free a held member, cure a blind one: the leader's own pick, or its ask to us.
    // The pick runs every step, so the leader's asks go out while it cures poison or heals.
    const ailT = this.ailTargets(s, v, fight, at);
    const ailStep = (): SupportStep | null => {
      for (const x of ailT) {
        const k = memberCureSpell(x.ail, v.spells, ma);
        const id = `${x.who.toLowerCase()}:${x.ail}`;
        const n = this.ailCasts.get(id) ?? 0;
        if (!k || n >= MAX_CASTS) continue;
        const what = x.ail === "held" ? `freeing ${x.who}` : `curing ${x.who}'s blindness`;
        if (this.waiting) return { command: null, note: `${what} next round` };
        this.ailCasts.set(id, n + 1);
        this.heals.goes(k, v);
        const command = this.typed.typing(k.onUser ? `${verb} ${k.short} ${x.who}` : `${verb} ${k.short}`, () => {
          this.ailCasts.set(id, less(this.ailCasts.get(id) ?? 0));
        });
        return { command, note: what };
      }
      return null;
    };
    // Between fights a cure comes first (poison stops rest); in a fight a heal does (owner s647). Held/blind after poison.
    const out = fight ? healStep() ?? downStep() ?? cureStep() ?? ailStep() : cureStep() ?? ailStep() ?? healStep() ?? downStep();
    // No cast this step: a member we would heal or cure but can't see here gets a room view (party-heal-sneaking-member).
    if (!out?.command && at && v.self) {
      const self = givenName(v.self).toLowerCase();
      const heals = healBelow > 0 && v.spells.some((k) => k.healAmount && !k.lasting && (k.onUser || k.onParty));
      // With a list, `healBelow` is its highest member mark: a missing member under it may be due a list heal.
      const cures = cure && v.spells.some((k) => k.cures && (k.onUser || k.onParty));
      const missing = (party?.members ?? []).filter((m) => {
        const key = givenName(m.name).toLowerCase();
        if (m.invited || key === self || here.has(key)) return false;
        return (heals && m.hpPct !== null && m.hpPct < healBelow) || (cures && m.poisoned);
      });
      const room = v.room ?? null;
      for (const m of missing) {
        const key = givenName(m.name).toLowerCase();
        const last = this.looked.get(key);
        const same = last !== undefined && last.room === room;
        if (same && (last.n >= LOOKS_PER_ROOM || at.now - last.at < LOOK_AGAIN_MS)) continue;
        this.looked.set(key, { room, at: at.now, n: same ? last.n + 1 : 1 });
        this.lookDue = true;
      }
    }
    return out;
  }

  /**
   * The held/blind members this client cures now: as the leader, its own pick (`CurePicker.mine`; its asks go to `tells`); as
   * a member, the leader's standing ask (`askedTargets`). Off ("Cure Held and Blind", or "Cure Party Members": U47 pick 2 D),
   * or in a fight without "Cure in Fights Too", none. Counts reset for a target no longer wanted.
   */
  private ailTargets(s: SupportSettings, v: SupportView, fight: boolean, at?: CureClock): CureTarget[] {
    const on = curesMembersHeldBlind(s) && (!fight || (s.fightCure ?? DEFAULT_PROFILE.fightCure));
    if (!at || !v.self || !on) {
      this.ailCasts.clear();
      return [];
    }
    const partyAils = v.partyAils ?? {};
    // member-cure-needs-heal-spells: with Heal With Spells off it casts no cure: as the leader it picks and asks another
    // curer (as with no mana), and as a member it doesn't report itself a curer nor answer an ask.
    const casts = castsHeldBlindCures(s);
    const picked = this.picker.next(true, { party: v.party, self: v.self, roomPlayers: v.roomPlayers, partyAils, partyBuffs: v.partyBuffs, heldHere: at.heldHere, spells: casts ? v.spells : [], ma: v.ma }, at.now);
    this.tells.push(...picked.tells);
    const asked = casts ? askedTargets({ party: v.party, roomPlayers: v.roomPlayers, cureAsks: v.cureAsks ?? {}, partyAils }, at.now) : [];
    const t = [...picked.mine, ...asked];
    const live = new Set(t.map((x) => `${x.who.toLowerCase()}:${x.ail}`));
    for (const id of [...this.ailCasts.keys()]) if (!live.has(id)) this.ailCasts.delete(id);
    return t;
  }

  /**
   * The members down here and off the party list (or on it at H 0% or below), with the last cast at each judged once its round is
   * over. With no H% to see rise, a cast took when mana went down and no fizzle line came (a refused cast costs no mana).
   */
  private downHere(v: SupportView): string[] {
    const up = new Set((v.party?.members ?? []).filter((m) => !m.invited && m.hpPct !== null && m.hpPct > 0).map((m) => givenName(m.name).toLowerCase()));
    const down = [...(v.dropped?.down() ?? [])].filter((k) => !up.has(k) && !v.dropped!.gotUp(k));
    for (const k of [...this.downs.keys()]) if (!down.includes(k)) this.downs.delete(k);
    for (const k of down) {
      const count = v.dropped!.dropCount(k);
      let d = this.downs.get(k);
      if (d?.count !== count) this.downs.set(k, (d = { count, n: 0, healed: 0, sent: null }));
      if (!d.sent || this.waiting) continue;
      if (v.castFails && v.ma !== null && v.ma < d.sent.ma && fizzles(v) === d.sent.fails) {
        d.healed += d.sent.min;
        // Without the server's death HP the total can't be bounded, so every cast counts against MAX_CASTS.
        if (v.dropped!.deepest !== null) d.n = 0;
      }
      d.sent = null;
    }
    return down;
  }

  /**
   * Casts go on until MAX_CASTS in a row didn't take, or until the heals must have brought them up from the lowest HP a live
   * character can have (the server's death HP): nothing tells a follower that a member who stays out of the party is up.
   */
  private mayHealDown(key: string, v: SupportView): boolean {
    const d = this.downs.get(key)!;
    const deepest = v.dropped!.deepest;
    return d.n < MAX_CASTS && (deepest === null || d.healed < -deepest);
  }

  /** A member's H% rising or poison clearing resets their count. */
  private track(name: string, hp: number | null, poisoned: boolean): void {
    const key = givenName(name).toLowerCase();
    const was = this.casts.get(key);
    if (!was || (hp !== null && was.hp !== null && hp > was.hp) || (was.poisoned && !poisoned)) {
      this.casts.set(key, { n: 0, hp, poisoned });
      return;
    }
    was.hp = hp;
    was.poisoned = poisoned;
  }

  private cast(who: string, command: string, note: string, also: string[] = [who]): SupportStep {
    if (this.waiting) return { command: null, note: `${note} next round` };
    const counted = also.map((name) => this.casts.get(name.toLowerCase())).filter((c) => c !== undefined);
    for (const c of counted) c.n++;
    return { command: this.typed.typing(command, () => counted.forEach((c) => (c.n = less(c.n)))), note };
  }
}

export interface AidView {
  party: Party | null;
  /** Every player in the room, as the room lists them (never this character). */
  roomPlayers: readonly string[];
  /** Members who dropped and left the party list (`DroppedMembers`): aided too, once per drop. */
  dropped?: Pick<DroppedMembers, "down" | "dropCount" | "displayName">;
}

/**
 * SYS-platform-beta/party-auto-aid-downed (owner s530/s531): AID a party member here who is down (PARTY's H% at 0 or below), in
 * a fight too (owner: "mid-fight too"): `cmd_aid` breaks no combat (engine `commands/aid.ts`), and an
 * unaided downed player loses 1 HP each slow tick until it dies (`world/playerTicks.ts` `bleedStep`); an aided one gains 1.
 * The game tells no one else that a player was aided, so each client aids a member once per time they go down, and not at
 * all once their H% has started to rise (someone else aided or healed them). A second aid is harmless: there is no refusal.
 * H% 0 can be a standing member at 1 HP of many: the game answers with the no-need line, once.
 */
export class PartyAid {
  /** Per member (lower-cased given name) while down: their lowest H% seen, and whether this client is done with them. */
  private down = new Map<string, { low: number; done: boolean }>();
  /** Per remembered dropped member: the drop count already aided (party-auto-aid-downed-leaves-party). */
  private aided = new Map<string, number>();

  constructor(private readonly typed: TypedLines = new TypedLines()) {}

  next(s: SupportSettings, v: AidView): SupportStep | null {
    const party = v.party;
    if (!(s.partyAid ?? DEFAULT_PROFILE.partyAid)) {
      this.down.clear();
      this.aided.clear();
      return null;
    }
    return this.listed(v, party) ?? this.dropped(v);
  }

  /**
   * A member who dropped leaves the game's group and every `party` push (`check_kill_user`): `DroppedMembers`
   * remembers them from the drop line, and each is aided once per drop while here. Whether they are here is `DroppedMembers`'
   * call (`down()` holds only members in this room), which in a room too dark to list players goes by the drop line itself:
   * `cmd_aid`'s lookup has no light check (engine `commands/aid.ts`), so the dark is no reason not to aid.
   */
  private dropped(v: AidView): SupportStep | null {
    for (const key of v.dropped?.down() ?? []) {
      const count = v.dropped!.dropCount(key);
      if (this.aided.get(key) === count) continue;
      this.aided.set(key, count);
      const who = v.dropped!.displayName(key);
      return { command: this.typed.typing(`aid ${who}`, () => this.aided.delete(key)), note: `aiding ${who} (down)` };
    }
    return null;
  }

  private listed(v: AidView, party: Party | null): SupportStep | null {
    if (!party) {
      this.down.clear();
      return null;
    }
    const here = new Set(v.roomPlayers.map((p) => p.toLowerCase()));
    let step: SupportStep | null = null;
    for (const m of party.members) {
      const key = givenName(m.name).toLowerCase();
      if (m.invited || typeof m.hpPct !== "number" || m.hpPct > 0) {
        this.down.delete(key);
        continue;
      }
      let d = this.down.get(key);
      if (!d) this.down.set(key, (d = { low: m.hpPct, done: false }));
      else if (m.hpPct > d.low) d.done = true;
      d.low = Math.min(d.low, m.hpPct);
      // `SYS-platform-beta/party-aid-invite-echo-double-aid`: the leader's `invite` re-lists a member still down at H 0%, after
      // `dropped` has aided them from the drop line. One drop, one aid: both paths go by the same drop count.
      const count = v.dropped?.dropCount(key) ?? 0;
      if (count > 0 && this.aided.get(key) === count) d.done = true;
      if (!step && !d.done && here.has(key)) {
        d.done = true;
        if (count > 0) this.aided.set(key, count);
        const who = givenName(m.name);
        const command = this.typed.typing(`aid ${who}`, () => {
          d.done = false;
          this.aided.delete(key);
        });
        step = { command, note: `aiding ${who} (down)` };
      }
    }
    return step;
  }
}
