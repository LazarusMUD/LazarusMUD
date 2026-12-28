/**
 * Combat narration — the pure text-rendering half of the combat display (P5.2).
 *
 * Extracted verbatim from `net/server.ts` so the god-object keeps only transport,
 * session, and dispatch. These functions are pure over `(gameData, rng, …args)`:
 * they read message/item/text-block templates and the weapon-variant picker and
 * return a rendered line (or null). They hold NO session or broadcast state — the
 * server's `handleCombatEvent` still owns who receives each line. Behaviour is
 * unchanged from the former private methods; only `this.gameData`/`this.rng`
 * became explicit parameters. All the F-### citations are the originals.
 */
import { AttackResult, AttackType } from "../types/common.js";
import type { AttackResultData } from "../types/player.js";
import type { GameData, ItemTemplate, MonsterTemplate } from "../types/templates.js";
import type { Rng } from "../util/rng.js";
import { C } from "../commands/colors.js";
import {
  formatMonsterAttackHit,
  formatMonsterDodge,
  formatMonsterMiss,
  Gender,
  possessivePronoun,
  subjectPronoun,
  substituteMessage,
} from "../data/messages.js";
import { dll, dllLine, dllf } from "../originals/text.js";
import { critVerb } from "./critWord.js";

/**
 * DLL: greetTxt / text blocks may be keyword tables (e.g. "shit:80\n"). Follow the
 * linkTo chain to the actual display text and substitute the monster name.
 */
export function resolveTextBlock(
  gameData: GameData,
  blockId: number,
  monsterName: string,
): string | null {
  let block = gameData.textBlocks.get(blockId);
  if (!block) return null;
  for (let depth = 0; depth < 5 && block; depth++) {
    if (block.text && !/^\w+:\d+/.test(block.text)) {
      return block.text.replace(/%s/g, monsterName).trimEnd();
    }
    if (block.linkTo > 0) {
      block = gameData.textBlocks.get(block.linkTo);
    } else {
      break;
    }
  }
  return null;
}

/** A player's hit and miss verbs for one blow: [0] the player's own line, [1] the victim's (PvP), [2] the room's. */
export interface SwingVerbs {
  hit: [string, string, string];
  miss: [string, string, string];
  /** A hit verb as a critical prints it (the world's word, else the game text's; combat/critWord.ts). */
  crit?: (verb: string) => string;
}

/**
 * `get_component_string` over a message's three lines: one "a|b|c" alternative picked at random for line 0
 * (at most five count), the same one taken from lines 1 and 2. A line with fewer parts than the pick reads an empty slot
 * (no-finding: shipped weapon messages carry the same count on every line). The DLL rolls its 0019:21DB draw even for a single
 * alternative; that draw changes nothing visible, and the replayed traces leave it out (inert, as the 21D7 descriptor roll), so
 * the engine rolls only when there is a choice.
 */
function componentVerbs(lines: readonly [string, string, string], rng: Rng): [string, string, string] {
  const alts = (t: string) => t.split("|").slice(0, 5);
  const first = alts(lines[0]);
  const which = first.length > 1 ? rng.roll(0, first.length - 1) : 0;
  return [first[which] ?? "", alts(lines[1])[which] ?? "", alts(lines[2])[which] ?? ""];
}

const fixed = (one: string, three: string, rng: Rng) => componentVerbs([one, three, three], rng);

/**
 * The verbs `_MOVE_PLAYER_TO_FIGHTER` loads for one blow, under the blow's attack type (atkmove): a
 * martial move (1-3) says punch / kick / jumpkick whatever is wielded; otherwise the weapon's hit message ("attack" when it has
 * none) or bare fists ("punch"). A backstab (4) wraps each hit verb as "surprise %s". The miss verbs are the weapon's miss
 * message, when the weapon branch loaded one; else the hit verbs again when a weapon is wielded (so an armed punch misses
 * with "punch"), "swing at" when not.
 */
export function playerSwingVerbs(
  gameData: GameData,
  rng: Rng,
  attackType: AttackType,
  weapon: ItemTemplate | undefined,
): SwingVerbs {
  const MARTIAL: Partial<Record<AttackType, [string, string]>> = {
    [AttackType.Punch]: ["punch", "punches"],
    [AttackType.Kick]: ["kick", "kicks"],
    [AttackType.Jumpkick]: ["jumpkick", "jumpkicks"],
  };
  const martial = MARTIAL[attackType];
  let hit: [string, string, string];
  let miss: [string, string, string] | undefined;
  if (martial) hit = fixed(...martial, rng);
  else if (weapon) {
    const hitMsg = weapon.hitMsg ? gameData.messages.get(weapon.hitMsg) : undefined;
    hit = hitMsg ? componentVerbs([hitMsg.line1, hitMsg.line2, hitMsg.line3], rng) : fixed("attack", "attacks", rng);
    const missMsg = weapon.missMsg ? gameData.messages.get(weapon.missMsg) : undefined;
    if (missMsg) miss = componentVerbs([missMsg.line1, missMsg.line2, missMsg.line3], rng);
  } else hit = fixed("punch", "punches", rng);
  if (attackType === AttackType.Backstab) hit = hit.map((v) => dllf("1148:708", v)) as [string, string, string];
  miss ??= weapon ? [...hit] : fixed(dll("1148:714"), dll("1148:71d"), rng);
  return { hit, miss, crit: (v) => critVerb(gameData, v) };
}

/**
 * The verb in an armour-glance line. The DLL puts miss verb [0], the attacker's own, in every reader's copy (:3090-3099
 * `attack_user_monster`), where it stands as a noun. A thrown weapon's is a whole phrase addressed to the thrower (WCCMSG 1192, 2799, 3112,
 * 3170), which reads badly for everyone: fixed by BF-023 (owner s873), which keeps the phrase's first and last words, "hurl" said as "throw".
 */
export function glanceVerb(missVerb: string): string {
  const m = /^(\S+) your .*?(\S+)$/.exec(missVerb);
  return m ? `${m[1] === "hurl" ? "throw" : m[1]} ${m[2]}` : missVerb;
}

/**
 * One swing of a player at a monster as `_ATTACK_USER_MONSTER` prints it: the player's line and the
 * room's. A hit (light red): / with "critically " before a critical's
 * verb, the damage shown being the rolled figure. Armour took it all (red)
 * and (both with the player's miss verb). Dodged (cyan): /. A miss, or a blow capped to nothing (cyan)
 * the plain miss pair (you / room).
 */
export function formatPlayerSwing(
  verbs: SwingVerbs,
  playerName: string,
  targetName: string,
  atk: AttackResultData,
): { user: string; room: string } | null {
  const { hit, miss } = verbs;
  const crit = (v: string) => (atk.result === AttackResult.Critical ? (verbs.crit ?? ((x: string) => critVerb(undefined, x)))(v) : v);
  let color: string;
  let user: string;
  let room: string;
  if ((atk.result === AttackResult.Hit || atk.result === AttackResult.Critical) && atk.damage > 0) {
    color = "\x1b[1;31m";
    user = dllLine("1148:79d", crit(hit[0]), targetName, atk.damage);
    room = dllLine("1148:7d1", playerName, crit(hit[2]), targetName, atk.damage);
  } else if (atk.result === AttackResult.Hit || atk.result === AttackResult.Critical) {
    color = "\x1b[0;31m";
    user = dllLine("1148:ed6", glanceVerb(miss[0]), targetName);
    room = dllLine("1148:f04", playerName, glanceVerb(miss[0]), targetName);
  } else if (atk.result === AttackResult.Dodge) {
    color = "\x1b[0;36m";
    user = dllLine("1148:80d", miss[0], targetName);
    room = dllLine("1148:f32", playerName, miss[2], targetName);
  } else if (atk.result === AttackResult.Miss) {
    color = "\x1b[0;36m";
    user = `You ${miss[0]} ${targetName}!`;
    room = `${playerName} ${miss[2]} ${targetName}!`;
  } else return null;
  return { user: `${color}${user}`, room: `${color}${room}` }; // no trailing reset (live s124 raws: the line clear follows)
}

/**
 * What `move_monster_to_fighter` (the weapon block :1065-1118) copies into the swinging monster's fighter: the weapon's
 * name and the three hit verbs / three miss verbs, RAW from the item's WCCMSG records (a `|` list is not split: the monster path never calls
 * `get_component_string`, so no draw either). No weapon, or a weapon missing from the item file: no name, blank hit verbs. A weapon with no
 * hit message: blank hit verbs; with no miss message (or none found): the miss verbs are the hit verbs (:1118).
 */
interface MonsterWeaponText {
  name: string;
  hit: [string, string, string];
  miss: [string, string, string];
}

function monsterWeaponInfo(gameData: GameData, monsterTemplate: MonsterTemplate): MonsterWeaponText {
  const none: [string, string, string] = ["", "", ""];
  const weaponId = monsterTemplate.weaponNumber ?? 0;
  const weaponItem = weaponId !== 0 ? gameData.items.get(weaponId) : undefined;
  if (!weaponItem) return { name: "", hit: none, miss: none };
  const lines = (id: number | undefined): [string, string, string] | undefined => {
    const m = id ? gameData.messages.get(id) : undefined;
    return m ? [m.line1, m.line2, m.line3] : undefined;
  };
  const hit = lines(weaponItem.hitMsg) ?? none;
  // F-159: the miss/dodge/deflect lines take the weapon's MISS verb (item missMsg, e.g. 8286 "swings at", 8287 "lunges at") - live f120/f125/f126
  return { name: weaponItem.name, hit, miss: lines(weaponItem.missMsg) ?? hit };
}

const upperFirst = (t: string): string => (t ? t[0].toUpperCase() + t.slice(1) : t);

/**
 * The room's view of a monster's swing in `attack_monster_user`, one line per outcome. A slot with no message
 * record gets the built-in text (the second branch of each leg, cited at each case); the verbs and the weapon name are the swinging
 * monster's fighter's (`monsterWeaponInfo`).
 */
export function formatMonsterAttackRoom(
  gameData: GameData,
  _rng: Rng,
  monsterName: string,
  targetName: string,
  atk: AttackResultData,
  monsterTemplate: MonsterTemplate,
  slot: number,
  monsterGender: number,
  /** The target player's gender as the message pronouns take it (data/messages.ts `Gender`; Unset = "it"). */
  targetGender: number = Gender.Unset,
): string | null {
  const weapon = monsterWeaponInfo(gameData, monsterTemplate);
  const msgAt = (ids: readonly number[] | undefined) => {
    const id = ids?.[slot] ?? 0;
    return id > 0 ? gameData.messages.get(id) : undefined;
  };
  let text: string;
  let color: string;
  switch (atk.result) {
    case AttackResult.Miss: {
      // 3844-3886. Text 3 of the miss message with the room verb; else
      const msg = msgAt(monsterTemplate.missMessages);
      text = msg
        ? formatMonsterMiss(msg, monsterName, targetName, false, monsterGender, weapon.miss[2], weapon.name)
        : dllLine("1148:1022", monsterName, weapon.miss[2], targetName, weapon.name);
      color = "\x1b[0;36m";
      break;
    }
    case AttackResult.Hit:
    case AttackResult.Critical: {
      if (atk.damage === 0) {
        // ATK_NODAMAGE (:3738-3785, ANSI_RED, TRN_HIGH). The deflect message's text 2 with the MISS verb [1]; else (the armour-glance room line
        // with the target's possessive).
        const dodgeMsg = msgAt(monsterTemplate.dodgeMessages);
        text = dodgeMsg
          ? formatMonsterDodge(dodgeMsg, monsterName, targetName, false, monsterGender, weapon.miss[1], weapon.name, false, targetGender)
          : dllLine("1148:f98", monsterName, weapon.miss[1], targetName, possessivePronoun(targetGender));
        color = "\x1b[0;31m";
        break;
      }
      // 3677-3696 (ANSI_LTRED, TRN_ALWAYS). Text 2 of the hit message; else with the room hit verb [2] ("critically "
      // before it for a critical) and the damage as text (get_damage_descriptor: a plain "%d").
      const msg = msgAt(monsterTemplate.hitMessages);
      const verb = atk.result === AttackResult.Critical ? critVerb(gameData, weapon.hit[2]) : weapon.hit[2];
      text = msg
        ? formatMonsterAttackHit(msg, monsterName, targetName, atk.damage, false, monsterGender)
        : dllLine("1148:7d1", monsterName, verb, targetName, atk.damage);
      color = "\x1b[1;31m";
      break;
    }
    case AttackResult.Dodge: {
      // `_ATTACK_MONSTER_USER` result 3: the room sees the MISS message's line 1 with (monster
      // verb [2], target, weapon, the target's subject pronoun), not the dodge message (whose L3 is the target's own line) - and only when the
      // slot has BOTH a deflect/dodge message and a miss message. Else Driven
      // combat/monsterCast.drivenTrace.test.ts.
      const dodge = msgAt(monsterTemplate.dodgeMessages);
      const miss = dodge ? msgAt(monsterTemplate.missMessages) : undefined;
      text = dodge && miss
        ? substituteMessage(miss.line1, [monsterName, weapon.miss[2], targetName, weapon.name, subjectPronoun(targetGender)], monsterGender)
        : dllLine("1148:fe8", monsterName, weapon.miss[2], targetName, weapon.name, subjectPronoun(targetGender));
      color = "\x1b[0;36m";
      break;
    }
    default:
      return null;
  }
  return `${color}${upperFirst(text)}`; // TOUPPER: the swing line's first letter; no trailing reset (live s124)
}

/**
 * The victim's view of a monster's swing in `attack_monster_user`; see `formatMonsterAttackRoom`. The name is
 * `mon->name` as is (no "The": the data's messages carry their own), so a slot with no message reads as a bare name plus the plain damage line.
 */
export function formatMonsterAttack(
  gameData: GameData,
  _rng: Rng,
  monsterName: string,
  atk: AttackResultData,
  monsterTemplate: MonsterTemplate,
  slot: number,
  monsterGender: number,
): string | null {
  const weapon = monsterWeaponInfo(gameData, monsterTemplate);
  const msgAt = (ids: readonly number[] | undefined) => {
    const id = ids?.[slot] ?? 0;
    return id > 0 ? gameData.messages.get(id) : undefined;
  };
  let text: string;
  let color: string;
  switch (atk.result) {
    case AttackResult.Miss: {
      // 3844-3886. Text 2 of the miss message; else (miss verb [1], weapon name)
      const msg = msgAt(monsterTemplate.missMessages);
      text = msg
        ? formatMonsterMiss(msg, monsterName, "you", true, monsterGender, weapon.miss[1], weapon.name)
        : dllLine("1148:100e", monsterName, weapon.miss[1], weapon.name);
      color = "\x1b[0;36m";
      break;
    }
    case AttackResult.Hit:
    case AttackResult.Critical: {
      if (atk.damage === 0) {
        // ATK_NODAMAGE (:3738-3785, ANSI_RED): the deflect message's text 1; else
        const dodgeMsg = msgAt(monsterTemplate.dodgeMessages);
        text = dodgeMsg
          ? formatMonsterDodge(dodgeMsg, monsterName, "you", true, monsterGender, weapon.miss[1], weapon.name)
          : dllLine("1148:f6b", monsterName, weapon.miss[1]);
        color = "\x1b[0;31m";
        break;
      }
      // 3652-3676 (ANSI_BOLD ANSI_FGRED). Text 1 of the hit message; else with the hit verb [1] ("critically "
      // before it for a critical; a monster's `crit` is 0 in move_monster_to_fighter, so the prefix never prints in play)
      const msg = msgAt(monsterTemplate.hitMessages);
      const verb = atk.result === AttackResult.Critical ? critVerb(gameData, weapon.hit[1]) : weapon.hit[1];
      text = msg
        ? formatMonsterAttackHit(msg, monsterName, "you", atk.damage, true, monsterGender)
        : dllLine("1148:7b7", monsterName, verb, atk.damage);
      color = C.boldThenRed; // two codes on the wire (live s124: ESC[1m ESC[31m)
      break;
    }
    case AttackResult.Dodge: {
      // :3786-3843. With BOTH a deflect/dodge and a miss message: the dodge message's text 3 (F-079: oracle-proven, the dodge-out-of-the-way
      // tail; L1 is the fully-absorbed line above). Else
      const msg = msgAt(monsterTemplate.dodgeMessages);
      const miss = msg ? msgAt(monsterTemplate.missMessages) : undefined;
      text = msg && miss
        ? formatMonsterDodge(msg, monsterName, "you", true, monsterGender, weapon.miss[1], weapon.name, true)
        : dllLine("1148:fc5", monsterName, weapon.miss[1], weapon.name);
      color = "\x1b[0;36m";
      break;
    }
    default:
      return null;
  }
  return `${color}${upperFirst(text)}`; // TOUPPER: the swing line's first letter; no trailing reset (live s124)
}
