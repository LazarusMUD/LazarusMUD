/**
 * Combat/aggro/pursuit event routing (P5.2) — extracted verbatim from
 * `net/server.ts`. `CombatEventRouter` turns the `CombatEvent`/
 * `PursuitEvent` a subsystem emits into per-session and per-room output (using
 * the pure `narration.ts` formatters) and fires the death pipeline on a
 * player-death event. It depends on `CombatEventDeps` — a small server seam — not
 * on `GameServer`, so it is testable with a mock deps object; the server keeps
 * public wrappers so index.ts's callback wiring is unchanged. Behaviour is
 * identical (`this.*` → `this.deps.*`); F-### citations are the originals.
 */
import { risesText, smashedText } from "./smashDown.js";
import { currencyPluralName } from "../commands/currency.js";
import { playerShieldText, shieldText } from "./damageShield.js";
import { AttackResult, AttackType } from "../types/common.js";
import { ROOM_LEVEL_LOW, ROOM_LEVEL_MEDIUM } from "../player/prefs.js";
import { roomKey, type GameData, type MonsterTemplate } from "../types/templates.js";
import type { Currency } from "../types/world.js";
import type { RoomCoords } from "../types/common.js";
import type { Player } from "../types/player.js";
import type { Rng } from "../util/rng.js";
import type { Session } from "../net/session.js";
import type { CombatEvent } from "./autocombat.js";
import { effectiveAttackType } from "./fighter.js";
import { formatMonsterDeath } from "../data/messages.js";
import {
  formatPlayerSwing,
  playerSwingVerbs,
  formatMonsterAttack,
  formatMonsterAttackRoom,
  resolveTextBlock,
} from "./narration.js";
import { givenName } from "../player/names.js";
import { stopUsersExit } from "../net/lifecycle.js";
import { formatMonsterAreaHitSpell, formatMonsterHitSpell, knockDownLine } from "./monsterHitSpell.js";
import { BARE_ARRIVAL_TELL } from "../world/spawnAnnouncer.js";
import { xpGainShown } from "../player/xpPair.js";
import { dllLine } from "../originals/text.js";

/**
 * A swing whose result did no damage (miss, dodge, or a hit absorbed to 0) is announced to the room at `_TELL_ROOM` level
 * 20 (for a player's swing, 28346 for a monster's): only High-messages listeners hear it. A damaging hit is
 * level 0. Only recipients change; the swing and its RNG draws are untouched. (Player-vs-player rounds are unbuilt.)
 */
function zeroDamageLevel(atk: { result: AttackResult; damage: number }): number {
  const hit = atk.result === AttackResult.Hit || atk.result === AttackResult.Critical;
  return !hit || atk.damage < 1 ? ROOM_LEVEL_LOW : 0;
}

/**
 * `_CHECK_KILL_MONSTER`'s killer lines (shared by the melee kill and the spell kill, quests/host.ts): F-094 the currency drop,
 * one line per NON-ZERO tier, high denomination first, to the killer alone; then the death message (its line3 also to the
 * room), or the fallback. The AMOUNT is the dying instance's ROLLED currency, not the template's per-tier maximum. Oracle
 * (2026-07-28, practice dummy armed to Silver 40, killed twice in room 1236): the silver line (17) with the floor
 * going 23 -> 40, then 26 silver with 40 -> 66. Announced == landed both times, and both below the template's 40.
 */
export function monsterKillLines(
  gameData: GameData,
  template: MonsterTemplate | undefined,
  name: string,
  dropped: Currency | undefined,
): { toKiller: string[]; toRoom: string | null } {
  const toKiller: string[] = [];
  if (dropped) {
    // with the configurable top name (usrcurnm, "runic coins") for runic; the
    // other tiers are literals (driven: world/monsterDeathLoot.drivenDiff.test.ts, the runic tier-drop line, 7 coins).
    const DENOM_SHORT = ["copper", "silver", "gold", "platinum", currencyPluralName(4)] as const;
    const amounts = [dropped.copper, dropped.silver, dropped.gold, dropped.platinum, dropped.runic];
    for (let i = DENOM_SHORT.length - 1; i >= 0; i--) {
      if (amounts[i] > 0) toKiller.push(dllLine("1140:2f4", amounts[i], DENOM_SHORT[i]));
    }
  }
  const deathMsgId = template?.deathMsg ?? 0;
  const deathMsg = deathMsgId > 0 ? gameData.messages.get(deathMsgId) : undefined;
  // `_CHECK_KILL_MONSTER`: a template whose deathMsg names a record PRFs that record's line3 (`PRF("%s", msg + 0xa8)`)
  // and `_TELL_ROOM`s it to the whole room, the killer included, empty or not. deathMsg 0 (13 shipped monsters) or an id with no
  // record prints nothing: the DLL has no fallback line (driven: cmt.json k-dm0 / k-dm66 / k-dm64000 / k-dm2590,
  // SYS-melee-combat/kill-line-residuals; live: the practice dummy's empty deathMsg 66, combat-spells-school2-anchor).
  if (!deathMsg) return { toKiller, toRoom: null };
  const deathText = deathMsg.line3 ? formatMonsterDeath(deathMsg, template?.gender ?? 0) : "";
  toKiller.push(deathText);
  return { toKiller, toRoom: deathText };
}

/** `_CHECK_KILL_USER`'s first two lines (bold bright red): the victim's, and the room's "is dead" (the pipeline's respawn text follows). */
export function playerKilledLines(p: Pick<Player, "name">): { toUser: string; toRoom: string } {
  return { toUser: `\x1b[1;31;40m${dllLine("1118:113c")}`, toRoom: `\x1b[1;31;40m\r\n${givenName(p)} is dead.` };
}

/**
 * `_CHECK_KILL_USER` over a wiped slot with no lives (driven: monster-cast m215-energy1500): its kill line and the no-lives line.
 * opens with a CR, which the wire shows as CR LF.
 */
export function deletedKillLines(): [string, string] {
  return [`\x1b[1;31;40m${dllLine("1118:113c")}`, `\x1b[1;31;40m\r\n${dllLine("1118:12b2").slice(1)}`];
}

/**
 * The lines a deleted victim reads of one stretch of a monster's round (its `tell_user`s): each swing's line and damage-shield line, its own
 * hit-spell text (the wiped name is empty; not a summon's room display), an area cast's no-recipient blocks and another occupant's knock-down. Shared with the driven diff.
 */
export function deletedVictimLines(gameData: GameData, rng: Rng, event: CombatEvent): string[] {
  const template = event.monsterTemplateId ? gameData.monsters.get(event.monsterTemplateId) : undefined;
  if (!event.round || !template) return [];
  const name = event.monsterName ?? "something";
  const out: string[] = [];
  for (const atk of event.round.attacks) {
    for (const h of atk.playerShield ?? []) {
      const t = playerShieldText(gameData, h, name);
      if (t) out.push(t.user);
    }
    const line = atk.cast ? undefined : formatMonsterAttack(gameData, rng, name, atk, template, atk.slot ?? event.actionSlot ?? 0, template.gender ?? 0);
    if (line) out.push(line);
    const spell = atk.cast ?? atk.hitSpell;
    if (spell?.area) {
      for (const b of formatMonsterAreaHitSpell(gameData, spell, name)) {
        if (b.recipient === null || /drops to the ground/.test(b.toRoom[0] ?? "")) out.push(...b.toUser);
      }
    } else if (spell) {
      // (a Summon Creature's display is a `_TELL_ROOM` to the caster's room: the wiped slot, in room 0, never reads it)
      for (const b of formatMonsterHitSpell(gameData, spell, name, { name: "" }).blocks) if (!b.roomTell) out.push(...b.toUser);
    }
  }
  return out;
}

/** Server-capability seam the event router needs (supplied by `GameServer`). */
export interface CombatEventDeps {
  gameData: GameData;
  rng: Rng;
  playerSessions: Map<number, Session>;
  /** `acted`: players the line shows acting or acted on, by id (party-sneak-member-seen-acting; net/server broadcastToRoom). */
  broadcastToRoom(player: Player, text: string, excludeSelf?: boolean, level?: number, acted?: readonly number[]): void;
  /** A line to everyone in a room (`roomText`: a pet's swing at a monster, combat/monsterVsMonster.ts). */
  sendToRoom(room: RoomCoords, text: string): void;
  executePlayerDeath(session: Session, cause?: string, striker?: number): void;
  /** `stop_following(unum, -1)`: the player's followers stop and his party breaks up (commands/party.ts `stopFollowing(io, p, null)`). */
  disbandParty?(player: Player): void;
  /** The connection still reading a deleted character's round (`Session.deletedCharacter`), if any. */
  deletedSession?(playerId: number): Session | undefined;
  /** F-262: a bare colour tell (no text) is each reader's prompt again: everyone in `room` but `except`. */
  promptRoom?(room: RoomCoords, except?: Player): void;
}

export class CombatEventRouter {
  constructor(private deps: CombatEventDeps) {}

  /** A line of a round's narration for one reader: F-262's bare arrival tell (a summon of a message-66 monster) is a prompt redraw, not text. */
  /** `attack`: tag this line as the victim's attack line (v15-attack-cue). Returns whether the tag is still owed (a bare prompt carries none). */
  private sayTo(session: Session, line: string, attack = false): boolean {
    if (line === BARE_ARRIVAL_TELL) {
      session.sendPrompt();
      return attack;
    }
    session.sendText(line, undefined, attack);
    return false;
  }

  /** The same line told to the victim's room (everyone but the victim). */
  private sayToRoomOf(player: Player, line: string, level?: number): void {
    if (line === BARE_ARRIVAL_TELL) this.deps.promptRoom?.(player.room, player);
    else this.deps.broadcastToRoom(player, line, true, level);
  }

  /** The same line told to a room outright. */
  private sayToRoom(where: RoomCoords, line: string): void {
    if (line === BARE_ARRIVAL_TELL) this.deps.promptRoom?.(where);
    else this.deps.sendToRoom(where, line);
  }

  /**
   * What a round tells once its victim's character is deleted (F-290: a text block's inline `check_kill_user` with no lives left, and `attack_monster_user`
   * goes on over the wiped slot). The DLL's `tell_user` of that stretch goes to the main-menu connection the character left
   * (SYS-monster-spellcasting/deleted-char-tail-text: the web wizard has no screen for it), and a swing's or script's room line to room 0 / map 0
   * where nobody stands. A cast's display is `_TELL_ROOM`ed to the CASTER's room with the wiped name (empty), which the room's players do read
   * (the finger-pointing display line 2 with its target hole empty), as does an area cast's per-target display and a summon's arrival.
   */
  private tellCasterRoomOnly(event: CombatEvent): void {
    const monsterTemplate = event.monsterTemplateId ? this.deps.gameData.monsters.get(event.monsterTemplateId) : undefined;
    const where = event.monsterRoom;
    if (!event.round || !monsterTemplate || !where) return;
    const name = event.monsterName ?? "something";
    for (const atk of event.round.attacks) {
      const spell = atk.cast ?? atk.hitSpell;
      if (!spell) continue;
      if (spell.area) {
        for (const b of formatMonsterAreaHitSpell(this.deps.gameData, spell, name)) {
          if (b.recipient === null) {
            for (const l of b.toRoom) this.sayToRoom(where, l);
            continue;
          }
          const other = this.deps.playerSessions.get(b.recipient.id);
          if (other) {
            let cue = true; // v15-attack-cue: an area cast hits this player too, its first line is their attack line
            for (const l of b.toUser) cue = this.sayTo(other, l, cue);
          }
          if (b.toUser.length > 0) other?.sendPrompt();
          for (const l of b.toRoom) this.sayToRoomOf(b.recipient, l);
        }
      } else {
        const text = formatMonsterHitSpell(this.deps.gameData, spell, name, { name: "" });
        for (const b of text.blocks) {
          if (b.script) continue; // a script's own lines tell the victim's room (0 / 0)
          for (const l of b.toRoom) this.sayToRoom(where, l);
        }
      }
    }
  }

  /**
   * SYS-monster-spellcasting/deleted-char-tail-text (owner ruling 2026-10-23): the deleted victim's own `tell_user`s of a stretch after its
   * deletion, which the DLL sends to the main-menu connection the character left (`U:0`), then the wiped record's prompt (statline 0: `>`).
   * Its room lines go to room 0 / map 0 and a knock-down is a `_TELL_ROOM` there, so it reads neither. Diffed: monsterCast.drivenTrace.test.ts.
   */
  private tellDeletedVictim(session: Session, event: CombatEvent): void {
    const wiped = session.deletedCharacter;
    if (!wiped) return;
    for (const l of deletedVictimLines(this.deps.gameData, this.deps.rng, event)) {
      if (l === BARE_ARRIVAL_TELL) session.sendPromptFor(wiped);
      else session.sendText(l);
    }
    session.sendPromptFor(wiped);
  }

  handleCombatEvent(event: CombatEvent): void {
    if (event.type === "roomText") {
      if (event.room && event.text !== undefined) this.deps.sendToRoom(event.room, event.text);
      return;
    }
    if (event.type === "monsterAttack" && event.afterDeletion) {
      this.tellCasterRoomOnly(event);
      const tail = this.deps.deletedSession?.(event.playerId);
      if (tail) this.tellDeletedVictim(tail, event);
      return;
    }
    const session = this.deps.playerSessions.get(event.playerId);
    if (!session) {
      // a second kill over the wiped slot (F-290): `_CHECK_KILL_USER`'s own lines still reach the deleted character's connection
      const tail = event.type === "playerDeath" ? this.deps.deletedSession?.(event.playerId) : undefined;
      if (tail) for (const l of deletedKillLines()) tail.sendText(l);
      return;
    }
    const name = event.monsterName ?? "something";
    const monsterTemplate = event.monsterTemplateId
      ? this.deps.gameData.monsters.get(event.monsterTemplateId)
      : undefined;
    const monsterGender = monsterTemplate?.gender ?? 0;

    switch (event.type) {
      case "playerAttack":
        if (event.round) {
          const player = session.player;
          const weaponTemplate = player?.weapon
            ? this.deps.gameData.items.get(player.weapon.templateId)
            : undefined;
          const cls = player ? this.deps.gameData.classes.get(player.classId) ?? null : null;
          // F-030: render with the effective attack type (a Mystic's plain attack
          // is a martial Punch). F-026: barehand non-martial still renders "punch".
          const atkType = player ? effectiveAttackType(player, cls, weaponTemplate ?? null) : AttackType.Normal;
          const playerName = player ? givenName(player) : ""; // the room line names the given name (live g5lock: "Hwarriorc punches...")
          // F-108: each swing renders with the type it ACTUALLY used (a backstab's later swings are 5), and the fighter is
          // rebuilt for every blow, so each swing picks its verbs once for both its lines.
          const lines = event.round.attacks.map((atk) =>
            formatPlayerSwing(playerSwingVerbs(this.deps.gameData, this.deps.rng, atk.attackType ?? atkType, weaponTemplate), playerName, name, atk));
          // F-239: a SMASH-downed target that gets up at the round's start tells the swinger, then the room
          if (event.round.rose) session.sendText(risesText(name));
          if (player && event.round.rose) this.deps.broadcastToRoom(player, risesText(name), true);
          // swing by swing, the swinger's lines then the room's (separate recipients), then the swing's Auto Use casts (their own
          // tells and room lines, after the blow's lines)
          event.round.attacks.forEach((atk, i) => {
            // the monster's damage shield is told before the swing's own line (combat/damageShield.ts)
            for (const h of atk.shield ?? []) session.sendText(shieldText(this.deps.gameData, h, "").user);
            if (lines[i]) {
              session.sendText(lines[i]!.user);
              // each hit, glance and plain miss is its own tell with the prompt (`prf_prompt` + `tell_user`
              // live s124: "[HP=30]:" after every punch); a dodge's line has none (:3113), nor the rise / smash / shield lines
              if (atk.result !== AttackResult.Dodge) session.sendPrompt();
            }
            if (atk.smashed) session.sendText(smashedText(name)); // F-239: the room is told first, then the swinger
            if (player) {
              for (const h of atk.shield ?? []) {
                const shieldLine = shieldText(this.deps.gameData, h, playerName).room;
                if (shieldLine) this.deps.broadcastToRoom(player, shieldLine, true);
              }
              if (lines[i]) this.deps.broadcastToRoom(player, lines[i]!.room, true, zeroDamageLevel(atk), [player.id]); // `_ATTACK_USER_MONSTER` 27494; the swinger acted
              if (atk.smashed) this.deps.broadcastToRoom(player, smashedText(name), true);
            }
            for (const flush of atk.castText ?? []) flush();
          });
        }
        // no closing prompt: `attack_user_monster` ends the round with `engage_autocombat` only
        break;

      case "monsterAttack":
        // `_ATTACK_MONSTER_USER` calls `_STOP_USERS_EXIT` before the hit roll: a monster's
        // round interrupts a pending quit, hit or miss; both `monster_cast` callers sit in this round.
        // `_CAST_USER_TARGET` interrupts in castUserTargetHooks.ts (live s170); PvP melee waits on its unbuilt path:
        // SYS-quit-reroll-disconnect/quit-interrupt-casts.
        stopUsersExit(session);
        if (event.round && monsterTemplate) {
          const slot = event.actionSlot ?? 0;
          // F-156: a swing's on-hit spell text follows ITS narration (live: "...for 1 damage!" then
          // line 2), victim first, then the room.
          for (const atk of event.round.attacks) {
            // A type-2 slot's `_MONSTER_CAST` stands in for the swing: its text, no swing line.
            const line = atk.cast
              ? undefined
              : formatMonsterAttack(this.deps.gameData, this.deps.rng, name, atk, monsterTemplate, atk.slot ?? slot, monsterGender);
            if (atk.rose) session.sendText(risesText(name)); // F-239: before the strike, the victim then the room
            for (const h of atk.playerShield ?? []) {
              const t = playerShieldText(this.deps.gameData, h, name);
              if (t) session.sendText(t.user);
            }
            // Each swing, hit or miss, is its own tell with the prompt (`prf_prompt` + `tell_user`, and the
            // miss texts after it; live s180 "[HP=n]:" after every swing); the rise and shield lines above carry none.
            // v15-attack-cue: the swing (hit or miss) is the victim's attack line; a cast slot's first delivered line stands in for it
            if (line) {
              session.sendText(line, undefined, true);
              session.sendPrompt();
            }
            let castCue = !!atk.cast;
            const spell = atk.cast ?? atk.hitSpell;
            if (spell?.area) {
              // An area cast: the victim's own block here, everyone else's after the swing's room line (below).
              for (const b of formatMonsterAreaHitSpell(this.deps.gameData, spell, name)) {
                if (b.recipient !== session.player && b.recipient !== null) continue;
                for (const l of b.toUser) castCue = this.sayTo(session, l, castCue);
                if (b.toUser.length > 0 && b.toUser[b.toUser.length - 1] !== BARE_ARRIVAL_TELL) session.sendPrompt();
              }
            } else if (spell && session.player) {
              // each display (`monster_display_spell_success`) and the resisted / failed text end in the prompt (
              // 3416/3439); a text block's lines are its own commands' tells
              const moved = !!event.monsterRoom && roomKey(event.monsterRoom) !== roomKey(session.player.room);
              for (const b of formatMonsterHitSpell(this.deps.gameData, spell, name, session.player).blocks) {
                // a summon's display is a `_TELL_ROOM` to the caster's room: a victim respawned elsewhere (F-290) does not read it (driven:
                // attack-cast.json m215-energy1500-lives2-summon-*; the caster's room still does, below)
                if (b.roomTell && moved) continue;
                for (const l of b.toUser) castCue = this.sayTo(session, l, castCue);
                if (!b.script && b.toUser.length > 0 && b.toUser[b.toUser.length - 1] !== BARE_ARRIVAL_TELL) session.sendPrompt();
              }
            }
            // `knock_out_user` tells the whole room with the prompt, the fallen player too
            for (const down of [spell?.knockedDown, atk.knockedDown]) {
              if (!down || !session.player) continue;
              session.sendText(knockDownLine(session.player)); // the cast's tail, then the swing loop's
              session.sendPrompt();
            }
          }
          // F-239: got up on a strike the energy test then dropped (resolveMonsterRound's `lateRose`)
          if (event.round.rose) {
            session.sendText(risesText(name));
            if (session.player) this.deps.broadcastToRoom(session.player, risesText(name), true);
          }
          if (session.player) {
            const targetName = givenName(session.player); // live: the rat's lunge line, line 3 shape, with this name
            for (const atk of event.round.attacks) {
              const roomLine = atk.cast
                ? undefined
                : formatMonsterAttackRoom(this.deps.gameData, this.deps.rng, name, targetName, atk, monsterTemplate, atk.slot ?? slot, monsterGender,
                    session.player.gender === 1 ? 2 : 1); // Gender.Female / Gender.Male (the record's F / M)
              if (atk.rose) this.deps.broadcastToRoom(session.player, risesText(name), true);
              for (const h of atk.playerShield ?? []) {
                const t = playerShieldText(this.deps.gameData, h, name);
                if (t) this.deps.broadcastToRoom(session.player, t.room, true); // TRN_ALWAYS
              }
              if (roomLine) this.deps.broadcastToRoom(session.player, roomLine, true, zeroDamageLevel(atk), [session.player.id]); // `_ATTACK_MONSTER_USER` 28346; names the victim
              const spell = atk.cast ?? atk.hitSpell;
              if (spell?.area) {
                // `_MONSTER_DISPLAY_SPELL_SUCCESS` per target: `_TELL_USER` to it, `_TELL_ROOM` to the rest.
                for (const b of formatMonsterAreaHitSpell(this.deps.gameData, spell, name)) {
                  if (b.recipient === null) {
                    // a no-player display (a summon's "everyone"): the room's copy, the victim read it above
                    for (const l of b.toRoom) this.sayToRoomOf(session.player, l);
                    continue;
                  }
                  // each target's `check_kill_user` (its followers let go) runs before its `knock_out_user` line
                  if (b.knockDown) this.deps.disbandParty?.(b.recipient);
                  if (b.recipient !== session.player) {
                    const other = this.deps.playerSessions.get(b.recipient.id);
                    if (other) {
                      let cue = true; // v15-attack-cue: an area cast hits this player too
                      for (const l of b.toUser) cue = this.sayTo(other, l, cue);
                    }
                    if (b.toUser.length > 0) other?.sendPrompt();
                  }
                  for (const l of b.toRoom) this.sayToRoomOf(b.recipient, l);
                }
              } else if (spell) {
                const text = formatMonsterHitSpell(this.deps.gameData, spell, name, session.player);
                // A resisted or failed cast's room line is `_TELL_ROOM` level 10 (`_MONSTER_CAST` 24002 / 24131);
                // a landed spell's is level 0.
                const level = spell.kind === "resisted" || spell.kind === "missed" ? ROOM_LEVEL_MEDIUM : 0;
                for (const b of text.blocks) {
                  for (const l of b.toRoom) {
                    // a cast's display tells the CASTER's room, a script's own lines the victim's: after a text block's inline death (F-290,
                    // SYS-monster-spellcasting/script-kill-continues) the victim has been moved and the monster's room reads the display
                    // (the level gate is not applied there)
                    if (!b.script && event.monsterRoom && roomKey(event.monsterRoom) !== roomKey(session.player.room)) this.sayToRoom(event.monsterRoom, l);
                    else this.sayToRoomOf(session.player, l, level);
                  }
                }
              }
              // `check_kill_user` lets the followers go inside the round, before its next swing (the round's end call is then a no-op): a cast
              // runs it before `knock_out_user`, a swing after (live s194: the knock-down
              // line, the no-longer-following line, then the round's second swing)
              if (spell?.knockedDown) {
                this.deps.disbandParty?.(session.player);
                this.deps.broadcastToRoom(session.player, knockDownLine(session.player), true);
              }
              if (atk.knockedDown) {
                this.deps.broadcastToRoom(session.player, knockDownLine(session.player), true);
                this.deps.disbandParty?.(session.player);
              }
            }
          }
        }
        break;

      case "monsterDeath": {
        // `_CHECK_KILL_MONSTER`'s lines (`monsterKillLines`): F-094 currency first, killer only; a killerless death CLRPRFs
        // the lot, which is why the reaper path prints nothing (monsterDeath.ts).
        const lines = monsterKillLines(this.deps.gameData, monsterTemplate, name, event.droppedCurrency);
        for (const l of lines.toKiller) session.sendText(l);
        if (lines.toRoom !== null && session.player) {
          this.deps.broadcastToRoom(session.player, lines.toRoom, true);
        }
        if (event.xpRefused) {
          // DLL, emitted by `_ADD_EXPERIENCE` in the gain line's slot (oracle fixture
          // ninja/f108-f115-backstab-config-a-squirrel-ac5-bsdef0.json).
          session.sendText(dllLine("1118:77e"));
        } else if (event.xpAwarded) {
          session.sendText(dllLine("1118:85f", xpGainShown(event.xpAwarded)));
        }
        // F-027 (oracle: death -> XP -> '*Combat Off*'): the kill auto-disengages
        // combat. autocombat clears the player's target before this event fires,
        // so emit the disengage line when the player is no longer fighting.
        if (session.player && session.player.combatTarget === null) {
          session.sendText(`\x1b[0;33m${dllLine("1188:484")}`);
        }
        session.sendPrompt();
        break;
      }

      case "playerConfused":
        // `check_confusion` in the round: the player's line has no prompt; the room's tell carries theirs.
        for (const line of event.toUser ?? []) session.sendText(line);
        if (session.player && event.text !== undefined) this.deps.broadcastToRoom(session.player, event.text, true);
        break;

      case "combatBroken":
        // `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)`: *Combat Off*, then `_PRF_PROMPT` (a downed or afraid swinger, combat/autocombat.ts)
        session.sendText(`\x1b[0;33m${dllLine("1188:484")}`);
        session.sendPrompt();
        break;

      case "xpShare": {
        // Another fighter of the killed monster (`_DISTRIBUTE_EXPERIENCE`, SYS-party/xp-split): `_ADD_EXPERIENCE`'s
        // gain line (or its refusal) with its prompt, then `_DISPLAY_AUTOCOMBAT_BROKEN`'s *Combat Off*.
        if (event.xpRefused) {
          session.sendText(dllLine("1118:77e"));
        } else if (event.xpAwarded) {
          session.sendText(dllLine("1118:85f", xpGainShown(event.xpAwarded)));
        }
        session.sendPrompt();
        if (event.keepsCombat) break; // a no-target caster's share: no _KILL_AUTOCOMBAT
        session.sendText(`\x1b[0;33m${dllLine("1188:484")}`);
        session.sendPrompt();
        break;
      }

      case "playerIncapacitated": {
        if (event.alreadyShown) break; // printed in the round's narration, after the entry that dropped the player
        // DLL: broadcasts to entire room including player (3rd person)
        // Vanilla ANSI: white on red background + BEL
        const incapMsg = knockDownLine(session.player!);
        session.sendText(incapMsg);
        this.deps.broadcastToRoom(session.player!, incapMsg, true);
        session.sendPrompt();
        break;
      }

      case "partyBroken": {
        this.deps.disbandParty?.(session.player!);
        break;
      }

      case "playerDeath": {
        // DLL: bold bright red, then executePlayerDeath sends respawn text
        const killed = playerKilledLines(session.player!);
        session.sendText(killed.toUser);
        this.deps.broadcastToRoom(session.player!, killed.toRoom, true);
        this.deps.executePlayerDeath(session, event.monsterName, event.monsterTemplateId);
        break;
      }
    }
  }
}
