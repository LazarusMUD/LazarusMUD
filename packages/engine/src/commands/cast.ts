/**
 * CAST / INVOKE: `_CMD_CAST`, one function for cmd 0x1f and 0x6c.
 *
 * The gates run in DLL order (SYS-spells/cast-gates): fear, the class lines, MageBind / KaiBind, the bare-verb syntax
 * line, the hide + sneak clear, the spellbook lookup and `_USER_CAN_USE_SPELL`. With no target
 * word the spell goes to `_CAST_NO_TARGET(spell, usr, 0)` (commands/castNoTarget.ts mode 0, SYS-spells/cast-mode0-port):
 * resources, the round flag, the fizzle, the effects and their display. Spells that port does not cover fall through.
 * A target word is parsed (SYS-spells/cast-target-parse); a player target runs `_CAST_USER_TARGET` (quests/host.ts
 * `commandCastUserTarget`, SYS-spells/cast-user-target-wire), a monster `_CAST_MONSTER_TARGET` (`commandCastMonsterTarget`,
 * SYS-spells/cast-monster-target-wire), a carried item `_CAST_ITEM_TARGET` (`commandCastItemTarget`, SYS-spells/cast-item-target),
 * and a bare CAST restarts a spell record (SYS-spells/autocombat-cast). Not yet here: the no-target spell autocombat
 * (SYS-spells/autocombat-cast-no-target).
 *
 * The scaling helpers (commands/spellMath.ts: `effectiveSpellLevel`, `scaleSpellValue`, `castSpellDuration`, the magnitude) are shared
 * with every cast path. Live evidence for the CAST strings: `harness/fixtures/spells/f097-*.json` (caster.oracle.test.ts).
 */
import { dropResidue } from "./colors.js";
import type { CommandHandler, CommandContext } from "./dispatch.js";
import { roomKey } from "../types/templates.js";
import { CastingType } from "../types/common.js";
import { hasAbility } from "../player/abilities.js";
import { ambiguityLines } from "./items.js";
import { findSpellInSpellbook, spellMatchType } from "./spellMath.js";
import { seesHidden } from "../player/seeHidden.js";
import { givenName } from "../player/names.js";
import { liveUserAbilities } from "../player/stats.js";
import { breakAutocombat, NO_TARGET_RECORD } from "../player/autocombat.js";
import { findActionTarget, type ActionTargetResult } from "./actionTarget.js";
import { userCanUseSpell } from "../quests/script.js";
import { commandCastItemTarget, commandCastItemTargetPorted, commandCastMonsterTarget, commandCastMonsterTargetPorted, commandCastNoTarget, commandCastPorted, commandCastUserTarget, commandCastUserTargetPorted } from "../quests/castEntry.js";
import { dll, dllLine } from "../originals/text.js";

/** `_USER_HAS_ABILITY` ids `_CMD_CAST` refuses on: MageBind (0x4f) for CAST, KaiBind (0x9f) for INVOKE. */
const MAGE_BIND = 79;
const KAI_BIND = 159;
/** The refusal red `_CMD_CAST` PRFs before its syntax, unknown-spell and bind lines (driven: castGates.drivenTrace.test.ts). */
const RED = "\x1b[1;31;40m";

export type CastTarget = ActionTargetResult;

/** A line the port hands on: `arm` names the target arm the DLL would enter (`_CAST_USER_TARGET` 1 / `_CAST_MONSTER_TARGET` 2 / `_CAST_ITEM_TARGET` 8). */
export type CastFallthrough = { fallthrough: true; arm?: CastTarget };

/** `_FIND_ACTION_TARGET` for CAST's target words: the shared finder with the caster's spellbook as category 0x20. SYS-spells/cast-target-parse. */
function findCastTarget(ctx: CommandContext, text: string, mask: number): CastTarget {
  return findActionTarget(ctx, text, mask, (t) => findSpellInSpellbook(ctx, t));
}

/**
 * `_ADD_MULTIPLE_OPTION` + `_TERMINATE_MULTIPLE_MATCHES(0)`: the clear-line, the bold-red header, then the options ("-- name"), the
 * first after a white reset: items.ts `ambiguityLines` (the header's clear-line is the DLL's: kept in purge.drivenTrace.test.ts).
 */
function sendAmbiguityList(ctx: CommandContext, options: string[]): void {
  for (const l of ambiguityLines(options)) ctx.send(l);
}

function doCast(ctx: CommandContext, verb: "cast" | "invoke"): void | CastFallthrough {
  // The `_CMD_CAST` gates (order checked against the disassembly). CAST is cmd 0x1f and
  // INVOKE cmd 0x6c of ONE function, so they share every string except their class and syntax lines. Strings: 11e8:*.
  const p = ctx.player;
  const name = ctx.args.trim();

  // Too afraid (+0x7ae & 0x80, ability 60). It returns before the flag clears below (jumps straight to the PRF).
  if (p.afraid) {
    ctx.send(dllLine("11e8:11b"));
    return;
  }
  // +0x6e2 &= ~0x40 (the moved bit). The +0x6e2 0x400 and +0x7ae 0x100 clears have no engine field (no-finding: nothing in
  // the engine reads or writes either bit).
  p.movedSinceTick = false;

  const cls = ctx.gameData.classes.get(p.classId);
  if (!cls) return { fallthrough: true }; // `_GET_CLASS_DATA` null: return 0
  const castingType = cls.castingType;
  const live = () => liveUserAbilities(p, ctx.gameData);

  // The class gates are by CLASS (+0x40 magic type), not by book: an empty-book caster passes them and meets 304 below
  // (or the syntax line). Oracle: f097-magic-armour.json other_verb, f097-way-of-owl-kai.json, f097-list-and-expiry.json.
  if (verb === "cast") {
    if (castingType === CastingType.Kai) {
      ctx.send(dllLine("11e8:1df"));
      return;
    }
    if (castingType === CastingType.NonCaster) {
      ctx.send(dllLine("11e8:21f"));
      return;
    }
    if (hasAbility(live(), MAGE_BIND)) {
      ctx.send(`${RED}${dllLine("11e8:23c")}`);
      return;
    }
    if (name.length === 0) {
      // Bare CAST: break and kill autocombat, then `_RESTART_AUTOCOMBAT(usr, 1)`; the syntax line only when it fails (live mage
      // 2026-10-14, aplus3.json: `cast` and `c` with no record).
      breakAutocombat(p, ctx.send, ctx.sendPrompt);
      if (restartSpellAutocombat(ctx)) return;
      ctx.send(`${RED}${dllLine("11e8:24f")}`);
      return;
    }
  } else {
    if (castingType !== CastingType.Kai) {
      ctx.send(
        castingType === CastingType.NonCaster
          ? dllLine("11e8:18a")
          : dllLine("11e8:146"),
      );
      return;
    }
    if (hasAbility(live(), KAI_BIND)) {
      ctx.send(`${RED}${dllLine("11e8:1a9")}`);
      return;
    }
    if (name.length === 0) {
      ctx.send(`${RED}${dllLine("11e8:1bc")}`); // no autocombat restart on this verb
      return;
    }
  }

  // Main path: casting ends sneak (+0x6e2 &= ~4) and hiding (+0x5ec = 0), whatever the spell lookup then finds.
  p.sneaking = false;
  p.hidden = false;

  // Known spell. One string for BOTH verbs: the DLL holds only. Unknown-name returns HERE, before the round-lock —
  // oracle-confirmed: an unknown cast never consumes the round (f097-round-lock-order.json A_unknown→A_known).
  const found = findSpellInSpellbook(ctx, name);
  if (found.ambiguous.length > 0) {
    // `_TERMINATE_MULTIPLE_MATCHES(1)`: the list, and nothing more (driven D-name-m)
    sendAmbiguityList(ctx, found.ambiguous);
    return;
  }
  // `terminate_multiple_matches(1)` (cmd_cast): a CLRPRF on every single-or-no match, so neither the dispatch residue nor a
  // carried leftover reaches the cast's lines (F-312 G-6; driven key tell-fanout, cases i-cast-mihe-*: no `;40`, the seed wiped).
  dropResidue(ctx);
  const spell = found.spell;
  if (!spell) {
    ctx.send(`${RED}${dllLine("11e8:304", name)}`);
    return;
  }
  // `_USER_CAN_USE_SPELL`. Its level gate PRFs (no line
  // end) before the caller's refusal, so the two read as one line.
  const can = userCanUseSpell(ctx.gameData, p, spell);
  if (can !== true) {
    ctx.send(`${can === "too-powerful" ? dll("1118:23c6") : ""}${dllLine("11e8:286")}`);
    return;
  }

  // A target word follows the name: `_FIND_ACTION_TARGET` over `_GET_SPELL_MATCH_TYPE`'s mask, retried with
  // 0xf037 (its ambiguity bit cleared) when it finds nothing. SYS-spells/cast-target-parse.
  const words = name.split(/\s+/).filter(Boolean);
  if (found.words < words.length) {
    const rest = words.slice(found.words).join(" ");
    let t = findCastTarget(ctx, rest, spellMatchType(spell));
    // Ambiguous (two or more counted hits that did not end on a monster): `_TERMINATE_MULTIPLE_MATCHES(0)`, the list of every
    // option the finders added, and a return before any autocombat break (driven E-ac-t1s3-bo: the ring stays).
    if (t.code & 0x20) {
      sendAmbiguityList(ctx, t.options);
      return;
    }
    // `terminate_multiple_matches(1)` (cmd_cast) CLRPRFs the dispatch residue before any arm prints: live
    // session 57, a landed no-handler item cast prints nothing at all, its fail lines no residue.
    dropResidue(ctx);
    if (t.code === 0) {
      t = findCastTarget(ctx, rest, 0xf037);
      t.code &= ~0x20;
    }
    if (t.code === 0) {
      ctx.send(`${RED}${dllLine("11e8:2a4", rest)}`);
      return;
    }
    // A player goes to `_CAST_USER_TARGET` and a monster to `_CAST_MONSTER_TARGET` when the live wire covers the spell
    // (SYS-spells/cast-user-target-wire, SYS-spells/cast-monster-target-wire), a carried item to `_CAST_ITEM_TARGET`
    // (SYS-spells/cast-item-target; handlers other than 26 fall through: SYS-spells/cast-item-handlers). Each arm starts in `_CMD_CAST` with the autocombat break (
    // driven: E-ac-*), so that runs here.
    breakAutocombat(p, ctx.send, ctx.sendPrompt);
    if (t.code === 1 && t.player) {
      // The player dispatch: a hidden target (+0x5ec) the caster cannot see (+0x6e3 & 0x20) reads as not
      // found (2a4); else `_CAST_USER_TARGET(spell, usr, target, int, 0, 1)`, its return ignored.
      if (t.player.hidden && !seesHidden(p, ctx.gameData)) {
        ctx.send(`${RED}${dllLine("11e8:2a4", rest)}`);
        return;
      }
      if (!commandCastUserTargetPorted(ctx, spell.id, t.player)) return { fallthrough: true, arm: t };
      commandCastUserTarget(ctx, spell.id, t.player);
      return;
    }
    if (t.code === 2 && t.monster) {
      // The monster dispatch: `_CAST_MONSTER_TARGET(spell, usr, monster, 0)`, its return ignored.
      if (!commandCastMonsterTargetPorted(ctx, spell.id)) return { fallthrough: true, arm: t };
      commandCastMonsterTarget(ctx, spell.id, t.monster.instanceId, false);
      return;
    }
    if (t.code === 8 && t.itemTemplateId !== undefined) {
      // The item dispatch: `_CAST_ITEM_TARGET(spell, usr, item, 0)`, its return ignored.
      if (!commandCastItemTargetPorted(ctx, spell.id)) return { fallthrough: true, arm: t };
      commandCastItemTarget(ctx, spell.id, t.itemTemplateId);
      return;
    }
    if (t.code === 2 || t.code === 8) return { fallthrough: true, arm: t };
    ctx.send(`${RED}${t.code === 4 ? dllLine("11e8:2bd", rest) : dllLine("11e8:2d7")}`);
    return;
  }

  // No target word: break and kill autocombat, then `_CAST_NO_TARGET(spell, usr, 0)`, its return
  // ignored. A spell the mode-0 port does not cover falls through rather than half-running (SYS-spells/cast-mode0-port).
  if (!commandCastPorted(ctx, spell.id)) return { fallthrough: true };
  breakAutocombat(p, ctx.send, ctx.sendPrompt);
  commandCastNoTarget(ctx, spell.id);
}

/**
 * `_RESTART_AUTOCOMBAT(usr, 1)` after the break: only a SPELL record (+6 == 1) restarts, with clear
 * so the cast runs as the CAST command's (an instant attack spell engages again). A monster no longer in the caster's room
 * prints and fails, as the melee restart does (commands/attack.ts; the engine never reuses a dead monster's id). A
 * player-target record (+0 a user, SYS-spells/cast-user-target-engage): a target not in the game fails silently
 * one in another room, or hidden (+0x5ec) from a caster who cannot see hidden (+0x6e3 & 0x20), prints + 4ea and fails
 * else `_CAST_USER_TARGET(spell, usr, target, 0, 0, 1)`. A no-target record (-1/-1, an instant type 0-2 spell cast with no target
 * word) matches neither arm and fails silently, so the syntax line follows. True = restarted.
 */
function restartSpellAutocombat(ctx: CommandContext): boolean {
  const rec = ctx.player.combatRecord;
  if (!rec || rec.spell === undefined) return false;
  if (rec.player !== undefined) return restartUserTarget(ctx, rec.player, rec.spell);
  if (rec.monster === NO_TARGET_RECORD) return false;
  const monster = ctx.world.getMonster(rec.monster);
  // room only, no HP test (restart_autocombat): a monster at 0 HP is still a target
  if (!monster || roomKey(monster.room) !== roomKey(ctx.player.room)) {
    ctx.send(dllLine("1188:503"));
    return false;
  }
  if (!ctx.gameData.spells.has(rec.spell)) return false; // `_ALLOC_GET_SPELL_DATA` null
  if (!commandCastMonsterTargetPorted(ctx, rec.spell)) return false; // no-finding: only an admitted spell writes the record
  commandCastMonsterTarget(ctx, rec.spell, monster.instanceId, false);
  return true;
}

function restartUserTarget(ctx: CommandContext, targetId: number, spellId: number): boolean {
  const p = ctx.player;
  const t = ctx.world.getPlayer(targetId);
  if (!t || t.hungUp || !ctx.contextFor?.(t.id)) return false;
  if (roomKey(t.room) !== roomKey(p.room) || (t.hidden && !seesHidden(p, ctx.gameData))) {
    ctx.send(`${RED}${dllLine("1188:4ea", givenName(t))}`); // (erase + red) +, the target's +0x1e
    return false;
  }
  if (!ctx.gameData.spells.has(spellId)) return false; // `_ALLOC_GET_SPELL_DATA` null
  if (!commandCastUserTargetPorted(ctx, spellId, t)) return false; // no-finding: only an admitted spell writes the record
  commandCastUserTarget(ctx, spellId, t);
  return true;
}

/**
 * The spell word (`_EXECUTE_INPUT`, SYS-spells/spell-word-cast): a line no command took
 * from a player with HP > 0, whose words name a spell in the book (`_FIND_SPELL_IN_SPELLBOOK(usr, INPUT, &w, 0, &n)`, the
 * whole line, short names only) runs `_CMD_CAST(usr, 0x6c for a Kai class else 0x1f, 0)`: the spell is word 0, so `mmis rat`
 * is `cast mmis rat` without the bare-verb syntax and autocombat-restart branch (both need param_3 == 1). It runs after the
 * typed exits and the room's special command, before the emotes and speech. The +0x6e3 & 8 test has no engine state
 * (no-finding: nothing in the decompile sets it, systems/death-system.md). The finder's `_TERMINATE_MULTIPLE_MATCHES(1)` list
 * needs two full-name hits, which flag 0 allows only for spells with no short name (no-finding: all 207 scroll-taught spells
 * have one). Returns the `_CMD_CAST` outcome, or null when no spell matched (the line goes on to the emotes).
 */
export function castSpellWord(ctx: CommandContext): null | void | CastFallthrough {
  const line = ctx.args.trim();
  if (ctx.player.hp <= 0 || line === "" || !findSpellInSpellbook(ctx, line, false).spell) return null;
  const cls = ctx.gameData.classes.get(ctx.player.classId);
  if (!cls) return null; // `_GET_CLASS_DATA` null: skips the cast
  return doCast(ctx, cls.castingType === CastingType.Kai ? "invoke" : "cast");
}

export const castCommand: CommandHandler = {
  name: "cast",
  priority: 10,
  execute: (ctx) => doCast(ctx, "cast"),
};

export const invokeCommand: CommandHandler = {
  name: "invoke",
  priority: 10,
  execute: (ctx) => doCast(ctx, "invoke"),
};
