import { TypedLines } from "./typedLines.js";
import type { GameState, KnownSpell } from "../model/stream/game-state.js";
import { givenName, type Party } from "../model/party.js";
import { castVerb } from "./combat.js";
import { tellOf, type PartyTell } from "../model/partySignal.js";
import { healKeepMana, type BuffRule, type CombatProfile } from "./profile.js";

/**
 * Buffs kept up (`SYS-platform-beta/client-buffs`, design `mmud/docs/ideas/automation-party-requests-2026-10-24.md` C1, trace
 * T5): the profile's list, each cast on yourself (`c <spell>`, `_CAST_NO_TARGET`) between fights. A buff is down at the start
 * of a run, after its wear-off line (the spell's ability-115 message, which the `self` push carries as `wearOff`), and once its
 * `every` seconds have passed; a cast that prints the fizzle line leaves it down. Everything here is a
 * line a player could type or read. Runners ask it only with nothing hostile here and no recovery due.
 *
 * SYS-platform-beta/buff-recast-while-active (owner s510): with the `self` push's `upLines` (the lines `st` prints for the
 * active spells, ability 115's third line, one per slot), a buff on yourself follows what `st` shows instead: a run started
 * with its line showing counts it up (no cast), and it is down once its line is gone. Spells can share both lines (song of
 * might and song of force: line 3 / line 1), so the lines are counted: with N rules
 * up behind one line and fewer than N copies showing, the ones cast longest ago are down, so one song ending recasts that
 * song alone (a stat song cast while still up only prints the fizzle line, castNoTarget.ts addCastSpellToUser refresh 0). A
 * line from a spell no rule names (an item's, a party member's cast on you) counts the same: `st` can't tell them apart.
 * buff-keeper-shared-line-names: the server names the spell behind each line (`upSpells`, a report's `named`), and then each rule
 * counts its own spell's copies only. Without names (an older engine) the lines are counted as above.
 * Without `upLines` (an older engine) the wear-off line rule above holds.
 *
 * `target: "members"` (`SYS-platform-beta/client-buffs-party`): the buff goes on each party member in the room, `c <spell>
 * <name>`, for a spell whose reach names a player (`onUser`, `selfView.ts` spellReach), between fights only. A member's
 * wear-off line prints to them, not to the caster. SYS-platform-beta/party-buff-reports: a member's client reports the lines
 * its own `st` shows (`partyBuffs`), and a buff on it follows them (`memberMarks`, the `lineMarks` count against its lines);
 * for a member that never reported, or a spell with no `st` line, the buff is down at the start of a run and every `every`
 * seconds after a cast that took (0 = once a run). A member who leaves the room and comes back keeps their time. A
 * party-reach spell is the self rule's: `c <spell>` already reaches the group.
 *
 * `buffsMode` (automation-buffs-toggle): Off casts no buff, Between fights none in a fight. `buffManaBelow`
 * (automation-spell-mana-priority): every buff waits while mana is under that % of the most (`lowMana`). Light rules keep both.
 *
 * `kind: "light"` (`SYS-platform-beta/client-illumination-buffs`, owner s315): cast on yourself only after the game prints a new too-dark line (the very-dark and pitch-black forms; `GameState.tooDark`), and only while the light is down
 * (no cast that took since its wear-off line). Race vision and a party member's light are already in that line, so the rule is
 * the same for every character. Never for (a status) or (too bright), and no recast on a
 * wear-off alone: the next too-dark line brings it back. A refusal seen before the run started is not acted on.
 *
 * SYS-platform-beta/automation-light-late-recast (owner s431): a light rule is answered at once, in a fight too (`lightNow`,
 * which the runners ask before attacking): the cast ends autocombat (cmd_cast), so the runner
 * attacks again after it, as after a fight heal. Only while the room you stand in is still too dark (`GameState.roomDark`: a
 * room shown with its name clears it; a too-dark line from `look <dir>` never sets it), so a line from a room left behind is
 * never answered in a lit one. A cast of the spell you type yourself (`GameState.castsTyped`) counts as the light going up,
 * unless it fizzles.
 *
 * SYS-platform-beta/automation-light-party-ask (owner s431, "ask the party"): a member whose room is too dark and who has no
 * light rule it can cast now tells the party `light` on the party channel, ADR-0032 (`askLight`), once per too-dark line: a
 * too-dark room shows nobody, so the room's list can't say who is there. A member's light lights the room for everyone in it
 * (get_light_level sums every player's light), so a caster answers a `light` signal from a party member while its light
 * is down: when its own room is too dark, or when it can see (race vision) and the asker is listed in its room. In a lit room
 * the asker isn't seen in, it does nothing. The server sends a signal only to the sender's current party, and only members' are heard.
 */

/**
 * SYS-platform-beta/automation-buffs-exclude-debuffs (s643): a spell the Buffs card offers to keep up. Lasting, starts no
 * fight, not a light (that is its own rule), and `c <spell>` alone reaches the caster (`selfCast`, engine `spellAim`: target
 * kinds 1/2/5/6/10/11/13). Slow, confusion, flash, stinking cloud and the like last but go on a foe (kinds 4/8/12), so they
 * were offered and failed on the caster. An older engine (no `selfCast`) keeps the old offer.
 */
export function isBuffCandidate(b: KnownSpell): boolean {
  return !!b.lasting && b.attack === null && !b.lights && b.selfCast !== false;
}

/**
 * SYS-platform-beta/automation-buffs-others-only-spells (owner s645): a lasting non-attack spell that goes on another player only
 * (benediction, target kind 0: `selfCast` false, `onUser`, not `onMonster`) is offered for the party, never on the caster. A foe
 * spell (kinds 4/8/12) takes a monster (`onMonster`) or no player, so it stays out. An older engine (no `onMonster`) keeps
 * the old offer: a spell that reaches the caster and names a player.
 */
export function isMemberBuffCandidate(b: KnownSpell): boolean {
  return !!b.lasting && b.attack === null && !b.lights && !!b.onUser && !b.harmful && (b.selfCast !== false || b.onMonster === false);
}

/**
 * The Add list of the Buffs card (SYS-platform-beta/automation-buffs-self-and-party-same-spell, owner s645): a spell is listed
 * per (spell, target), so one already kept up on yourself can still be added for the party, and the reverse; never two rules
 * of one spell and target.
 */
export function buffOffers(book: readonly KnownSpell[], rules: readonly BuffRule[]): { self: KnownSpell[]; members: KnownSpell[] } {
  const listed = (short: string, members: boolean) =>
    rules.some((r) => r.kind !== "light" && (r.target === "members") === members && r.spell.toLowerCase() === short.toLowerCase());
  return {
    self: book.filter((b) => isBuffCandidate(b) && !listed(b.short, false)),
    members: book.filter((b) => isMemberBuffCandidate(b) && !listed(b.short, true)),
  };
}

export interface BuffView {
  /** Resting now: a While Resting rule short of mana is named only then (`waits`). */
  resting?: boolean;
  spells: readonly KnownSpell[];
  ma: number | null;
  maxMa?: number | null;
  kai?: boolean;
  /** Wear-off lines seen, by lower-cased short name (`GameState.wornOff`). */
  wornOff?: Readonly<Record<string, number>>;
  /** The lines `st` prints for the active spells (`GameState.upLines`); null/absent = not pushed (an older engine). */
  upLines?: readonly string[] | null;
  /** The server's name for each of `upLines`, in the same order (`GameState.upSpells`); null/absent = the lines alone. */
  upSpells?: GameState["upSpells"];
  /** Fizzled casts seen, by lower-cased spell name (`GameState.castFails`). */
  castFails?: Readonly<Record<string, number>>;
  /** The already-cast-this-round lines (with the cast-a-spell word) seen (`GameState.castLocks`). */
  castLocks?: number;
  /** lines seen, with or without the too-powerful lead (`GameState.castRefused`). */
  castRefused?: number;
  /** No cast sent this round (`combat.ts` CastRound); absent = ready. */
  castReady?: boolean;
  /** Too-dark refusals seen (`GameState.tooDark`), for light rules. */
  tooDark?: number;
  /** The room you stand in printed the too-dark line and no named room since (`GameState.roomDark`); absent = not known. */
  roomDark?: boolean;
  /** Casts the player sent, by the lower-cased word after `c`/`cast`/`invo` (`GameState.castsTyped`): automation's own too. */
  castsTyped?: Readonly<Record<string, number>>;
  /** `light` signals heard, by lower-cased sender (`GameState.lightCalls`): a party member asks for light. */
  lightCalls?: Readonly<Record<string, number>>;
  /** For member buffs: the party (the `party` push) and every player in the room, as the room lists them. */
  party?: Party | null;
  roomPlayers?: readonly string[];
  /** Members' party-channel `buffs` reports (`GameState.partyBuffs`, party-buff-reports), by lower-cased given name. */
  partyBuffs?: Readonly<Record<string, { up: readonly string[]; at: number; named?: readonly string[]; frees?: true; clearsSight?: true }>>;
}

/** `healSpells`/`healKeep`: buffs and lights leave the heal keep (`healKeepMana`, automation-healing-redesign). */
export type BuffSettings = Partial<Pick<CombatProfile, "buffs" | "healSpells" | "healKeep" | "buffManaBelow" | "buffsMode">> & {
  /**
   * SYS-platform-beta/stat-train-buff-wait (owner s510): a stat train is due, so a spell that alters stats (`altersStats`)
   * is not cast: `train stats` is refused while one is up (engine commands/train.ts).
   */
  holdStatBuffs?: boolean;
};

/** Fizzles in a row before a buff is left alone for a while. */
// cap: safety retry count (3 fizzles) before a buff is left alone
const MAX_FAILS = 3;
// cap: safety wait before retrying a buff
const RETRY_MS = 60_000;
/** Fizzles in a row that swap a shared-line guess (`seededSharer`): a real fizzle twice running is rare, "already up" is every time. */
const SWAP_FAILS = 2;

/** A kept buff that goes down this soon after another kept spell's cast took was ended by it (`BuffKeeper.ended`). */
// cap: engineering the cast's answer, the server's next status push and a member's report
const ENDS_WATCH_MS = 5_000;

interface BuffState {
  /** When the last cast that took was sent; null = down. */
  upAt: number | null;
  /** Light rules: the too-dark lines already answered (or seen while the light was up). */
  darkSeen: number;
  /** Light rules: the typed casts of this spell already counted (`castsTyped`), and a counted hand cast's fizzle mark. */
  typedSeen: number;
  hand: { at: number; fails: number } | null;
  /** Light rules: `light` asks already counted, by sender (those before the run included). */
  callsSeen: Record<string, number>;
  wornSeen: number;
  /**
   * Light rules (runner-light-fade-in-room): the light wore off in a room the game had shown too dark (`roomDark`, no named room
   * since), so that room's spent too-dark line is answered again; cleared by a cast that takes or once the room is not known dark.
   */
  relight?: boolean;
  /** Down because `every` ran out: `upLines` never counts it up again until a cast takes. */
  timedOut?: boolean;
  /** Up only because its `st` line showed (`lineMarks`), not by a cast of its own: a guess when spells share the line. */
  seeded?: boolean;
  fails: number;
  retryAt: number;
}

/** `BuffKeeper.lightRule`: a light rule's state for the runner's dark hold (runner-dark-light-retry). */
export interface LightRuleState {
  short: string;
  /** The spell's name, for a sentence ("starlight"); `short` is what is typed. */
  name: string;
  up: boolean;
  manaShort: boolean;
}

export class BuffKeeper {
  /** `typed`: shared with the runner's `CombatLayer`. */
  constructor(private readonly typed: TypedLines = new TypedLines()) {}

  private readonly state = new Map<string, BuffState>();
  /**
   * Short names the game refused (: the class's magery, the level or the alignment gate
   * user_can_use_spell): never sent again by this keeper (autocombat-cast-refused-prev).
   */
  private readonly refused = new Set<string>();
  /** The cast awaiting its answer: the next call sees whether it fizzled. */
  private sent: {
    key: string; short: string; name: string; at: number; failsBefore: number; locksBefore: number; refusedBefore: number; dark?: number;
  } | null = null;
  /** The last buff cast and the other kept buffs up on its target then (state keys): one that goes down at once was ended by it. */
  private cast: { key: string; short: string; at: number; up: ReadonlySet<string> } | null = null;
  /**
   * SYS-platform-beta/buff-keeper-mutual-enders: by spell, the kept spells its own cast was seen to end this run. Learned only from
   * what the game showed after a cast, never from a list. Such a cast only ends the other one, it does not land itself (engine
   * castNoTarget.ts, the 122 / 153 pre-pass), so one that ends another is cast before it (`enderFirst`); two that each end the
   * other, or a longer ring, can never all be up, and are held apart (`ringed`).
   */
  private readonly ends = new Map<string, Set<string>>();
  /** The light rule whose cast this keeper sent last: its own `castsTyped` count is not a hand cast. */
  private lastOwn: string | null = null;
  /** `askLight`: the too-dark lines already asked about (-1 = not started: lines before the run are never asked about). */
  private askedDark = -1;

  /**
   * The cast to send now and what the runner shows (no command: it waits for the next round), or null. `selfOnly`: in a fight
   * (`combat.ts` fightBuff) member buffs wait for the fight to end.
   * `atRest` (SYS-platform-beta/automation-rest-time-heal-spells, owner s750 picks b and d): the runner is about to send `rest`, so
   * only the While Resting rules (`when: "rest"`) are cast, the others never; without it those rules are never cast. A cast
   * drops the caster's rest (engine castNoTarget.ts), so they go out before the `rest`, never during it.
   */
  next(s: BuffSettings, v: BuffView, now: number, selfOnly = false, atRest = false): { command: string | null; note: string } | null {
    this.settle(v);
    for (const [short, upAt] of this.lineMarks(s, v, now)) {
      const st = this.of(short, v.wornOff?.[short] ?? 0);
      if (upAt === null) this.ended(short, now);
      st.upAt = upAt;
      st.seeded = upAt !== null;
      if (upAt === null) {
        st.fails = 0;
        st.retryAt = 0;
      }
    }
    const reserve = healKeepMana(s, v);
    const low = lowMana(s, v);
    const restSkip = atRest ? this.restSkips(s, v) : null;
    const ringed = this.ringed(s);
    for (const b of s.buffs ?? []) {
      const short = b.spell.trim().toLowerCase();
      const spell = v.spells.find((k) => k.short.toLowerCase() === short);
      if (!spell || this.refused.has(short)) continue;
      if (s.holdStatBuffs && spell.altersStats) continue;
      if ((b.when === "rest") !== atRest || restSkip?.has(b)) continue;
      // A timed rule on yourself whose spell lights is a Light rule too (light-timed-buff-migration): a run the settings page
      // hasn't migrated yet (the offline worker) never recasts it on a timer in a lit room.
      if (isLightRule(b, spell)) {
        // In a fight too (automation-light-late-recast): seeing the room is worth the round.
        const cast = this.light(short, spell, v, now, reserve);
        if (cast) return cast;
        continue;
      }
      // automation-buffs-toggle: Off casts none; Between fights none in a fight (a light rule above is not a buff here).
      if (s.buffsMode === "off" || (s.buffsMode === "between" && selfOnly)) continue;
      const members = b.target === "members";
      if (members && (selfOnly || !spell.onUser)) continue;
      // automation-buffs-exclude-debuffs: a spell that goes on a foe (slow, flash...) can't be kept up on yourself.
      if (!members && spell.selfCast === false) continue;
      const apart = ringed.has(b);
      for (const who of members ? this.membersHere(v) : [null]) {
        const key = who === null ? short : `${short}@${who.toLowerCase()}`;
        const st = this.of(key, who === null ? (v.wornOff?.[short] ?? 0) : 0);
        const reported = who !== null && reportedLine(v, who, spell);
        if (reported) {
          const mark = this.memberMarks(s, v, who, now).get(key);
          if (mark !== undefined) {
            if (mark === null) this.ended(key, now);
            st.upAt = mark;
            if (mark === null) {
              st.fails = 0;
              st.retryAt = 0;
            }
          }
        }
        if (who === null) {
          const worn = v.wornOff?.[short] ?? 0;
          if (worn > st.wornSeen) {
            st.wornSeen = worn;
            // With `upLines` the line count already said which one ended (lineMarks).
            if (!byLines(v, spell)) {
              // Two that share the wear-off line can't be told apart here, so nothing is learned from it.
              const by = v.spells.find((k) => k.short.toLowerCase() === this.cast?.short);
              if (by && by.wearOff !== spell.wearOff) this.ended(key, now, !byLines(v, by));
              st.upAt = null;
              st.fails = 0;
              st.retryAt = 0;
            }
          }
        }
        // A member who reports follows its own wear-off; `every` is the fallback for one who doesn't (party-buff-reports).
        if (!reported && st.upAt !== null && b.every > 0 && now - st.upAt >= b.every * 1000) {
          st.upAt = null;
          st.timedOut = true;
        }
        if (apart || st.upAt !== null || now < st.retryAt) continue;
        if (v.ma === null || v.ma - spell.mana < reserve || low) continue;
        if (this.enderFirst(s, v, b, ringed, who, reserve, now)) continue;
        const label = `${who === null ? spell.short : `${spell.short} on ${who}`}${atRest ? " before resting" : ""}`;
        if (v.castReady === false) return { command: null, note: `buffing (${label}) next round` };
        this.sent = {
          key, short, name: spell.name.toLowerCase(), at: now, failsBefore: v.castFails?.[spell.name.toLowerCase()] ?? 0,
          locksBefore: v.castLocks ?? 0, refusedBefore: v.castRefused ?? 0,
        };
        this.cast = { key, short, at: now, up: this.upWith(key) };
        return { command: this.goes(`${castVerb(v)} ${spell.short}${who === null ? "" : ` ${who}`}`), note: `buffing (${label})` };
      }
    }
    return null;
  }

  /** The cast just noted (`sent`) goes; refused before it was read, it neither took nor ended another buff. */
  private goes(line: string): string {
    const sent = this.sent;
    return this.typed.typing(line, () => {
      if (this.sent === sent) this.sent = this.cast = null;
    });
  }

  /** The other buffs up on `key`'s target (yourself, or the same member). */
  private upWith(key: string): Set<string> {
    const on = (k: string) => k.split("@")[1] ?? "";
    return new Set([...this.state].filter(([k, st]) => k !== key && !k.startsWith("light:") && st.upAt !== null && on(k) === on(key)).map(([k]) => k));
  }

  /** Buff `key` is found down: just after another kept spell's cast, with this one up at that cast, the cast ended it. */
  private ended(key: string, now: number, unseen = false): void {
    const c = this.cast;
    if (!c || !c.up.has(key) || now - c.at > ENDS_WATCH_MS) return;
    const short = key.split("@")[0];
    if (short === c.short) return;
    this.ends.set(c.short, (this.ends.get(c.short) ?? new Set()).add(short));
    // That cast did not land. One with an `st` line is read from it; one without (`unseen`) is down by this.
    if (unseen) this.of(c.key, 0).upAt = null;
  }

  /** A kept buff that ends `b` is down too and can be cast now: it goes first, or its cast would end `b` again. */
  private enderFirst(s: BuffSettings, v: BuffView, b: BuffRule, ringed: ReadonlyMap<BuffRule, string>, who: string | null, reserve: number, now: number): boolean {
    const short = b.spell.trim().toLowerCase();
    return (s.buffs ?? []).some((x) => {
      const xs = x.spell.trim().toLowerCase();
      if (xs === short || !this.ends.get(xs)?.has(short) || ringed.has(x) || x.kind === "light" || x.target !== b.target || x.when !== b.when || this.refused.has(xs)) return false;
      const spell = v.spells.find((k) => k.short.toLowerCase() === xs);
      const st = this.state.get(who === null ? xs : `${xs}@${who.toLowerCase()}`);
      return !!spell && !(s.holdStatBuffs && spell.altersStats) && st?.upAt === null && now >= st.retryAt && v.ma !== null && v.ma - spell.mana >= reserve;
    });
  }

  /**
   * buff-keeper-mutual-enders (owner s834): the rules left uncast because they and a rule listed before them end each other, and
   * which one that is. Two that only end one way can both be up (`enderFirst`), so they stay.
   */
  private ringed(s: BuffSettings): Map<BuffRule, string> {
    const out = new Map<BuffRule, string>();
    if (this.ends.size === 0) return out;
    const reaches = (from: string, to: string, kept: ReadonlySet<string>, seen = new Set<string>()): boolean =>
      [...(this.ends.get(from) ?? [])].some((n) => n === to || (kept.has(n) && !seen.has(n) && reaches(n, to, kept, seen.add(n))));
    for (const members of [false, true]) {
      const kept = new Set<string>();
      for (const b of s.buffs ?? []) {
        if ((b.target === "members") !== members || b.kind === "light") continue;
        const short = b.spell.trim().toLowerCase();
        const by = kept.has(short) ? undefined : [...kept].find((k) => this.ends.get(k)?.has(short) && reaches(short, k, kept));
        if (by === undefined) kept.add(short);
        else out.set(b, by);
      }
    }
    return out;
  }

  /**
   * SYS-platform-beta/buff-skip-visible (owner s479: on the running chip and the Buffs card): the buffs that are down and
   * that `next` passes over now, and why. Read only: no state changes. Light rules wait for a too-dark room, and a member
   * buff waits for the fight to end and for members in the room; neither is listed (both are what the card says they do).
   */
  waits(s: BuffSettings, v: BuffView, now: number): BuffWait[] {
    if (s.buffsMode === "off") return [];
    const reserve = healKeepMana(s, v);
    const low = lowMana(s, v);
    const marks = this.lineMarks(s, v, now);
    const ringed = this.ringed(s);
    const out: BuffWait[] = [];
    for (const b of s.buffs ?? []) {
      const short = b.spell.trim().toLowerCase();
      const spell = v.spells.find((k) => k.short.toLowerCase() === short);
      if (!spell || isLightRule(b, spell)) continue;
      // A While Resting rule is cast only as a rest starts (automation-rest-time-heal-spells): it waits only in one, or once refused.
      if (b.when === "rest" && !v.resting && !this.refused.has(short)) continue;
      const members = b.target === "members";
      const base = { spell: spell.short, ...(members ? { members: true as const } : {}) };
      if (this.refused.has(short)) {
        out.push({ ...base, why: "refused" });
        continue;
      }
      const by = ringed.get(b);
      if (by !== undefined) {
        out.push({ ...base, why: "ended", by });
        continue;
      }
      if (s.holdStatBuffs && spell.altersStats) {
        out.push({ ...base, why: "train" });
        continue;
      }
      if (members && !spell.onUser) {
        out.push({ ...base, why: "self-only" });
        continue;
      }
      if (!members && spell.selfCast === false) {
        out.push({ ...base, why: "foe" });
        continue;
      }
      const keys = members ? this.membersHere(v).map((who) => ({ who, key: `${short}@${who.toLowerCase()}` })) : [{ who: null, key: short }];
      let down = false;
      for (const { who, key } of keys) {
        const st = this.state.get(key);
        const reported = who !== null && reportedLine(v, who, spell);
        const mark = who === null ? marks.get(short) : reported ? this.memberMarks(s, v, who, now).get(key) : undefined;
        if (mark !== undefined) {
          if (mark === null) down = true;
          continue;
        }
        if (who === null && st && !byLines(v, spell) && (v.wornOff?.[short] ?? 0) > st.wornSeen) {
          down = true;
          continue;
        }
        if (st && st.upAt !== null && (reported || !(b.every > 0 && now - st.upAt >= b.every * 1000))) continue;
        if (st && now < st.retryAt) {
          out.push({ ...base, why: "fizzled", ...(who ? { who } : {}), retryIn: Math.ceil((st.retryAt - now) / 1000) });
          continue;
        }
        down = true;
      }
      // automation-spell-mana-priority: below the buffs' mark first (it holds every buff), then short for this one.
      if (down && low) out.push({ ...base, why: "low-mana", pct: s.buffManaBelow ?? 0, kai: v.kai === true });
      else if (down && v.ma !== null && v.ma - spell.mana < reserve) {
        out.push({ ...base, why: "mana", need: spell.mana, have: Math.max(0, Math.floor(v.ma - reserve)), reserve: reserve > 0, kai: v.kai === true });
      }
    }
    return out;
  }

  /**
   * Only the light rules (automation-light-late-recast): the runners ask this before attacking, so a too-dark room is lit at
   * once, mid-fight too. Same answer as `next` gives for a light rule.
   */
  lightNow(s: BuffSettings, v: BuffView, now: number): { command: string | null; note: string } | null {
    this.settle(v);
    const reserve = healKeepMana(s, v);
    for (const b of s.buffs ?? []) {
      const short = b.spell.trim().toLowerCase();
      const spell = v.spells.find((k) => k.short.toLowerCase() === short);
      if (!spell || this.refused.has(short) || !isLightRule(b, spell)) continue;
      const cast = this.light(short, spell, v, now, reserve);
      if (cast) return cast;
    }
    return null;
  }

  /**
   * SYS-platform-beta/runner-dark-light-retry: the first light rule the keeper would cast, read only (no state changes), for the
   * runner's dark hold (`darkHold`): whether its light is up (a cast that took since its wear-off), and whether the mana is short
   * of a cast (its cost over the heal reserve). Null: no light rule this character can cast.
   */
  lightRule(s: BuffSettings, v: BuffView): LightRuleState | null {
    const reserve = healKeepMana(s, v);
    for (const b of s.buffs ?? []) {
      const short = b.spell.trim().toLowerCase();
      const spell = v.spells.find((k) => k.short.toLowerCase() === short);
      if (!spell || this.refused.has(short) || !isLightRule(b, spell)) continue;
      const st = this.state.get(`light:${short}`);
      const worn = v.wornOff?.[short] ?? 0;
      const up = !!st && st.upAt !== null && worn <= st.wornSeen;
      return { short: spell.short, name: spell.name.toLowerCase(), up, manaShort: v.ma === null || v.ma - spell.mana < reserve };
    }
    return null;
  }

  /**
   * automation-silent-feature-sweep (b): why a room too dark to see in isn't lit, for the run line; null when it is lit, or there is
   * no light rule. `mana`: say a shortage of mana too (Travel and paths say it as their note).
   */
  lightWait(s: BuffSettings, v: BuffView, mana: boolean): string | null {
    if (v.roomDark !== true || s.buffsMode === "off") return null;
    const rule = this.lightRule(s, v);
    if (rule) return mana && !rule.up && rule.manaShort ? `too dark: no ${v.kai ? "kai" : "mana"} for ${rule.short}` : null;
    for (const b of s.buffs ?? []) {
      const spell = v.spells.find((k) => k.short.toLowerCase() === b.spell.trim().toLowerCase());
      if (spell && isLightRule(b, spell) && this.refused.has(spell.short.toLowerCase())) return `can't cast ${spell.name}`;
    }
    return null;
  }

  /** A light rule: a new too-dark line in the room you stand in, with the light down and the mana there. */
  private light(short: string, spell: KnownSpell, v: BuffView, now: number, reserve: number): { command: string | null; note: string } | null {
    const dark = v.tooDark ?? 0;
    const key = `light:${short}`;
    const st = this.of(key, v.wornOff?.[short] ?? 0, dark, typedCasts(v.castsTyped, spell), v.lightCalls);
    const worn = v.wornOff?.[short] ?? 0;
    if (worn > st.wornSeen) {
      st.wornSeen = worn;
      st.upAt = null;
      st.fails = 0;
      st.retryAt = 0;
      st.hand = null;
      // SYS-platform-beta/runner-light-fade-in-room (main s669): faded in a room the game showed too dark, and no named room
      // since: dark again by what the game said, so cast here. Never in a room shown lit or never shown dark (the s431 bug).
      st.relight = v.roomDark === true;
    }
    if (v.roomDark !== true) st.relight = false;
    // A cast you typed yourself (a hand cast, not one this keeper sent) puts the light up; its fizzle takes it down again.
    const typed = typedCasts(v.castsTyped, spell);
    const fails = v.castFails?.[spell.name.toLowerCase()] ?? 0;
    if (typed > st.typedSeen) {
      const own = this.sent?.key === key || this.lastOwn === key;
      st.typedSeen = typed;
      this.lastOwn = null;
      if (!own) {
        st.upAt = now;
        st.hand = { at: now, fails };
        st.darkSeen = dark;
      }
    }
    if (st.hand && st.upAt === st.hand.at && fails > st.hand.fails) {
      st.upAt = null;
      st.hand = null;
    }
    const asked = this.newAsks(st, v);
    if (dark <= st.darkSeen && !asked && !st.relight) return null;
    if (v.roomDark === false && !asked) {
      // A too-dark line from a room since left (or looked into): never answered in a lit room.
      st.darkSeen = dark;
      return null;
    }
    if (st.upAt !== null) {
      st.darkSeen = dark;
      st.relight = false;
      return null;
    }
    if (now < st.retryAt) return null;
    if (v.ma === null || v.ma - spell.mana < reserve) return null;
    if (v.castReady === false) return { command: null, note: `lighting the room (${spell.short}) next round` };
    this.sent = {
      key, short, name: spell.name.toLowerCase(), at: now, failsBefore: v.castFails?.[spell.name.toLowerCase()] ?? 0,
      locksBefore: v.castLocks ?? 0, refusedBefore: v.castRefused ?? 0, dark,
    };
    this.lastOwn = key;
    return { command: this.goes(`${castVerb(v)} ${spell.short}`), note: `lighting the room (${spell.short})` };
  }

  /**
   * A new `light` ask from a party member (automation-light-party-ask): heard when this room is too dark (a dark room shows
   * nobody, so no occupant check), or when the asker is listed here (a caster who can see, race vision). Every sender's count
   * is taken as seen, so an ask from outside the party, or one this caster couldn't answer, is never answered later.
   */
  private newAsks(st: BuffState, v: BuffView): boolean {
    const party = new Set(this.partyMembers(v).map((m) => m.toLowerCase()));
    const here = new Set((v.roomPlayers ?? []).map((p) => p.toLowerCase()));
    let fresh = false;
    for (const [who, n] of Object.entries(v.lightCalls ?? {})) {
      if (n > (st.callsSeen[who] ?? 0) && party.has(who) && (v.roomDark === true || here.has(who))) fresh = true;
      st.callsSeen[who] = n;
    }
    return fresh;
  }

  /**
   * The `light` ask to send now (automation-light-party-ask), or null: the room you stand in printed a new too-dark line,
   * no carried light is still to be lit here (`lampFirst`, automation-carried-light),
   * no light rule of yours can light it now (none, unknown, refused, or short of mana), and you have party members. One ask
   * per too-dark line, to the whole party (a too-dark room shows nobody); a member who can't light it doesn't answer.
   */
  askLight(s: BuffSettings, v: BuffView, lampFirst = false): PartyTell | null {
    const dark = v.tooDark ?? 0;
    if (this.askedDark < 0) this.askedDark = dark;
    // automation-carried-light: a carried light not yet lit here goes first; this line is asked about once it is (not consumed).
    if (dark <= this.askedDark || v.roomDark !== true || lampFirst) return null;
    const reserve = healKeepMana(s, v);
    const canLight = (s.buffs ?? []).some((b) => {
      const short = b.spell.trim().toLowerCase();
      const spell = v.spells.find((k) => k.short.toLowerCase() === short);
      return !!spell && !this.refused.has(short) && isLightRule(b, spell) && v.ma !== null && v.ma - spell.mana >= reserve;
    });
    const members = this.partyMembers(v);
    if (canLight || members.length === 0) return null;
    this.askedDark = dark;
    return tellOf(null, "light");
  }

  /** Party members (not invited), by given name, as PARTY lists them: the list never holds yourself. */
  private partyMembers(v: BuffView): string[] {
    return (v.party?.members ?? []).filter((m) => !m.invited).map((m) => givenName(m.name));
  }

  /**
   * Owner s750 pick d: the While Resting rules not cast at this rest. With a party member here (you and 2+ resting) a rule whose
   * spell reaches the party (`onParty`) covers everyone, so the one-player rules wait while one of those is listed; alone, a
   * one-player rule on yourself is the stronger one, so the party rules wait while one is listed. With only one kind listed,
   * it is cast either way. Light rules are never cast at a rest.
   */
  private restSkips(s: BuffSettings, v: BuffView): Set<BuffRule> {
    const rules = (s.buffs ?? []).filter((b) => b.when === "rest" && b.kind !== "light");
    const spellOf = (b: BuffRule) => v.spells.find((k) => k.short.toLowerCase() === b.spell.trim().toLowerCase());
    const usable = rules.filter((b) => {
      const k = spellOf(b);
      return !!k && !this.refused.has(k.short.toLowerCase()) && (b.target === "members" ? !!k.onUser : k.selfCast !== false);
    });
    const reachesParty = (b: BuffRule) => b.target !== "members" && spellOf(b)?.onParty === true;
    const party = this.membersHere(v).length > 0;
    const skip = new Set<BuffRule>();
    if (party && usable.some(reachesParty)) for (const b of usable) if (!reachesParty(b)) skip.add(b);
    if (!party && usable.some((b) => b.target !== "members" && !reachesParty(b))) for (const b of usable) if (reachesParty(b)) skip.add(b);
    return skip;
  }

  /** Party members (not invited) in the room, by given name: the room's list never holds yourself. */
  private membersHere(v: BuffView): string[] {
    const here = new Set((v.roomPlayers ?? []).map((p) => p.toLowerCase()));
    return this.partyMembers(v).filter((m) => here.has(m.toLowerCase()));
  }

  /**
   * buff-recast-while-active: what `upLines` changes, by short name (an up-since time, or null = down), read only. Per `st`
   * line, the self rules behind it that are up now (newest cast first) beyond the copies showing are down; with more copies
   * showing than rules up, rules not cast yet this run (none timed out by `every`) count up from now, in the profile's order.
   */
  private lineMarks(s: BuffSettings, v: BuffView, now: number): Map<string, number | null> {
    const out = new Map<string, number | null>();
    if (!v.upLines) return out;
    const copies = linesUp(v.upLines, v.upSpells?.map((u) => u.name));
    const groups = new Map<string, { short: string; every: number }[]>();
    for (const b of s.buffs ?? []) {
      if (b.target === "members") continue;
      const short = b.spell.trim().toLowerCase();
      const spell = v.spells.find((k) => k.short.toLowerCase() === short);
      // A foe spell in a saved list is never cast on you, so a line up is never its (automation-caster-preset-foe-spells).
      if (!spell?.upLine || spell.selfCast === false || this.refused.has(short) || isLightRule(b, spell)) continue;
      const behind = copies.key(spell);
      const rules = groups.get(behind) ?? [];
      if (!rules.some((r) => r.short === short)) rules.push({ short, every: b.every });
      groups.set(behind, rules);
    }
    for (const [behind, rules] of groups) {
      const showing = copies.of(behind);
      const upAt = (r: { short: string; every: number }) => {
        const st = this.state.get(r.short);
        if (!st || st.upAt === null || (r.every > 0 && now - st.upAt >= r.every * 1000)) return null;
        return st.upAt;
      };
      // Timed out by `every` (now or before): cast again, never counted up by its line.
      const timed = (r: { short: string; every: number }) => {
        const st = this.state.get(r.short);
        return !!st && (st.timedOut === true || (st.upAt !== null && r.every > 0 && now - st.upAt >= r.every * 1000));
      };
      const up = rules.filter((r) => upAt(r) !== null).sort((a, b) => upAt(b)! - upAt(a)!);
      for (const r of up.slice(showing)) out.set(r.short, null);
      // A timed-out rule whose line still shows may be the one showing: it keeps its copy.
      let more = showing - up.length - rules.filter(timed).length;
      for (const r of rules) {
        if (more <= 0) break;
        if (up.includes(r) || timed(r)) continue;
        out.set(r.short, now);
        more--;
      }
    }
    return out;
  }

  /**
   * party-buff-reports: what member `who`'s last `buffs` report changes for the member rules on them, by key (`short@who`), read
   * only; same counting as `lineMarks`, against the member's own `st` lines. A cast sent after the report is left alone until
   * the next one (the member's lines haven't caught up). Per line, the rules up beyond the copies showing are down, newest
   * cast kept; copies beyond the rules up count rules not cast up (another caster's buff is the same line: no second cast).
   */
  private memberMarks(s: BuffSettings, v: BuffView, who: string, now: number): Map<string, number | null> {
    const out = new Map<string, number | null>();
    const report = v.partyBuffs?.[who.toLowerCase()];
    if (!report) return out;
    const copies = linesUp(report.up, report.named);
    const groups = new Map<string, string[]>();
    for (const b of s.buffs ?? []) {
      if (b.target !== "members") continue;
      const short = b.spell.trim().toLowerCase();
      const spell = v.spells.find((k) => k.short.toLowerCase() === short);
      if (!spell?.upLine || !spell.onUser || this.refused.has(short) || isLightRule(b, spell)) continue;
      const key = `${short}@${who.toLowerCase()}`;
      const behind = copies.key(spell);
      const keys = groups.get(behind) ?? [];
      if (!keys.includes(key)) keys.push(key);
      groups.set(behind, keys);
    }
    for (const [behind, keys] of groups) {
      const showing = copies.of(behind);
      const upAt = (k: string) => this.state.get(k)?.upAt ?? null;
      const pending = keys.filter((k) => (upAt(k) ?? -Infinity) > report.at);
      const up = keys.filter((k) => !pending.includes(k) && upAt(k) !== null).sort((a, b) => upAt(b)! - upAt(a)!);
      for (const k of up.slice(showing)) out.set(k, null);
      let more = showing - up.length;
      for (const k of keys) {
        if (more <= 0) break;
        if (pending.includes(k) || up.includes(k)) continue;
        out.set(k, now);
        more--;
      }
    }
    return out;
  }

  /** Another rule on yourself up only by the `st` line `short`'s spell shares (`seeded`), if any; with the server's names it is no guess. */
  private seededSharer(short: string, v: BuffView): BuffState | null {
    if (v.upSpells) return null;
    const line = v.upLines ? v.spells.find((k) => k.short.toLowerCase() === short)?.upLine : null;
    if (!line) return null;
    for (const [key, st] of this.state) {
      if (key === short || key.includes("@") || !st.seeded || st.upAt === null) continue;
      if (v.spells.find((k) => k.short.toLowerCase() === key)?.upLine === line) return st;
    }
    return null;
  }

  private of(key: string, wornSeen: number, darkSeen = 0, typedSeen = 0, calls: BuffView["lightCalls"] = {}): BuffState {
    let st = this.state.get(key);
    if (!st) this.state.set(key, (st = { upAt: null, wornSeen, darkSeen, typedSeen, hand: null, callsSeen: { ...calls }, fails: 0, retryAt: 0 }));
    return st;
  }

  /**
   * The answer to the last cast: a fizzle leaves it down (and a few in a row rest it a while); refused for the round, it stays
   * down with no fizzle counted; refused outright, it is dropped; otherwise it is up.
   */
  private settle(v: BuffView): void {
    const sent = this.sent;
    if (!sent) return;
    this.sent = null;
    const st = this.of(sent.key, 0);
    const took = (v.castLocks ?? 0) <= sent.locksBefore && (v.castRefused ?? 0) <= sent.refusedBefore && (v.castFails?.[sent.name] ?? 0) <= sent.failsBefore;
    if (!took) this.cast = null; // a cast that didn't take ended nothing
    if ((v.castLocks ?? 0) > sent.locksBefore) return;
    if ((v.castRefused ?? 0) > sent.refusedBefore) {
      this.refused.add(sent.short);
      return;
    }
    if ((v.castFails?.[sent.name] ?? 0) > sent.failsBefore) {
      // A shared `st` line counted up the wrong rule at the start: the cast "fails" because this one is the spell up (a stat
      // song is not refreshed). Two in a row, while another rule is up only by that line's guess: swap them.
      const guess = ++st.fails >= SWAP_FAILS ? this.seededSharer(sent.short, v) : null;
      if (guess) {
        guess.upAt = null;
        guess.seeded = false;
        st.fails = 0;
        st.upAt = sent.at;
        return;
      }
      // A light rule never rests (SYS-platform-beta/runner-dark-light-retry, owner s650): standing in the dark, it is cast again
      // next round until it takes; the runner holds meanwhile (darkHold.ts), and a short mana ends it there, not a timer.
      if (st.fails >= MAX_FAILS && !sent.key.startsWith("light:")) {
        st.fails = 0;
        st.retryAt = sent.at + RETRY_MS;
      }
      return;
    }
    st.fails = 0;
    st.upAt = sent.at;
    st.timedOut = false;
    st.seeded = false;
    st.relight = false;
    if (sent.dark !== undefined) st.darkSeen = Math.max(st.darkSeen, sent.dark);
  }
}

/**
 * buff-keeper-shared-line-names: how many copies of each `st` line show. `named` (the server's name for each line, same order) keeps
 * two spells that share a line apart; without it they count together. `key` is what a spell's copies are counted under.
 */
export function linesUp(up: readonly string[], named?: readonly string[] | null): { key(spell: Pick<KnownSpell, "name" | "upLine">): string; of(key: string): number } {
  const keyOf = (line: string, name: string) => (named ? `${line}\n${name}` : line);
  const count = new Map<string, number>();
  up.forEach((line, i) => {
    const k = keyOf(line, named?.[i] ?? "");
    count.set(k, (count.get(k) ?? 0) + 1);
  });
  return { key: (spell) => keyOf(spell.upLine ?? "", spell.name), of: (k) => count.get(k) ?? 0 };
}

/** buff-recast-while-active: whether this spell's state on yourself follows `upLines` (pushed, and it has an `st` line). */
function byLines(v: BuffView, spell: KnownSpell): boolean {
  return !!v.upLines && !!spell.upLine;
}

/**
 * automation-spell-mana-priority (owner s523: "below X% mana, buffs wait"): mana (or kai) is under `buffManaBelow`% of the
 * most, so buffs wait and heals and attack spells keep it. A light rule doesn't wait (seeing the room is not a buff).
 */
function lowMana(s: BuffSettings, v: BuffView): boolean {
  const pct = s.buffManaBelow ?? 0;
  return pct > 0 && v.ma !== null && !!v.maxMa && v.ma * 100 < pct * v.maxMa;
}

/** party-buff-reports: member `who` reported its `st` lines and this spell has one, so its state follows them. */
function reportedLine(v: BuffView, who: string, spell: KnownSpell): boolean {
  return !!spell.upLine && !!v.partyBuffs?.[who.toLowerCase()];
}

/** A rule that lights: the Light kind, or a timed rule on yourself whose spell lights (light-timed-buff-migration). */
function isLightRule(b: NonNullable<BuffSettings["buffs"]>[number], spell: KnownSpell): boolean {
  return b.kind === "light" || (spell.lights === true && b.target !== "members");
}

/** Casts of this spell typed so far: the word after the cast verb is its short name, or the start of its name (cast.ts). */
function typedCasts(typed: BuffView["castsTyped"], spell: KnownSpell): number {
  if (!typed) return 0;
  const short = spell.short.toLowerCase();
  const name = spell.name.toLowerCase();
  let n = 0;
  for (const [word, count] of Object.entries(typed)) {
    if (word === short || (word.length > 0 && name.startsWith(word))) n += count;
  }
  return n;
}

/**
 * A buff that is down and not cast now (`BuffKeeper.waits`): three fizzles in a row rest it `RETRY_MS`; mana (or kai) short
 * of its cost above the heal keep; it and a buff listed before it end each other; a members rule on a spell that can't name a player; the game refused it this run.
 */
export type BuffWait = { spell: string; members?: true } & (
  | { why: "fizzled"; who?: string; retryIn: number }
  | { why: "mana"; need: number; have: number; reserve: boolean; kai: boolean }
  | { why: "low-mana"; pct: number; kai: boolean }
  | { why: "self-only" }
  | { why: "foe" }
  | { why: "refused" }
  | { why: "train" }
  | { why: "ended"; by: string }
);

const endedText = (by: string) => `${by} ends it, and is listed first`;

/** The chip's line: one wait, and how many more ("mite waits: failed 3 times, again 42 s (+1 more)"). */
export function buffWaitChip(waits: readonly BuffWait[]): string | null {
  const w = waits[0];
  if (!w) return null;
  const more = waits.length > 1 ? ` (+${waits.length - 1} more)` : "";
  return `${buffWaitText(w)}${more}`;
}

/** One wait on its own ("bless waits: needs 10 mana"): the status line gives each wait its own item (P28g). */
export function buffWaitText(w: BuffWait): string {
  const what = (() => {
    switch (w.why) {
      case "fizzled": return `${w.who ? `on ${w.who} ` : ""}failed ${MAX_FAILS} times, again ${w.retryIn} s`;
      case "mana": return `needs ${w.need} ${w.kai ? "kai" : "mana"}${w.reserve ? " beyond the mana kept for heals" : ""}`;
      case "low-mana": return `buffs wait below ${w.pct}% ${w.kai ? "kai" : "mana"}`;
      case "self-only": return "can only go on you";
      case "foe": return "goes on a foe, not you";
      case "refused": return "the game refused it";
      case "train": return "stats train first";
      case "ended": return endedText(w.by);
    }
  })();
  return `${w.spell} waits: ${what}`;
}

/** The Buffs card's lines under one buff, one idea per sentence. */
export function buffWaitCard(w: BuffWait): string {
  switch (w.why) {
    case "fizzled": return `Waiting: it failed ${MAX_FAILS} times in a row${w.who ? ` on ${w.who}` : ""}. Tries again in ${w.retryIn} s.`;
    case "mana": return `Waiting: needs ${w.need} ${w.kai ? "kai" : "mana"}${w.reserve ? " beyond the mana kept for heals" : ""} (you have ${w.have}).`;
    case "low-mana": return `Waiting: buffs wait while ${w.kai ? "kai" : "mana"} is below ${w.pct}%, so heals and attack spells keep it.`;
    case "self-only": return "Waiting: this spell can only go on you. Choose on you to keep it up.";
    case "foe": return "Not cast: this spell goes on a foe, not on you, so Buffs can't keep it up. Remove it from the list.";
    case "refused": return "The game refused this spell, so it wasn't cast. Buffs tries it again on the next run.";
    case "train": return "Waiting: it changes your stats, and stats can't be trained while it is up. It is cast again after the train.";
    case "ended": return `Waiting: ${endedText(w.by)}.`;
  }
}
