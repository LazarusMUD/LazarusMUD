/** `_MONSTER_CAST_AREA` at slot -1 for the supported area set. Moved whole from combat/monsterHitSpell.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Player } from "../../types/player.js";
import type { GameData, SpellTemplate } from "../../types/templates.js";
import type { Rng } from "../../util/rng.js";
import { DEFAULT_DEATH_THRESHOLD } from "../../types/common.js";
import { hasAbility } from "../../player/abilities.js";
import { applyMonsterCastSpell, recalc, terminatePlayerSpell } from "../../world/timedEffects.js";
import { alignmentDraw, genrnd } from "../resolve.js";
import { s16, u16 } from "../../util/int16.js";
import type { MonsterHitSpellOptions, SlotTerms, MonsterHitSpellOutcome, MonsterHitSpellArea } from "./types.js";
import { wornItemNegates, resistRoll, abilitiesOf, payHalf, magnitudeRoll, AREA_UNSPLIT_TARGETS, AREA_ROOM_ADD_TARGETS, areaResist, resistedDamage, ABILITY_RESIST_GATE, scaledDuration, addSpellEffectToMonster, AREA_NOOP_IDS, ABILITY_POISON_IMMUNITY, AREA_TABLE_IDS } from "./shared.js";

/** `_MONSTER_CAST_AREA` at slot -1 for the supported area set (header a.-e.), after draw 1. */
export function castArea(
  spell: SpellTemplate,
  gameData: GameData,
  rng: Rng,
  occupants: Player[],
  opts: MonsterHitSpellOptions & { victim?: Player },
  terms: SlotTerms | undefined,
): MonsterHitSpellOutcome {
  const area: MonsterHitSpellArea = { targets: [], displays: [], hurt: [], result: 0 };
  const out: MonsterHitSpellOutcome = { spellId: spell.id, kind: "silent", displays: [], damage: 0, killed: false, area, result: 0 };
  // a. the accuracy roll: inert at slot -1 (100), a real cast chance at slot >= 0 (tmpl+0x132)
  let roll = 100;
  if (terms) roll = genrnd(rng, 0, 100);
  else alignmentDraw(rng, 0, 100);
  if (terms && u16(terms.caster.energy) < u16(terms.cost)) return { ...out, kind: "noenergy", result: 1 };
  // b. the worn-item test, then the roll; a counted player is marked, a resisting one KEEPS any earlier mark
  for (const p of occupants) {
    if (wornItemNegates(gameData, p, spell.id) || resistRoll(spell, p, abilitiesOf(gameData, p), rng)) continue;
    area.targets.push(p);
    p.castMark = true;
  }
  if (area.targets.length === 0) return out;
  if (terms && !(roll < terms.accuracy)) {
    payHalf(terms); // -30b3: no text
    return { ...out, kind: "missed", result: 1 };
  }
  if (terms) terms.caster.energy -= terms.cost;
  const r = magnitudeRoll(spell, rng, opts.castLevelWord ?? 0); // c. (: scaled with no slot test)
  const per = AREA_UNSPLIT_TARGETS.has(spell.target) ? r : Math.trunc(r / area.targets.length);
  // The room paths read the RAW duration (34d5 / 2c4b); only the monster-self slot (4276) takes the scaled one.
  const timed = spell.duration !== 0;
  const room = AREA_ROOM_ADD_TARGETS.has(spell.target);
  const threshold = opts.deathThreshold ?? DEFAULT_DEATH_THRESHOLD;
  const hp = new Map<Player, number>(occupants.map((p) => [p, p === opts.victim ? (opts.hpBefore ?? p.hp) : p.hp]));
  /**
   * player+0x7ae & 0x10 (`castMark`): every handler loop and the room ADD walk the room's players and act on the MARKED ones. Nothing
   * in the monster path clears a mark but the dispel pre-pass, so a player an earlier cast marked is acted on even when this cast's
   * count let him resist (ff.); `per` still divides by this cast's count.
   */
  const marked = new Set(occupants.filter((p) => p.castMark));
  let added = false;
  let killed = false;

  // The dispel pre-pass, room targets only: per ability 122 / 153 with a value, every marked
  // player's slots holding that spell id are cleared (no record: just cleared) and terminated
  // (`_PERFORM_SPELL_TERMINATION_PLAYER`, recast flag = id is 122), the first one behind this cast's success display
  // (power = the rolled magnitude), and that player is unmarked: no later handler, ADD or recalc reaches it.
  // `added` is cleared after each pass (3440).
  if (room) {
    for (const a of spell.abilities) {
      if ((a.id !== 122 && a.id !== 153) || a.value === 0) continue;
      for (const p of occupants) {
        if (!marked.has(p)) continue;
        for (let k = 0; k < p.activeSpells.length; k++) {
          const slot = p.activeSpells[k];
          if (slot == null || slot.spellId !== a.value) continue;
          p.activeSpells[k] = null;
          if (!gameData.spells.has(slot.spellId)) continue;
          if (!added) area.displays.push({ player: p, power: r });
          added = true;
          const t = terminatePlayerSpell(gameData, p, slot, { recast: a.id === 122, rng });
          if (t.wearOff) area.displays.push({ player: p, power: 0, wearOff: t.wearOff });
          if (t.recastSpellId) opts.recast?.(p, t.recastSpellId);
          recalc(gameData, p);
          marked.delete(p);
          p.castMark = false;
        }
      }
      added = false;
    }
  }

  /** `_MONSTER_ADD_DURATION_SPELL_TO_ROOM` (2c4b); false = return 0 (the first ADD failed before any success). */
  const roomAdd = (): boolean => {
    let landed = false;
    for (const p of occupants) {
      if (!marked.has(p)) continue;
      const power = areaResist(spell, abilitiesOf(gameData, p), per);
      const stored = applyMonsterCastSpell(gameData, p, { spellId: spell.id, power, duration: spell.duration });
      if (stored === "applied") {
        area.displays.push({ player: p, power });
        landed = true;
      } else if (!landed) return false;
    }
    return true;
  };
  /** The damage loop over the flagged targets: R, then (17) the +0xc2 modifier, then K. */
  const damageAll = (id: number): void => {
    for (const p of occupants) {
      if (!marked.has(p)) continue;
      const ab = abilitiesOf(gameData, p);
      let d = areaResist(spell, ab, per);
      if (id === 17) d = resistedDamage(d, u16(p.spellAccuracy), hasAbility(ab, ABILITY_RESIST_GATE));
      const left = (hp.get(p) ?? p.hp) - d;
      hp.set(p, left);
      area.hurt.push({ player: p, damage: d });
      if (id === 8 && opts.caster) opts.caster.hp = Math.min(opts.caster.hp + d, opts.caster.maxHp); // 3c1d
      if (!added) area.displays.push({ player: p, power: d });
      if (left < 1 && left <= threshold) { // _CHECK_KILL_USER -> [bp-0x35]
        killed = true;
        (area.deaths ??= []).push({ player: p, afterDisplays: area.displays.length });
      }
      else if (left <= 0 && left + d > 0) area.displays.push({ player: p, power: 0, knockDown: true });
    }
  };

  // d. the ability walk; every handler below exits through 45cd (`added` set) unless noted.
  // the self types (1, 2, 4, 6) act on the monster, the room types on the marked players; 7 and 8 do nothing.
  const selfType = [1, 2, 4, 6].includes(spell.target);
  /** `duration` of the source: raised by the slot's cast level (slot >= 0 only); the room paths read the raw one (`timed`). */
  const monsterDuration = terms ? scaledDuration(spell, terms.castLevel) : spell.duration;
  /** `rollV` of the source (the unshared value; a self heal clips it to the missing HP). */
  let rollV = r;
  const caster = opts.caster;
  const monsterAdd = (): void => {
    if (monsterDuration !== 0 && caster) addSpellEffectToMonster(caster, spell.id, monsterDuration, rollV);
  };
  const markedTargets = (): Player[] => occupants.filter((p) => marked.has(p));
  for (const a of spell.abilities) {
    rollV = a.value === 0 ? r : a.value; // `roll` is the slot's own value, else the rolled one (`value` stays the share)
    if (AREA_NOOP_IDS.has(a.id)) continue;
    if (a.id === 1 || a.id === 8 || a.id === 17) {
      if (!room) {
        if (selfType && a.id !== 8) monsterAdd(); // 1 / 17: "the same code as for any other ability" (STEALHP: no effect)
        continue;
      }
      if (a.id === 1 && timed) {
        if (!added && !roomAdd()) return out; // 378e -> 45c9
      } else if (a.id === 8 && timed) {
        continue; // 3ab7: a timed drain does nothing
      } else if (a.id !== 1 || [5, 10, 13].includes(spell.target)) damageAll(a.id); // 1: only targets 5/10/13
      added = true;
      continue;
    }
    if (a.id === 12) {
      // 2819: Summon Creature, the self types 1 / 2 / 6 without a duration: the room is told "everyone" (unless a handler
      // already showed), then the monster numbered by the ROLL is generated in the room (forced). `done` is not set.
      if ([1, 2, 6].includes(spell.target) && spell.duration === 0) {
        const tail = opts.summon?.(rollV, { genIndex: 0 }) ?? [];
        area.displays.push(added ? { power: rollV, silent: true, tail } : { power: rollV, roomName: "everyone", tail });
      }
      continue;
    }
    if (a.id === 18) {
      if (selfType) {
        if (monsterDuration !== 0) monsterAdd();
        else if (caster) {
          if (caster.hp + rollV > caster.maxHp) rollV = caster.maxHp - caster.hp;
          caster.hp += rollV;
          if (!added) area.displays.push({ power: rollV, roomName: caster.name ?? "" });
          added = true;
        }
      } else if (room) {
        if (spell.duration === 0) {
          for (const p of markedTargets()) {
            const missing = p.maxHp - (hp.get(p) ?? p.hp);
            const heal = (hp.get(p) ?? p.hp) + per > p.maxHp ? missing : per;
            hp.set(p, (hp.get(p) ?? p.hp) + heal);
            area.hurt.push({ player: p, damage: -heal });
            if (!added) area.displays.push({ player: p, power: heal });
          }
        } else if (!added && !roomAdd()) return out;
        added = true;
      }
      continue;
    }
    if (a.id === 19) {
      if (selfType) monsterAdd();
      else if (room) {
        for (const p of markedTargets()) {
          const ab = abilitiesOf(gameData, p);
          if (hasAbility(ab, ABILITY_POISON_IMMUNITY)) continue;
          p.poison = Math.max(p.poison ?? 0, per);
          if (spell.duration === 0 && !added) area.displays.push({ player: p, power: per });
        }
        if (spell.duration !== 0 && !added && !roomAdd()) return out; // the lasting form puts the spell on them after the poison
        added = true;
      }
      continue;
    }
    if (a.id === 20) {
      if ([1, 2, 6].includes(spell.target)) {
        if (caster) caster.poisonDamage = Math.max(0, s16((caster.poisonDamage ?? 0) - rollV));
        if (!added) area.displays.push({ power: per, roomName: caster?.name ?? "" }); // (sic) the share, the cure used the rollV
        added = true;
      } else if (room) {
        if (spell.duration === 0) {
          for (const p of markedTargets()) {
            if (hasAbility(abilitiesOf(gameData, p), ABILITY_POISON_IMMUNITY)) continue; // (sic) skipped like the Poison case
            p.poison = (p.poison ?? 0) - per;
            if (!added) area.displays.push({ player: p, power: per });
          }
        } else if (!added && !roomAdd()) return out;
        added = true;
      }
      continue;
    }
    if (a.id === 11) {
      if (room) {
        if (spell.duration === 0) {
          for (const p of markedTargets()) {
            const amount = areaResist(spell, abilitiesOf(gameData, p), per);
            p.energy += amount;
            if (!added) area.displays.push({ player: p, power: amount });
          }
        } else if (!added && !roomAdd()) return out;
        added = true;
      }
      continue;
    }
    if (a.id === 150) {
      if (room) {
        if (spell.duration === 0) {
          for (const p of markedTargets()) {
            let heal = per;
            // ABL_HEALMANA (`monster_cast_area`): `plr->mana` / `plr->maxmana` = +0x5f7 / +0x5f5, the engine's sp / maxSp
            if (per > 0) { if (p.sp + per > p.maxSp) heal = p.maxSp - p.sp; }
            else if (p.sp + per < 0) heal = -p.sp;
            p.sp += heal;
            if (!added) area.displays.push({ player: p, power: heal });
          }
        } else if (!added && !roomAdd()) return out;
        added = true;
      }
      continue;
    }
    if (AREA_TABLE_IDS.has(a.id)) continue; // 122 / 153 in the walk: `j++` (their work is the pre-pass); 143 is unported
    // An id outside the table: the default by target (cs:4738): the self types put it on the monster (the scaled duration), the
    // room types on the marked players once (34d5, the raw duration).
    if (room && timed) {
      if (!added && !roomAdd()) return out;
      added = true;
    } else if (selfType) monsterAdd();
  }
  for (const p of marked) recalc(gameData, p); // e. _MONSTER_UPDATE_ROOM_USERS_STATS (45df)
  area.result = 1;
  out.result = killed ? 2 : 1;
  out.killed = killed;
  const own = area.hurt.filter((h) => h.player === opts.victim).reduce((n, h) => n + h.damage, 0);
  out.damage = own;
  if (area.displays.length > 0) out.kind = "applied";
  return out;
}
