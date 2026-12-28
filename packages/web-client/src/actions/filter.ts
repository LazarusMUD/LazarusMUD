import { ACTIONS, DIRECTIONS, type ActionDef, type Capability, type DirectionDef } from "@lazarus/automation/model/actions/catalog";
import { worldVerb } from "@lazarus/automation/automation/worldCommand";
import { hereList, type Occupants } from "@lazarus/automation/model/occupants";
import { coinEntry, getWord } from "@lazarus/automation/model/currency";

/** The slice of game state the action bar reads. */
export interface ActionRoomState {
  /** The engine's occupants (spec §6.4); null before the first message. */
  occupants: Occupants | null;
  /** The parsed "Also here:" line; the fallback while `occupants` is null. */
  monstersInRoom: readonly string[];
  itemsOnGround: readonly string[];
  /** Names from the last `who`; used to keep players out of the attack target. */
  playersOnline: readonly { name: string }[];
  /** In a bank room (the map's landmark for this room) and the copper carried (the `purse` push); Deposit All reads both. */
  bank?: { here: boolean; copper: number };
  /** In a goods shop room (the map's landmark, SYS-platform-beta/v15-shop-button); absent = not known (Original, ship gate): no Shop. */
  shop?: { here: boolean };
}

/** `deposit` reads at most nine digits of copper (engine `commands/bank.ts` parseAmount). */
// cap: source packages/engine/src/commands/bank.ts:43 parseAmount reads at most nine digits of copper
export const MAX_DEPOSIT = 999_999_999;

/**
 * Deposit All: the coins carried as copper, `deposit <copper>` (the one argument the game's DEPOSIT takes), in as many lines
 * as the nine-digit cap needs. Nothing to send without coins or outside a bank.
 */
export function depositCommands(bank: ActionRoomState["bank"]): string[] {
  if (!bank?.here || !(bank.copper > 0)) return [];
  const out: string[] = [];
  for (let left = Math.floor(bank.copper); left > 0; left -= MAX_DEPOSIT) out.push(`${worldVerb("deposit", "DEPOSIT")} ${Math.min(left, MAX_DEPOSIT)}`);
  return out;
}

/**
 * One `g <n> <word>` per coin type on the ground (a count plus a coin name, as), piles of a type summed. The word is the
 * shortest one the DLL's `_MATCH_STRING` gives to that currency and not an earlier one (`currency.ts` getWord: "c".."r",
 * or a word of the server's USRCURNM name); a currency no word can take gets no button.
 */
export function coinCommands(itemsOnGround: readonly string[]): string[] {
  const totals = new Map<string, number>();
  for (const item of itemsOnGround) {
    const coin = coinEntry(item);
    const word = coin && getWord(coin.key);
    if (coin && word) totals.set(word, (totals.get(word) ?? 0) + coin.count);
  }
  const get = worldVerb("g", "GET");
  return [...totals].map(([word, n]) => `${get} ${n} ${word}`);
}

/**
 * The attack target: the monster the player is already attacking, else the first monster here that
 * may attack the player (the engine's `hostile` marks), else the first monster here (spec §3.4), so a
 * press mid-fight never switches targets and a neutral listed first isn't picked over a hostile. The engine matches a full name
 * exactly before any prefix (`commands/actionTarget.ts`), so the whole name is sent.
 */
export function attackTarget(state: ActionRoomState): string | null {
  const here = hereList(state);
  if (here.fighting !== undefined) return here.monsters[here.fighting] ?? null;
  // A monster that may attack the player comes first, so a neutral one listed ahead of it isn't picked.
  return here.monsters[here.hostile?.[0] ?? 0] ?? null;
}

/**
 * The phone strip's Attack target (client-ui-spec §7.4.1): the first monster here that may attack
 * the player (the engine's `hostile` marks), so shopkeepers and trainers are not offered. Without
 * the marks (the parser fallback) any monster may, as for the Attack button.
 */
export function stripAttackTarget(state: ActionRoomState): string | null {
  const here = hereList(state);
  if (!here.hostile) return attackTarget(state);
  const i = here.fighting !== undefined && here.hostile.includes(here.fighting) ? here.fighting : here.hostile[0];
  return i === undefined ? null : (here.monsters[i] ?? null);
}

/** A visible action plus the exact command lines a press sends. */
export interface ResolvedAction {
  def: ActionDef;
  commands: string[];
}

/**
 * The actions to show. `caps` is null until the engine's first `capabilities` message;
 * until then no capability-gated action shows (spec §6.1: the client never guesses).
 */
export function visibleActions(caps: readonly Capability[] | null, state: ActionRoomState): ResolvedAction[] {
  const out: ResolvedAction[] = [];
  for (const def of ACTIONS) {
    if (def.requires && !caps?.includes(def.requires)) continue;
    const commands = actionCommands(def, state);
    // A bank action stays on the bar, greyed, so the bar doesn't jump on entering a bank.
    if (commands.length > 0 || def.when === "bank") out.push({ def, commands });
  }
  return out;
}

/** The lines a press of one catalog action sends here (empty = nothing to act on); shared with a bar's Game Action slot. */
export function actionCommands(def: ActionDef, state: ActionRoomState): string[] {
  switch (def.when) {
    case "coinsOnGround":
      return coinCommands(state.itemsOnGround);
    case "monsterHere": {
      const target = attackTarget(state);
      return target ? [`${worldVerb(def.command, def.resolvesTo)} ${target}`] : [];
    }
    case "bank":
      return depositCommands(state.bank);
    case "shop":
      return state.shop?.here ? [worldVerb(def.command, def.resolvesTo)] : [];
    default:
      return [worldVerb(def.command, def.resolvesTo)];
  }
}

const DIRECTION_BY_NAME = new Map(DIRECTIONS.map((d) => [d.resolvesTo.toLowerCase(), d]));
// A secret passage or door up or down is named "above" / "below" (engine `commands/look.ts` PASSAGE_DIRECTION).
DIRECTION_BY_NAME.set("above", DIRECTION_BY_NAME.get("up")!);
DIRECTION_BY_NAME.set("below", DIRECTION_BY_NAME.get("down")!);

/**
 * The direction an obvious-exits entry leads: its last direction word (a bare direction, a closed-door form, a secret-passage form). The engine names each exit by appending the direction
 * (`commands/look.ts` `obviousExitsLine`).
 */
export function exitDirection(exit: string): DirectionDef | null {
  const words = exit.toLowerCase().split(/\s+/);
  for (let i = words.length - 1; i >= 0; i--) {
    const dir = DIRECTION_BY_NAME.get(words[i]);
    if (dir) return dir;
  }
  return null;
}

/** The direction commands of the room's exits; the pad dims the rest (spec §4.2). */
export function exitCommands(exits: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const e of exits) {
    const dir = exitDirection(e);
    if (dir) out.add(dir.command);
  }
  return out;
}
