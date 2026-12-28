/** Travel runner: the decisions in and about a fight (heals and aid, the foes here, the opener, a crowd). */

import { givenName, inParty } from "../../model/party.js";
import { KILL_ENTER_NOTE, LOOK_NOTE } from "../../automation/partySupport.js";
import { holdsForGround } from "../../automation/killEnter.js";
import { CAST_ROUND_MS, type CombatView, type FightView } from "../../automation/combat.js";
import { backstabOff, orderFoes } from "../../automation/profile.js";
import type { ArmStep } from "../../automation/weapons.js";
import { crowdStep, openHeld, openStep, opensFight, openVerb } from "../openSteps.js";
import { aidGates, aidsFight, inFight, roundCast } from "../aidSteps.js";
import { engagedStep, fightingNote, runOpens, pvpStep, roomAllies } from "../engagedSteps.js";
import { runFights } from "../runFights.js";
import { crowdSkip, type CrowdView } from "../crowd.js";
import { heavySkip } from "../heavyRound.js";
import { AVOID_MS, MAX_CROWD_BACKOFFS, CROWD_PARTY_WAIT_MS, SKIP_NOTE_MS, PVP_TRIES } from "./limits.js";
import type { TravelView, DecideStart, DecideAids, DecideFight, DecideMet } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";
import { lampDue, lampLitOf } from "../../automation/carriedLight.js";

export class Fight {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "planner" | "flight" | "keys" | "training" | "walk">,
  ) {}

  /** The fight this run would open here now, for the casts that go before a spell opener (`castDue`); null when it opens none. */
  opening(v: TravelView, cv: CombatView, striker: string | null): FightView | null {
    if (!runOpens({ loop: this.s.target.kind === "loop", attacked: this.s.settings.attacked }) && !striker) return null;
    return { ...cv, foes: this.fightFoes(v, cv, striker).foes, monsters: v.monsters, strangers: v.strangers };
  }

  /** Decision phase 2: in-fight heals and items, a downed member's aid, a dropped member, cures, the light, fight buffs. */
  decideFightAids(c: DecideStart): DecideAids | void {
    const { v, cv, heal } = c;
    if (heal && heal !== "hold") {
      // The cast breaks autocombat: the fight code below attacks again once the game has answered.
      this.s.combat.fightHealSent({ spell: heal.spell, v: cv });
      this.s.note = inFight(`healing (${heal.spell.short})`);
      return this.parts.lines.command(heal.command, v);
    }
    // automation-item-use: no heal spell due, a heal item over the run mark (owner Q2a); not on a Don't Fight, Walk Away trip. A use breaks no combat: no attack again.
    const fights = aidsFight({ loop: this.s.target.kind === "loop", attacked: this.s.settings.attacked });
    const healItem = aidGates({ heal: !!heal, fights, inFight: false, cure: false }).healItem ? this.s.combat.healItem(cv, this.s.now()) : null;
    if (healItem) {
      this.s.note = inFight(`using ${healItem.item}`);
      return this.parts.lines.command(healItem.command, v);
    }
    // A member here who is down is aided next, in a fight too (party-auto-aid-downed): AID breaks no combat.
    const aid = this.s.aid.next(this.s.settings, { ...v, dropped: this.s.drops.members });
    if (aid?.command) {
      this.s.note = aid.note;
      return this.parts.lines.command(aid.command, v);
    }
    // A dropped member left the party list: the leader re-invites, the member joins back (party-auto-aid-downed-leaves-party).
    // party-rejoin-after-drop: a member the leader's move dropped too heavy tells that leader (ADR-0032 `heavy` route).
    for (let t = this.s.drops.heavyTell(this.s.now()); t; t = this.s.drops.heavyTell(this.s.now())) this.s.tell(t.to, t.signal);
    const dropCmd = this.s.drops.command(this.s.typed);
    if (dropCmd) {
      this.s.note = `party: ${dropCmd}`;
      return this.parts.lines.command(dropCmd, v);
    }
    // Then your poison (automation-self-cure-poison, owner s647): after your fight heal, before a member's heal or cure.
    // Before a spell that would open a fight here too (automation-own-cure-before-opener).
    const opens = this.opening(v, cv, c.striker);
    const own = this.s.combat.ownCastDue(cv, opens);
    const cure = aidGates({ heal: !!heal, fights, inFight: own, cure: false }).cure ? this.s.combat.selfCure(cv, true) : null;
    if (cure && cure !== "hold") {
      this.s.combat.fightHealSent();
      this.s.note = inFight(`${cure.what} (${cure.spell.short})`);
      return this.parts.lines.command(cure.command, v);
    }
    // automation-item-use: no cure spell to cast, a cure item (same poison signs; `fightCure`), before a spell opens the fight too
    // (automation-cure-item-before-opener). A use breaks no combat.
    const cureItem = aidGates({ heal: !!heal, fights, inFight: own, cure: !!cure }).cureItem ? this.s.combat.cureItem(cv, true, this.s.now()) : null;
    if (cureItem) {
      this.s.note = inFight(`${cureItem.what} (${cureItem.item})`);
      return this.parts.lines.command(cureItem.command, v);
    }
    // A member under their fight line is healed next, else cured, as Auto-combat does (SYS-platform-beta/automation-party-heal-in-fight:
    // a loop's Cleric fought on while its Mystic sat under 20%; only the after-fight phase asked `PartySupport`).
    // Before a spell that would open a fight here too (automation-new-caster-weapon-only): both want the round's one cast.
    const due = !!opens && this.s.combat.castDue(opens);
    const mate = aidGates({ heal: !!heal, fights, inFight: this.s.combat.inFight(cv) || due, cure: !!cure }).mate
      ? this.s.support.fightHeal(this.s.settings, { ...v, castReady: cv.castReady, dropped: this.s.drops.members }, { now: this.s.now(), heldHere: this.s.drops.heavyMembers.heldHere() }) : null;
    for (const t of this.s.support.takeTells()) this.s.tell(t.to, t.signal);
    const lookMate = this.s.support.takeLook();
    // After every kill, mid-fight too, a bare Enter (automation-ground-refresh-enter); a member's room view rides on the same one.
    if (this.s.killEnter.due(v.kills)) {
      // autocombat-round-after-kill-slow-link: the answer is awaited only for the ground; with a monster this run fights still
      // here the Enter is typed without a wait, so the attack goes at once (no round lost to a slow answer).
      if (holdsForGround(fights ? this.fightFoes(v, cv, c.striker).foes.length : 0)) {
        this.s.note = KILL_ENTER_NOTE;
        return this.parts.lines.command("", v);
      }
      this.parts.lines.sendLine("");
    }
    if (lookMate !== null) {
      this.s.note = LOOK_NOTE;
      return this.parts.lines.command(lookMate, v);
    }
    if (mate?.command) {
      this.s.combat.fightHealSent();
      this.s.note = inFight(mate.note);
      return this.parts.lines.command(mate.command, v);
    }
    // A held cure or member heal counts as this round's cast, like a held heal.
    const cast = roundCast(heal, !!cure, !!mate);
    // A too-dark room is lit before anything else (automation-light-late-recast): the cast ends autocombat, so attack again next.
    const lit = cast ? null : this.s.buffs.lightNow(this.s.settings, { ...v, castReady: cv.castReady }, this.s.now());
    if (lit?.command) {
      if (cv.inCombat || this.s.combat.engaged(cv)) this.s.combat.fightHealSent();
      this.s.note = lit.note;
      return this.parts.lines.command(lit.command, v);
    }
    // No light of ours for it (automation-light-party-ask): ask the party members here.
    const ask = cast ? null : this.s.buffs.askLight(this.s.settings, { ...v, castReady: cv.castReady }, this.lampFirst(v, lit));
    if (ask) {
      this.s.note = "asking the party for light";
      this.s.tell(ask.to, ask.signal);
    }
    const fightBuff = fights
      ? this.s.combat.fightBuff(this.s.buffs, this.parts.training.buffSettings(), cv, this.s.now(), cast) : null;
    if (fightBuff && fightBuff !== "hold") {
      this.s.combat.fightHealSent();
      this.s.note = inFight(fightBuff.note);
      return this.parts.lines.command(fightBuff.command, v);
    }
    return { ...c, lit };
  }

  /**
   * The monsters here this run fights, in attack order (`foes`: the fight's targets and the room spell's hold read the same list),
   * and those left out because nothing we fight with hurts them (`hopeless`).
   */
  fightFoes(v: TravelView, cv: CombatView, striker: string | null): { foes: string[]; hopeless: string[] } {
    // A trip set to fight everything (nav-travel-fight-all) opens fights as a loop does, and also at what the rules mark attack.
    const opens = this.s.target.kind === "loop" || this.s.settings.attacked === "all";
    let foes = v.hostile.filter((m) => runFights(true, this.s.rules.get(m.toLowerCase())));
    if (striker && !foes.includes(striker)) foes.push(striker);
    // A loop too (runner-attack-rule-ignored-hooded-man, main s684): a monster the game doesn't mark hostile (the hooded man,
    // alignment 3) is fought when ruled attack, as Auto-combat's `foe` does.
    if (opens) foes.push(...v.monsters.filter((m) => runFights(false, this.s.rules.get(m.toLowerCase())) && !foes.includes(m)));
    foes = foes.filter((m) => m === striker || !this.parts.keys.keyAsks(v, m));
    // Attack First / Attack Last (automation-monster-priority-flee): ties keep the room's order.
    foes = orderFoes(foes, this.s.settings.monsterOrder);
    // travel-key-detour B: in the lair, the monster that drops the key is fought as a loop fights.
    const hunt = this.parts.keys.keyHunt(v);
    if (hunt && !foes.includes(hunt)) foes.unshift(hunt);
    // automation-no-effect-handling (owner s678): a monster the game said nothing we fight with can hurt is left be; the loop
    // walks on as for one it doesn't fight (leaving is the escape, F-021).
    const hopeless = foes.filter((m) => this.s.combat.hopeless(m, cv));
    return { foes: foes.filter((m) => !hopeless.includes(m)), hopeless };
  }

  /** Decision phase 3: fighting back at a player, an avoided monster, the foes here, and the fight already under way. */
  decideEngaged(c: DecideAids): DecideFight | void {
    const { v, cv, cornered, runDue, striker } = c;
    // Fighting back (offline "Fight back"): only at the player who attacked, while they stay here; never a fight of our own.
    const pvp = this.s.pvp;
    const answer = !!pvp && pvp.room === v.room && this.s.settings.playerAttacked === "fight";
    const pvpDo = pvpStep({ answer, inCombat: v.inCombat, tries: pvp?.tries ?? 0, maxTries: PVP_TRIES });
    if (pvp && pvpDo !== "pass") {
      this.s.note = `fighting back at ${pvp.name}`;
      if (pvpDo === "hold") return;
      if (pvpDo === "stop") return this.parts.lines.stop(`Stopped: ${pvp.name} attacked you and the game refused the fight back.`);
      pvp.tries++;
      return this.parts.lines.command(this.s.typed.typing(`a ${pvp.name}`, () => pvp.tries--), v);
    }

    // An avoided monster: route round its room for a while, starting with leaving it. One that followed in shuts no room.
    const avoided = this.parts.flight.metHere(v, "avoid");
    if (avoided && !this.s.avoid.has(v.room)) {
      this.s.avoid.set(v.room, this.s.now() + AVOID_MS);
      this.s.danger.learn?.(v.room, `where you saw ${avoided}`);
      if (!this.parts.planner.plan(v.room)) return;
    }

    const loop = this.s.target.kind === "loop";
    const fightBack = aidsFight({ loop, attacked: this.s.settings.attacked });
    // A trip set to fight everything (nav-travel-fight-all) opens fights as a loop does, and also at what the rules mark attack.
    const opens = runOpens({ loop, attacked: this.s.settings.attacked });
    const { foes, hopeless } = this.fightFoes(v, cv, striker);
    const hunt = this.parts.keys.keyHunt(v);
    const fv: FightView = { ...cv, foes, monsters: v.monsters, strangers: v.strangers };
    // Outnumbered (SYS-platform-beta/solo-crowd-limit): never start that fight; in one, back off (`nav/crowd.ts`).
    const allies = roomAllies({ party: inParty(v.party), roomPlayers: v.roomPlayers.length, strangers: v.strangers.length });
    const crowdView = { foes, allies };
    if (this.s.combat.engaged(cv)) {
      this.s.restsBeforeHurt = 0; // a fight that broke the rest is not a rest that didn't take (bots-rest-didnt-take)
      const crowd = fightBack && !cornered && !this.crowdPartyWait(v, crowdView) ? crowdSkip(crowdView, this.s.settings.crowdCap) : null;
      const backOffs = this.s.crowdBackOffs.get(v.room) ?? 0;
      const step = engagedStep({ fightBack, crowd: !!crowd, backOffs, maxBackOffs: MAX_CROWD_BACKOFFS, foes: foes.length, hopeless: hopeless.length });
      if (step === "stop") return this.parts.lines.stop(`Stopped: too many monsters here to get past (${foes.length}).`);
      if (step === "backOff") {
        this.s.crowdBackOffs.set(v.room, backOffs + 1);
        this.s.note = `backing off: ${foes.length} monsters here`;
        this.parts.flight.startFlee(null, `${foes.length} monsters here`);
        this.s.fleeCrowd = true;
        return;
      }
      if (step === "leave") {
        this.s.note = `leaving ${hopeless[0]}: nothing you fight with hurts it`;
        this.s.skipNote = { text: this.s.note, until: this.s.now() + SKIP_NOTE_MS };
        return this.parts.walk(v, "escape");
      }
      if (step === "fight") {
        const out = this.s.combat.spellStep(fv, this.s.now());
        if (out) {
          this.s.note = out.note;
          return this.parts.lines.command(out.command, v);
        }
        // Fighting with the weapon (after `bs`, or the spell's mana ran out): the fight weapon. The wield breaks autocombat,
        // so the next decision attacks again. After `bs`, not until its round has swung (or a round and a bit has passed).
        const bs = this.s.stealth.afterBs(v, this.s.now(), CAST_ROUND_MS);
        if (bs === "wait") {
          this.s.note = "backstabbing";
          return;
        }
        if (!this.s.combat.onSpell() && !this.s.weaponGaveUp) {
          const want = (fv.foes[0] ? this.s.combat.weaponFor(fv.foes[0], cv) : null) ?? this.s.settings.fightWeapon;
          const arm = this.armFor(want, v);
          if (arm?.kind === "stop") {
            this.s.weaponGaveUp = arm.why;
            this.s.note = `Can't wield ${want}, so it fights with what's in hand.`;
            return;
          }
          if (arm) return this.armStep(arm, v);
        }
        // The backstab's round is over and nothing was wielded (a wield breaks autocombat and the opener above re-engages with
        // the martial verb): the engine fights on with `a`, so a Mystic's martial verb is sent once to switch
        // (SYS-platform-beta/automation-martial-attack-choice).
        const follow = bs ? this.s.combat.followBackstab(fv.foes.includes(bs.foe) ? bs.foe : fv.foes[0], fv) : null;
        if (follow?.kind === "send") {
          this.s.note = `fighting (${follow.command.split(" ")[0]})`;
          return this.parts.lines.command(follow.command, v);
        }
        if (!this.s.weaponGaveUp) this.s.note = fightingNote({ runDue, cornered, held: this.parts.lines.heldNow() });
        return;
      }
      // Keep walking (D6 "walk"): leaving the room is the escape.
      return this.parts.walk(v, "escape");
    }
    // autocombat-delay-after-heal: a fight our own line broke is attacked again before the checks that keep a new one from starting.
    const owed = fightBack ? this.s.combat.owed(fv) : null;
    if (owed) {
      this.s.note = `attacking ${owed.split(" ").slice(1).join(" ")} again`;
      return this.parts.lines.command(owed, v);
    }
    return { ...c, fightBack, opens, foes, hunt, fv, crowdView };
  }

  /**
   * SYS-platform-beta/crowd-cap-party-arrival: true while this leader holds its crowd decision for followers still on their
   * way: the crowd is skipped only because of them (it would not be with every follower here), and the wait in this room has
   * not run out. Followers are counted by the roster (PARTY's joined members, not invitees, not this character), so a
   * follower's late arrival line never decides the fight. A follower's own run, and a solo run, never wait here.
   */
  private crowdPartyWait(v: TravelView, view: CrowdView): boolean {
    const party = v.party;
    if (!party || party.following !== null) return this.clearCrowdWait();
    const self = v.self ? givenName(v.self).toLowerCase() : "";
    const here = new Set(v.roomPlayers.map((p) => givenName(p).toLowerCase()));
    const missing = party.members.filter((m) => !m.invited && givenName(m.name).toLowerCase() !== self && !here.has(givenName(m.name).toLowerCase())).length;
    if (missing === 0 || !crowdSkip(view, this.s.settings.crowdCap)) return this.clearCrowdWait();
    if (crowdSkip({ ...view, allies: view.allies + missing }, this.s.settings.crowdCap)) return this.clearCrowdWait();
    const room = v.room ?? "";
    const wait = this.s.crowdWait?.room === room ? this.s.crowdWait : (this.s.crowdWait = { room, until: this.s.now() + CROWD_PARTY_WAIT_MS });
    return this.s.now() < wait.until;
  }

  private clearCrowdWait(): false {
    this.s.crowdWait = null;
    return false;
  }

  /** Whether what it would fight here is a crowd (solo-crowd-limit), as the fight itself judges it. */
  crowdHere(v: TravelView): boolean {
    const { foes } = this.fightFoes(v, { ...v, spells: v.spells, castReady: this.s.round.ready(this.s.now()) }, null);
    const allies = roomAllies({ party: inParty(v.party), roomPlayers: v.roomPlayers.length, strangers: v.strangers.length });
    return crowdSkip({ foes, allies }, this.s.settings.crowdCap) !== null;
  }

  /** Decision phase 4: opening a fight (a foe here, an unseen striker), or backing off from a crowd. */
  decideOpen(c: DecideFight): DecideMet | void {
    const { v, cv, fightBack, opens, foes, hunt, fv, crowdView } = c;
    // The fight is over (the room is clear): the run ends with the weapon trouble, not on into the next room.
    if (this.s.weaponGaveUp && foes.length === 0) return this.parts.lines.stop(this.s.weaponGaveUp);
    // A monster hitting from out of sight (a dark room lists none): fight it by the name its line gives
    // (SYS-platform-beta/travel-unseen-attacker; ATTACK needs no light, `cmd_any_attack`).
    const unseen = foes.length === 0 ? this.unseenFoe(v, cv) : null;
    if (unseen) this.s.attacked = true;
    const foe = foes[0] ?? unseen;
    const heavy = foe ? heavySkip(v, this.s.settings.heavyStart ?? 0) : null;
    if (heavy) this.s.combat.restOver(cv, this.s.settings.heavyStart! * v.heavyRound!);
    const crowd = crowdSkip(crowdView, this.s.settings.crowdCap) ?? heavy;
    if (crowd && foe && this.crowdPartyWait(v, crowdView)) {
      this.s.note = `waiting for the party: ${foes.length} monsters here`;
      // A member who sneaked in isn't listed yet (key-door-wait-false-stop): count again before the fight is passed over.
      if (!v.roomDark && this.s.crowdWait && !this.s.crowdWait.asked && this.s.now() >= this.s.crowdWait.until - CROWD_PARTY_WAIT_MS / 2) {
        this.s.crowdWait.asked = true;
        this.parts.lines.command("", v);
      }
      return;
    }
    // automation-cure-blind-held (owner s648): blind, the room it knows is stale, so it opens no fight; one striking it is answered.
    const blind = this.s.blindWatch.update(v.blind === true, v.hp, this.s.now());
    const attackIt = foe && opensFight({ foe: true, crowd, blind, attacked: this.s.attacked, fightBack, opens, hunted: foe === hunt });
    const leaving = !!attackIt && !blind && foe !== hunt && this.parts.training.overdue(v, !!crowd);
    if (attackIt && !leaving) {
      this.s.skipNote = null;
      const verb = openVerb({ backstabs: this.s.stealth.backstabs(this.s.settings, v), noBackstab: backstabOff(foe, this.s.settings.noBackstab) });
      // Opening with the weapon (no spell): the fight weapon first, out of the fight, so the wield costs no attack.
      if (verb === "a" && !this.s.weaponGaveUp && this.s.combat.opensWithWeapon(fv, foe)) {
        const arm = this.armFor(this.s.combat.weaponFor(foe, cv) ?? this.s.settings.fightWeapon, v);
        if (arm) return this.armStep(arm, v);
      }
      const step = openStep(this.s.combat.attack(foe, verb, fv, this.s.now()), foe);
      if (step.kind === "stop") return this.parts.lines.stop(step.why);
      this.s.note = step.note;
      if (step.kind === "hold" || step.kind === "leave") {
        // live-noeffect-leave-stall: a monster to leave is walked past; a hold that sends nothing ends by the clock, whatever
        // made it (the recovery is on the outcome: this room, no line, no fight, `OPEN_HOLD_MS`).
        const held = step.kind === "hold" ? openHeld({ hold: this.s.openHold, room: v.room!, line: this.s.lastSentLine, inCombat: !!v.inCombat, now: this.s.now() }) : null;
        this.s.openHold = held?.kind === "hold" ? held.hold : null;
        if (held?.kind === "hold") return;
        // The walk-past note is the leave's reason; a hold that ran out walks on under the walk's own note.
        if (step.kind === "leave") this.s.skipNote = { text: step.note, until: this.s.now() + SKIP_NOTE_MS };
        return this.parts.walk(v, "escape");
      }
      this.s.openHold = null;
      if (foe === unseen) this.s.unseen = { room: v.room, seen: v.unseenBlows ?? 0 };
      this.s.stealth.opened(verb, foe, v, this.s.now());
      return this.parts.lines.command(step.command, v);
    }
    this.s.combat.calm();
    this.s.stealth.calm();
    if (!foe) this.s.attacked = false;
    // Outnumbered and not yet fighting: no pickups beside them; heal away from them if due (D7 below), else walk on.
    const away = crowdStep({ crowd, blind, recoveryNeeded: !!crowd && !blind && this.s.combat.recovery(cv) === "needed" });
    if (away.kind === "escape") {
      this.s.note = away.note;
      this.s.skipNote = { text: away.note, until: this.s.now() + SKIP_NOTE_MS };
      return this.parts.walk(v, "escape");
    }
    return { ...c, unseen, foe, crowd, blind, leaving };
  }

  /**
   * automation-carried-light: a carried light this dark room is to be lit with and not yet sent (`darkHold`, decideRecovery), so
   * the party is asked after it, not with it.
   */
  private lampFirst(v: TravelView, lit: { command: string | null; note: string } | null): boolean {
    if (v.roomDark !== true || this.s.darkLampRoom === v.room) return false;
    return lampDue({
      roomDark: v.roomDark, rule: this.s.buffs.lightRule(this.s.settings, v), cast: lit, lamp: this.s.who().lamp?.item ?? null,
      lampLit: lampLitOf(v.litLight, v.inventory ?? []),
    });
  }

  strikerHere(v: TravelView): string | null {
    const n = v.strikes ?? 0;
    if (!this.s.struck || this.s.struck.room !== v.room) this.s.struck = { room: v.room!, seen: n };
    const by = v.struckBy;
    if (n <= this.s.struck.seen || !by || !v.monsters.includes(by)) return null;
    this.s.struck.seen = n;
    const r = this.s.rules.get(by.toLowerCase());
    return r === "ignore" || r === "avoid" || r === "leave" ? null : by;
  }

  private unseenFoe(v: TravelView, cv: CombatView): string | null {
    const n = v.unseenBlows ?? 0;
    if (!this.s.unseen || this.s.unseen.room !== v.room) this.s.unseen = { room: v.room!, seen: n };
    const name = v.unseenAttacker;
    if (n <= this.s.unseen.seen || !name || v.inCombat) return null;
    // live-noeffect-leave-stall: one the game said nothing we fight with can hurt is left be, as a listed one is (`fightFoes`).
    // Named as the foe, its every new blow got `attack`'s "leave", which holds: the run stood under it for good.
    if (this.s.combat.hopeless(name, cv)) return null;
    const r = this.s.rules.get(name.toLowerCase());
    return r === "ignore" || r === "avoid" || r === "leave" ? null : name;
  }

  /**
   * The next step toward holding the weapon a fight wants. A loop gets the swap's own answer, `stop` included (the run ends once
   * the room is clear). A trip to a place never gets a `stop`: it fights on with what is in hand
   * (SYS-platform-beta/travel-missing-fight-weapon).
   */
  armFor(want: string, v: TravelView): ArmStep | null {
    return this.s.target.kind === "loop" ? this.s.weapons.arm(want, v) : this.s.fightArm.step(want, v);
  }

  armStep(step: ArmStep, v: TravelView): void {
    if (step.kind === "stop") return this.parts.lines.stop(step.why);
    this.s.note = step.note;
    this.parts.lines.command(step.command, v);
  }
}
