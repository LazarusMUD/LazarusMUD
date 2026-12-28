/** `_MONSTER_CAST` after its first draw, on one victim. Moved whole from combat/monsterHitSpell.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Player } from "../../types/player.js";
import type { GameData, SpellTemplate } from "../../types/templates.js";
import type { Rng } from "../../util/rng.js";
import { DEFAULT_DEATH_THRESHOLD } from "../../types/common.js";
import { getAbility, hasAbility } from "../../player/abilities.js";
import { noteGiven } from "../../world/spellGave.js";
import { addStatAbility, applyMonsterCastSpell, recalc, terminatePlayerSpell } from "../../world/timedEffects.js";
import { u16 } from "../../util/int16.js";
import type { MonsterHitSpellOptions, SlotTerms, MonsterHitSpellOutcome } from "./types.js";
import { isAreaTarget, abilitiesOf, ABILITY_MAGIC_IMMUNITY, wornItemNegates, resistRoll, payHalf, magnitudeRoll, resistance, scaledDuration, NOOP_DISPATCH_IDS, HANDLER_DISPATCH_IDS, resistedDamage, ABILITY_RESIST_GATE, ABILITY_POISON_IMMUNITY } from "./shared.js";
import { castArea } from "./area.js";

/** `_MONSTER_CAST` after its first draw: slot -1 (`terms` undefined) or a slot cast. */
export function castCore(
  spell: SpellTemplate,
  player: Player,
  gameData: GameData,
  rng: Rng,
  opts: MonsterHitSpellOptions,
  terms: SlotTerms | undefined,
): MonsterHitSpellOutcome {
  const spellId = spell.id;
  if (isAreaTarget(spell.target)) return castArea(spell, gameData, rng, opts.occupants ?? [player], { ...opts, victim: player }, terms);

  let ab = abilitiesOf(gameData, player);
  const out: MonsterHitSpellOutcome = { spellId, kind: "silent", displays: [], damage: 0, killed: false, result: 1 };

  // 2. Immunity, the energy test (slot casts), and the resist roll (only on a passed cast-chance roll).
  let resisted = spell.level < getAbility(ab, ABILITY_MAGIC_IMMUNITY);
  // Every return 1 leaves through, `_CALCULATE_SECONDARY_STATS(usrnum, 2)`; a kill (2) and a failed ADD
  // (0) return before it.
  if (terms && u16(terms.caster.energy) < u16(terms.cost)) {
    recalc(gameData, player);
    return { ...out, kind: "noenergy" };
  }
  const hit = terms ? terms.roll < terms.accuracy : true;
  // a worn item that negates the spell resists first, with no roll and whether or not the cast passed
  if (wornItemNegates(gameData, player, spellId)) resisted = true;
  else if (hit && resistRoll(spell, player, ab, rng)) resisted = true;
  if (resisted) {
    payHalf(terms);
    recalc(gameData, player);
    return { ...out, kind: "resisted" };
  }
  if (!hit) {
    payHalf(terms);
    recalc(gameData, player);
    return { ...out, kind: "missed" };
  }
  if (terms) terms.caster.energy -= terms.cost;

  // 3. Magnitude (scaled by the cast level at slot >= 0).
  const level = terms?.castLevel ?? 0;
  const r = magnitudeRoll(spell, rng, level);
  const mag = Math.trunc(((100 - resistance(spell, ab)) * r) / 100);
  const duration = scaledDuration(spell, terms ? level : 0);

  // 4. The ability walk. The handlers' own duration-0 tests read the raw spell duration: no-finding: no type-2 slot
  // in the content scales a raw-0 duration above 0 (census 2026-10-14), so raw and scaled agree on every test.
  const threshold = opts.deathThreshold ?? DEFAULT_DEATH_THRESHOLD;
  let hp = opts.hpBefore ?? player.hp;
  let added = false;
  /** The gated ADD; false = the cast ends here (ADD returned < 0). */
  /** `extend` = the ADD's renew flag: 0 for the stat handlers 44-49, else 1. */
  const add = (power: number, extend = true): boolean => {
    if (added || duration === 0) return true;
    const stored = applyMonsterCastSpell(gameData, player, { spellId, power, duration }, extend);
    if (stored === "full" || stored === "active") {
      if (terms) terms.caster.energy += terms.cost; // the refund, then return 0
      out.result = 0;
      return false;
    }
    out.displays.push(power);
    added = true;
    return true;
  };
  const hurt = (dmg: number, power: number): boolean => {
    hp -= dmg;
    out.damage += dmg;
    out.checkedKill = true;
    if (hp <= 0) out.checkedKillDown = true; // this handler's `check_kill_user` finds him at HP <= 0 (followers let go)
    out.displays.push(power);
    if (hp < 1 && hp <= threshold) {
      out.killed = true;
      out.result = 2;
    } else if (hp <= 0 && hp + dmg > 0) out.knockedDown = true; // (driven: two lines with the swing's)
    return !out.killed;
  };

  for (const a of spell.abilities) {
    if (NOOP_DISPATCH_IDS.has(a.id)) continue;
    const power = a.value !== 0 ? a.value : mag;
    let goOn = true;
    switch (HANDLER_DISPATCH_IDS.has(a.id) ? a.id : -1) {
      case 1:
        goOn = spell.duration === 0 ? hurt(power, power) : add(power);
        break;
      case 8:
        if (spell.duration === 0) {
          if (opts.caster) opts.caster.hp = Math.min(opts.caster.hp + power, opts.caster.maxHp);
          goOn = hurt(power, power);
        }
        break;
      case 17:
        goOn = hurt(resistedDamage(power, u16(player.spellAccuracy), hasAbility(ab, ABILITY_RESIST_GATE)), power);
        break;
      case 19:
        if (hasAbility(ab, ABILITY_POISON_IMMUNITY)) break;
        goOn = add(power);
        if (goOn) {
          player.poison = Math.max(player.poison ?? 0, power);
          added = true;
        }
        break;
      case 44:
      case 45:
      case 46:
      case 47:
      case 48:
      case 49:
        // .. (one handler per stat): duration != 0 -> the gated ADD, then the live stat += power and
        // `_CALCULATE_SECONDARY_STATS`; reversed by the termination (world/timedEffects.ts). These handlers ADD with renew 0
        // (`monster_cast` ABL_STRENGTH, and 4312-4502 for the other five): the same spell still on the
        // player refuses the recast (energy refunded, cast over), so a drain is written once per slot and the expiry undoes it.
        if (spell.duration === 0) break;
        goOn = add(power, false);
        if (goOn) {
          added = true;
          addStatAbility(player, a.id, power);
          noteGiven(player, spellId, spell, a.id);
          recalc(gameData, player);
        }
        break;
      case 11: // Alter Energy: without a duration the player's energy changes now (displayed); else the gated ADD
        if (duration === 0) { player.energy += power; out.displays.push(power); } else goOn = add(power);
        break;
      case 15: // Alter Hunger / 16 Alter Thirst (no display without a duration)
      case 16:
        if (duration === 0) {
          if (a.id === 15) player.hunger = (player.hunger ?? 0) + power;
          else player.thirst = (player.thirst ?? 0) + power;
        } else goOn = add(power);
        break;
      case 18: // Heal: without a duration up to the player's maximum (the display shows what was healed); else the gated ADD
        if (duration === 0) {
          const healed = hp + power > player.maxHp ? player.maxHp - hp : power;
          hp += healed;
          out.damage -= healed;
          out.displays.push(healed);
        } else goOn = add(power);
        break;
      case 23: // Kill Dead / 26 Detect Magic: nothing to a player
      case 26:
        break;
      case 12: {
        // 4008: Summon Creature without a duration: the room is told "everyone" (once, until a handler set `added`)
        // then the monster numbered by the ability value is generated in the caster's room (forced, index range = the caster's own
        // generation index) and follows the player (not as a friend): the lock is the player's NAME copied to +0x1a, so over a deleted
        // character's wiped slot (empty name) it locks nobody (driven: attack-cast.json m215-energy1500-lives{0,1}-summon-t{0,6,8}).
        if (duration !== 0) break;
        const shown = added ? { at: out.displays.length, power, name: "", tail: [] as string[], silent: true } : { at: out.displays.length, power, name: "everyone", tail: [] as string[] };
        (out.roomDisplays ??= []).push(shown);
        shown.tail.push(...(opts.summon?.(power, { ...(player.name ? { follow: player } : {}), genIndex: opts.genIndex ?? 0 }) ?? []));
        break;
      }
      case 95: {
        // 4130: Slay (spell base duration 0): exactly the damage that takes the player one point below the death threshold
        if (spell.duration !== 0) break;
        const v = hp >= 0 ? hp - threshold + 1 : 0 - threshold;
        goOn = hurt(v, v);
        break;
      }
      case 148: {
        // ABL_TEXTBLOCK: the victim performs the block as a special command (a WCCTEXT script: its messages
        // casts, summons, tests and takes), the ability value or the rolled value naming it. The script reads and writes the
        // victim's HP as it stands in the cast (the earlier damage taken); what it did is the cast's damage. A host that
        // finds the block unrunnable at this point (a rolled value outside the checked range) does nothing.
        if (!opts.runTextBlock || (opts.textBlockLive && !opts.textBlockLive(power))) break;
        const real = player.hp;
        player.hp = hp;
        const run = opts.runTextBlock(player, power);
        const after = player.hp;
        player.hp = real;
        out.damage += hp - after;
        hp = after;
        (out.scripts ??= []).push({ at: out.displays.length, toUser: run.toUser, toRoom: run.toRoom, ...(run.knockedDown ? { knockedDown: true } : {}), ...(run.killed ? { killed: true } : {}) });
        if (run.killed) {
          if (!opts.scriptKill) {
            // no pipeline to run inline: the cast ends here (the pure tests; production always wires the hook)
            out.killed = true;
            out.result = 2;
            goOn = false;
            break;
          }
          // F-290: the script's `check_kill_user` ran the death pipeline inline and `monster_cast` returns 1, not 2 (it never sees the
          // kill): the walk goes on over the victim as the pipeline left him (the abilities below the 148).
          player.hp = hp;
          const partial: MonsterHitSpellOutcome = {
            ...out,
            kind: out.displays.length > 0 ? "applied" : out.kind,
            displays: [...out.displays],
            ...(out.scripts ? { scripts: [...out.scripts] } : {}),
            ...(out.terminations ? { terminations: [...out.terminations] } : {}),
            ...(out.roomDisplays ? { roomDisplays: [...out.roomDisplays] } : {}),
          };
          out.displays = [];
          out.damage = 0;
          out.kind = "silent";
          delete out.scripts;
          delete out.terminations;
          delete out.roomDisplays;
          delete out.knockedDown;
          player = opts.scriptKill(partial) ?? player;
          hp = player.hp;
          ab = abilitiesOf(gameData, player);
        }
        break;
      }
      case 73:
        // dispel: duration 0 only. Display first, then every occupied slot is cleared and
        // terminated (flag 1) in slot order; no kill check follows.
        if (spell.duration !== 0) break;
        out.displays.push(power);
        for (let k = 0; k < player.activeSpells.length; k++) {
          const slot = player.activeSpells[k];
          if (slot == null) continue;
          player.activeSpells[k] = null;
          if (!gameData.spells.has(slot.spellId)) continue;
          const t = terminatePlayerSpell(gameData, player, slot, { recast: true, rng });
          (out.terminations ??= []).push({ spellId: slot.spellId, afterDisplays: out.displays.length, ...t });
          if (t.recastSpellId) opts.recast?.(player, t.recastSpellId);
        }
        break;
      default: // 150 (duration != 0) and every id outside the table
        goOn = add(power);
    }
    if (!goOn) break;
  }

  if (out.displays.length > 0) out.kind = "applied";
  if (out.result === 1) recalc(gameData, player);
  return out;
}
