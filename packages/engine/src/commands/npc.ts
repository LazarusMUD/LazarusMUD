import { substituteMessage } from "../data/messages.js";
import type { GameData, MonsterTemplate } from "../types/templates.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import { findMonsterTarget } from "./actionTarget.js";
import { atol } from "./topten.js";
import type { MonsterInstance } from "../types/world.js";
import { runTextBlockScript } from "../quests/host.js";
import { LONG_TEXT_COLOR } from "../quests/script.js";
import { dropResidue } from "./colors.js";
import { dllLine } from "../originals/text.js";

// DLL _ASK_MONSTER_A_QUESTION, shared by both verbs
//   _CMD_GREET find a room monster, call it with NO topic
//   _CMD_ASK find a room monster over the whole rest-of-line, call it with the words after the
//                           target word (NO topic when only the target was typed)
// The monster template's GreetTxt (+0x114) names a KEY block: `key:blockId` lines, plus a `linkTo` greeting block.
//   GreetTxt 0 (or the block is unreadable) -> (no colour)
//   topic given: the topic is upper-cased and each key, upper-cased, is searched as a SUBSTRING of it
//                (STRSTR(topic, key)) in block order; the first hit's ATOL(rest of its line) block is displayed
//   topic given, no key hits
//   no topic, linkTo 0 -> (no colour)
//   no topic, linkTo set                           -> the linkTo block
// A displayed block is green (`_DISPLAY_LONG_TEXT`: `\x1b[0;32m` before the text, which may recolour itself) with
// `%s` = the monster's name. Nothing is broadcast. Live healer.json 2026-10-12 (healer, Nathaniel, ferryman,
// practice dummy, Helfgrim).

/**
 * The key scan of `_ASK_MONSTER_A_QUESTION`, byte for byte: `STRCHR(text, ':')` cuts the key (no trimming — a
 * key's own spaces count), `STRSTR(topic, KEY)` tests it, a miss skips past the next newline (the rest of the line,
 * including the number) and searches for the next colon over the remaining text. Returns the matched line's
 * `ATOL`, or null when no key is in the topic (including a block with no colon at all).
 */
/** Every answer block a key block names (its `KEY:N` lines, read as `findTopicBlock` reads them): the content checker's ask entries. */
export function topicBlockIds(keyBlockText: string): number[] {
  const out: number[] = [];
  let pos = 0;
  for (;;) {
    const colon = keyBlockText.indexOf(":", pos);
    if (colon < 0) return out;
    out.push(atol(keyBlockText.slice(colon + 1)));
    const nl = keyBlockText.indexOf("\n", colon + 1);
    if (nl < 0) return out;
    pos = nl + 1;
  }
}

function findTopicBlock(keyBlockText: string, topic: string): number | null {
  const upper = topic.toUpperCase();
  let pos = 0;
  for (;;) {
    const colon = keyBlockText.indexOf(":", pos);
    if (colon < 0) return null;
    const key = keyBlockText.slice(pos, colon).toUpperCase();
    if (upper.includes(key)) return atol(keyBlockText.slice(colon + 1));
    const nl = keyBlockText.indexOf("\n", colon + 1);
    if (nl < 0) return null;
    pos = nl + 1;
  }
}

/**
 * A greeting / answer block as `_DISPLAY_LONG_TEXT(block, name)` prints it: green, then the text with
 * `%s` = the NPC's name. Driven over every block a shipped greeter reaches (`commands/npc.drivenTrace.test.ts`,
 * SYS-npc-interaction/answer-content). A missing block (a number with no record; block 0 is a record, see below) reads no part, so the
 * function still ends the line it opened (`if (!endcr) prf("\r"); tell_user`): an empty green line, and the
 * link it returns is 0 (no script). Driven s215: blocks 11, 60, 134 (SYS-npc-interaction/missing-block-live).
 */
export function askBlockText(gameData: GameData, blockId: number, name: string, gender: number): string {
  // Block 0 is a record in WCCTEXT (four line feeds; SYS-data-extraction/text-block-zero), read from data like any block: `heh:0` /
  // `price 100:cast 219` (atol of a key line with no number) print four blank lines. Driven s216 (SYS-npc-interaction/keyword-match).
  const block = gameData.textBlocks.get(blockId);
  if (!block) return LONG_TEXT_COLOR;
  return LONG_TEXT_COLOR + substituteMessage(block.text, [name], gender); // `\e[0;32m`
}

function askMonster(ctx: CommandContext, found: MonsterInstance, template: MonsterTemplate, topic: string | null): void {
  const display = (blockId: number): void => {
    ctx.send(askBlockText(ctx.gameData, blockId, found.name, template.gender));
  };

  if (template.greetTxt <= 0) {
    ctx.send(dllLine("1118:2570", found.name));
    return;
  }
  const keyBlock = ctx.gameData.textBlocks.get(template.greetTxt);
  // `_GET_TEXT_BLOCK` failing prints nothing (the DLL has no else-arm there).
  if (!keyBlock) return;

  if (topic !== null) {
    const blockId = findTopicBlock(keyBlock.text, topic);
    if (blockId === null) {
      ctx.send(dllLine("1118:2570", found.name));
      return;
    }
    // A matched line whose number is 0 (`heh:0`, `price 100:cast 219`) shows block 0's four blank lines; one naming a number with no
    // record reaches `_DISPLAY_LONG_TEXT` with an unreadable block: an empty green line, link 0 (driven s215 / s216, askBlockText).
    display(blockId);
    // `_DISPLAY_LONG_TEXT` returns the response block's own `linkTo` (its first record's +0x12), and a
    // non-zero one runs whole as a script (`_PERFORM_TEXT_BLOCK_AS_SPECIAL_COMMAND`): the quest
    // hand-ins (takeitem/giveitem/giveability/teleport). SYS-quests/script-consumers.
    runTextBlockScript(ctx, ctx.gameData.textBlocks.get(blockId)?.linkTo ?? 0);
    return;
  }

  if (keyBlock.linkTo <= 0) {
    ctx.send(dllLine("1118:258d", found.name));
    return;
  }
  display(keyBlock.linkTo); // the greeting path ignores the block's own link
}

// DLL _CMD_GREET: find target monster, show its greeting (the linkTo of the GreetTxt block)
export const greetCommand: CommandHandler = {
  name: "greet",
  priority: 10,
  execute(ctx) {
    // `_CMD_GREET` returns 0 at MARGC == 1, so bare `greet` takes the unparsed-input path
    // and lands on the WCCACTS `greet` action: its singleToUser line to the actor and its singleToRoom line to the room
    // (oracle dispatch-guild-corwyn, aplusverbs.json). `greet <absent>` falls to speech the same way.
    if (!ctx.args) return { fallthrough: true };

    // DLL _CMD_GREET: _FIND_ACTION_TARGET with category flags = 1 (room
    // monsters only) over the whole rest-of-line (_LJNSAME any-word abbreviation, exact SAMEAS first,
    // LASTWD strip-last-word retry; first monster wins). Only a monster result reaches
    // _ASK_MONSTER_A_QUESTION (topic NULL); no match returns 0 (caller fallthrough).
    const found = findMonsterTarget(ctx.world.monstersInRoom(ctx.player.room), ctx.args);
    dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
    const template = found ? (ctx.gameData.monsters.get(found.templateId) ?? null) : null;

    if (!found || !template) {
      return { fallthrough: true } as const;
    }

    askMonster(ctx, found, template, null);
  },
};

// DLL _CMD_ASK: find target monster, look the topic up in the GreetTxt block's keys
export const askCommand: CommandHandler = {
  name: "ask",
  priority: 10,
  execute(ctx) {
    // F-019 (oracle hverbone vs Corwyn): `ask` with no arg, or an absent target,
    // falls to speech (NOT "Ask whom?" / line).
    if (!ctx.args) {
      return { fallthrough: true } as const;
    }

    // DLL _CMD_ASK: _FIND_ACTION_TARGET with category flags = 1 (room
    // monsters only) is handed the WHOLE rest-of-line (target + question; _LJNSAME any-word
    // abbreviation, exact SAMEAS first, LASTWD strip-last-word retry strips the question words;
    // first monster wins). On a monster result _ASK_MONSTER_A_QUESTION gets the text
    // after the target word (argv[2] onward; NULL when _MARGC == 2, i.e. `ask healer` greets).
    // A player target is not a monster: `ask hclrtmp hi` is speech (live healer.json).
    const found = findMonsterTarget(ctx.world.monstersInRoom(ctx.player.room), ctx.args);
    dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
    const template = found ? (ctx.gameData.monsters.get(found.templateId) ?? null) : null;
    const topic = ctx.args.split(" ").slice(1).join(" ").trim();

    if (!found || !template) {
      return { fallthrough: true } as const;
    }

    askMonster(ctx, found, template, topic === "" ? null : topic);
  },
};
