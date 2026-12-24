/*
 * Script references of a text block (ADR-0033 rule 2, SYS-platform-beta/editor-p1-xref-checker): the ids a quest script names,
 * extracted the way quests/script.ts parses it, so the content reference index can follow textblock -> item/room/spell/....
 * Browser-safe: imports only quests/script.ts, shared/scriptText.ts and content/questLines.ts (no node:*) and types. Which argument is which kind is
 * declared once, beside the op list: shared/scriptText.ts `OP_ARGS` (script-op-single-declaration); this table cites it.
 *
 * Parse = `performMatchedAction`: a record text splits on "\n" into lines, a line on ":" into tokens, `opOf` (SAMETO prefix,
 * first match in the DLL chain order) names the op, arguments are successive ATOL reads after the first word (`argsOf`).
 * A block does not say how it will be run (pattern lines `performSpecialCommand`, whole lines `performTextBlockAsSpecialCommand`,
 * `N:` thresholds `performRandomBlock`), so the extractor reads every token of every line (as `blockIsLive` does). The first
 * token of a multi-token line may be a pattern or a threshold: it is still read for refs (an op wins), but an unknown one is
 * not warned about. Prose passes through harmlessly: an id argument that reads 0 (no digits) is "none" and is skipped.
 *
 * op            arg  kind        source
 * ------------  ---  ----------  ----------------------------------------------------------------------------------
 * price         1    messages    script.ts:309 tellMessage(a(1)) when the purse is short
 * cast          0    spells      script.ts:320 gameData.spells.has(id); castNoTarget (host.ts castNoTarget)
 * giveability   1    spells      script.ts:325 only when arg0 == 160 (ABILITY_LEARN_SPELL): value -> host.addSpell
 * teleport      0,1  rooms       script.ts:500 teleport(room, map) -> host.teleport getRoom({map, x: room}); "map/room"
 *                                (either 0 = none: skipped). teleport_<area> draws from fixed ranges: no ref (random draw)
 * nomonsters    0    messages    script.ts:373 fail(a(0)) -> tellMessage
 * monsters      0    messages    script.ts:377 fail(a(0))
 * needmonster   0,1  monsters,   script.ts:379 roomMonsterIds().includes(a(0)) (host.ts roomMonsterIds = template ids);
 *                    messages    a(1) the fail message
 * summon        0    monsters    script.ts:381 host.summonMonster -> generator.generate({specific: id}) (template id)
 * message       0    messages    script.ts:383 tellMessage(a(0))
 * takeitem      0,1  items,      script.ts:386 host.removeInventoryItem(id) (items); a(1) fail message
 *                    messages
 * giveitem      0    items       script.ts:398 host.addInventoryItem / addRoomItem -> gameData.items
 * hideitem      0    items       script.ts:407 host.addRoomItem(a(0), true)
 * goodaligned   1    messages    script.ts:419 fail(a(1))
 * evilaligned   1    messages    script.ts:421 fail(a(1))
 * minlevel      1    messages    script.ts:423 fail(a(1))
 * maxlevel      1    messages    script.ts:427 fail(a(1))
 * class         0    classes     script.ts:415 p.classId !== int16(a(0))
 * race          0    races       script.ts:417 p.raceId !== int16(a(0))
 * checkitem     0,1  items,      script.ts:431 host.carriesItem(a(0)) (templateId); a(1) fail message
 *                    messages
 * failitem      0,1  items,      script.ts:433 same
 *                    messages
 * text          0    textblocks  script.ts:435 longText -> gameData.textBlocks.get(a(0))
 * roomtext      0    textblocks  script.ts:438 longText(.., true)
 * roomitem      0,1  items,      script.ts:441 host.roomHasItem(a(0)) (templateId); a(1) fail message
 *                    messages
 * failroomitem  0,1  items,      script.ts:443 same
 *                    messages
 * clearitem     0,1  items,      script.ts:445 host.clearRoomItem(a(0)) (templateId); a(1) fail message
 *                    messages
 * failability   1    messages    script.ts:455 fail(a(1)) (arg0 is an ability id: not an indexed record)
 * remoteaction  1    messages    script.ts:457 host.remoteAction(room, msg, code, exit) -> textExits.ts remoteExitAction
 *                                messages.get(msgId). Arg 0 is a room NUMBER on the player's current map: not static, no ref
 * random        0    textblocks  script.ts:464 performRandomBlock(host, a(0)); host.ts blockIsLive
 * testskill     1    textblocks  script.ts:528 skillOp: after the skill word, a(0) = bonus, a(1) = fail block
 *                                (performTextBlockAsSpecialCommand); host.ts blockIsLive
 * checkskill    1    messages    script.ts:528 skillOp: a(1) = tellMessage(int16(a(1)))
 * checkspell    0,1  spells,     script.ts:479 active spell id (p.activeSpells spellId); a(1) = fail text block
 *                    textblocks  (performTextBlockAsSpecialCommand); host.ts blockIsLive
 * learnspell    0    spells      script.ts:494 learnSpellOp: gameData.spells.get(id)
 *
 * No id argument: addexp, addevil, adddelay, givecoins, test_tournament, flag (a flag number), and the ability ops
 * giveability/addability/removeability/checkability/testability/failability arg 0 (an ability id, an enum: nothing in the
 * content schema references `abilitynames` by id).
 */
import { TELEPORT_AREAS, atol, blockParts, opOf, sameto } from "../quests/script.js";
import { OP_ARGS } from "../shared/scriptText.js";
import type { TextBlock } from "../types/templates.js";
import type { ContentKind } from "@lazarus/game-model";
import { argRefId } from "./questLines.js";

export interface ScriptRef {
  op: string;
  refKind: ContentKind;
  refId: string;
  part: number;
  line: number;
}
/**
 * A room the script reaches that is not a fixed id: `remoteaction`'s room number is on the PLAYER'S current map
 * (quests/host.ts remoteAction), and `teleport_<area>` draws from the engine's fixed ranges (script.ts TELEPORT_AREAS).
 * The world check resolves these against the rooms that exist.
 */
export type ScriptTarget =
  | { op: "remoteaction"; room: number; part: number; line: number }
  | { op: "teleport_area"; area: string; map: number; ranges: readonly [number, number][]; part: number; line: number };

export interface ScriptProblem {
  severity: "warning";
  part: number;
  line: number;
  token: string;
  message: string;
}

/** SKPWRD + SKPWHT (script.ts `skipWord`): past the first word and the blanks after it. */
function skipWord(s: string): string {
  let i = 0;
  while (i < s.length && s[i] !== " " && s[i] !== "\t") i++;
  while (i < s.length && (s[i] === " " || s[i] === "\t")) i++;
  return s.slice(i);
}

/** The k-th (0-based) ATOL read after the op word, of `rest` (a string already past the op, or past the skill word). */
function argReader(afterOpWord: string): (k: number) => number {
  const words: string[] = [];
  let rest = afterOpWord;
  for (let k = 0; k < 6; k++) {
    words.push(rest);
    rest = skipWord(rest);
  }
  return (k) => atol(words[k] ?? "");
}

export function scriptRefs(block: TextBlock): { refs: ScriptRef[]; problems: ScriptProblem[]; targets: ScriptTarget[] } {
  const refs: ScriptRef[] = [];
  const targets: ScriptTarget[] = [];
  const problems: ScriptProblem[] = [];
  blockParts(block).forEach((text, part) => {
    text.split("\n").forEach((rawLine, li) => {
      const line = li + 1;
      const tokens = rawLine.replace(/\r$/, "").split(":");
      const known = tokens.map((t) => opOf(t));
      const scriptLike = known.some((o) => o !== null);
      tokens.forEach((token, ti) => {
        const op = known[ti];
        if (op === null) {
          // the interpreter skips it without a word; the first token of a multi-token line is a pattern / threshold
          if (scriptLike && token.trim() !== "" && !(ti === 0 && tokens.length > 1)) {
            problems.push({
              severity: "warning",
              part,
              line,
              token,
              message: `unknown script token "${token.trim()}": the interpreter silently skips it (no op name matches)`,
            });
          }
          return;
        }
        const add = (kind: ContentKind, id: string, o = op) => refs.push({ op: o, refKind: kind, refId: id, part, line });
        const a = argReader(skipWord(token));
        if (op === "teleport" && /^teleport_/i.test(token)) {
          // teleport_<area> draws a room from fixed ranges (a random draw: no ref); an unknown area is nothing
          const area = TELEPORT_AREAS.find(([name]) => sameto(name, token));
          if (area) targets.push({ op: "teleport_area", area: area[0], map: area[1], ranges: area[2], part, line });
          return;
        }
        // skillOp (testskill / checkskill): the skill word follows the op, the numbers follow the skill word
        const s = argReader(skipWord(skipWord(token)));
        for (const arg of OP_ARGS[op]) {
          const r = arg.afterSkillWord ? s : a;
          if (arg.when && r(arg.when[0]) !== arg.when[1]) continue;
          if (arg.playerMap) {
            const raw = r(arg.pos);
            if (raw > 0) targets.push({ op: "remoteaction", room: raw, part, line });
          } else {
            const id = argRefId(arg, r);
            if (id !== null) add(arg.kind, id);
          }
        }
        if (op === "flag") {
          problems.push({
            severity: "warning",
            part,
            line,
            token,
            message: "`flag` does nothing in vanilla: its verb is never matched",
          });
        }
      });
    });
  });
  return { refs, problems, targets };
}
