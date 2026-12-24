import { CommandDispatcher } from "./dispatch.js";
import { lookCommand, exitsCommand } from "./look.js";
import { directionCommands } from "./move.js";
import { attackCommand } from "./attack.js";
import { statusCommand } from "./status.js";
import { healthCommand } from "./health.js";
import { whoCommand } from "./who.js";
import { restCommand, breakCommand } from "./rest.js";
import { trainCommand } from "./train.js";
import { expCommand } from "./exp.js";
import { talkCommand, setCommand } from "./talk.js";
import { profileCommand, pageCommand } from "./prefs.js";
import { inventoryCommand } from "./inventory.js";
import { getCommand } from "./get.js";
import { dropCommand } from "./drop.js";
import { wieldCommand, armCommand, readyCommand, equipCommand, wearCommand, removeCommand, unreadyCommand } from "./equip.js";
import { listCommand, buyCommand, sellCommand, appraiseCommand } from "./shop.js";
import { wealthCommand } from "./wealth.js";
import { quitCommand } from "./quit.js";
import { statlineCommand } from "./statline.js";
import { rerollCommand } from "./reroll.js";
import { aidCommand } from "./aid.js";
import { forgiveCommand } from "./forgive.js";
import { suicideCommand } from "./suicide.js";
import { punchCommand, kickCommand, jumpkickCommand } from "./martial.js";
import { smashCommand, backstabCommand } from "./specialAttack.js";
import { eatCommand, drinkCommand, useCommand, readCommand } from "./consume.js";
import { helpCommand } from "./help.js";
import { mapCommand } from "./map.js";
import { trackCommand } from "./track.js";
import { openCommand, closeCommand, lockCommand, bashCommand } from "./doors.js";
import { keysCommand } from "./keys.js";
import { actionListCommand } from "./actionList.js";
import { greetCommand, askCommand } from "./npc.js";
import { globalCommand } from "./global.js";
import { meditateCommand } from "./meditate.js";
import { lightCommand } from "./light.js";
import { disarmCommand } from "./disarm.js";
import { searchCommand } from "./search.js";
import { hideCommand } from "./hide.js";
import { sneakCommand } from "./sneak.js";
import { picklockCommand } from "./picklock.js";
import { castCommand, invokeCommand } from "./cast.js";
import { purgeCommand } from "./purge.js";
import { spellsCommand, powersCommand } from "./spells.js";
import { gossipCommand, auctionCommand, whisperCommand, directCommand, quietCommand, briefCommand, verboseCommand, forgetCommand, broadcastCommand } from "./chat.js";
import { giveCommand } from "./give.js";
import { dragCommand } from "./drag.js";
import { saveCommand, versionCommand, feedbackCommand } from "./host.js";
import { stashCommand } from "./frozenRefusals.js";
import { stockCommand, unstockCommand, markupCommand } from "./gangShop.js";
import { broadgangCommand, createCommand, promoteCommand, demoteCommand } from "./gang.js";
import { robCommand } from "./rob.js";
import {
  inviteCommand, followCommand, joinCommand, partyCommand, frontrankCommand, midrankCommand, backrankCommand,
  uninviteCommand, leaveCommand, shareCommand, disbandCommand,
} from "./party.js";

export { CommandDispatcher } from "./dispatch.js";
export type { CommandContext, CommandHandler } from "./dispatch.js";

export function createDefaultDispatcher(): CommandDispatcher {
  const dispatcher = new CommandDispatcher();

  dispatcher.register(lookCommand);
  // EXITS (0x49): `_DISPLAY_VISIBLE_EXITS` alone (slice-a-ship census, F-158).
  dispatcher.register(exitsCommand, ["EXITS"]);
  for (const cmd of directionCommands) {
    dispatcher.register(cmd);
  }
  dispatcher.register(attackCommand, ["ATTACK"]);
  dispatcher.register(statusCommand);
  dispatcher.register(healthCommand);
  dispatcher.register(whoCommand, ["WHO", "SCAN"]); // SC/SCA/WHO/SCAN are all index 0x3a (F-137)
  dispatcher.register(restCommand);
  dispatcher.register(breakCommand, ["BREAK"]);
  dispatcher.register(trainCommand);
  dispatcher.register(expCommand, ["EXPERIENCE"]);
  // SAY is NOT registered (F-107). `_PARSE_COMMAND` has no SAY index — `SA`
  // reaches SAVE and `SAY` diverges at the third character — and the oracle
  // confirms it: `say hello` answers `You say "say hello"`, i.e. the whole
  // input went to the speech FALLTHROUGH, which `server.cmds.handleSay` owns.
  // Registering it made `say` a command the real game does not have.
  dispatcher.register(talkCommand);
  dispatcher.register(setCommand);
  dispatcher.register(inventoryCommand);
  dispatcher.register(getCommand);
  dispatcher.register(dropCommand);
  dispatcher.register(wieldCommand, ["WIELD"]);
  dispatcher.register(armCommand, ["ARM"]);
  dispatcher.register(readyCommand, ["READY"]);
  dispatcher.register(equipCommand, ["EQUIP"]); // EQ/EQU/EQUI/EQUIP all index 0x5b
  dispatcher.register(wearCommand);
  dispatcher.register(removeCommand);
  dispatcher.register(unreadyCommand, ["UNREADY"]);
  dispatcher.register(listCommand);
  // BUY and ORDER are one index (0x25 -> _CMD_BUY); ORDER was unregistered (F-158).
  dispatcher.register(buyCommand, ["BUY", "ORDER"]);
  dispatcher.register(sellCommand);
  dispatcher.register(appraiseCommand, ["APPRAISE"]);
  dispatcher.register(wealthCommand);
  dispatcher.register(quitCommand);
  dispatcher.register(statlineCommand);
  dispatcher.register(rerollCommand);
  dispatcher.register(aidCommand);
  dispatcher.register(forgiveCommand);
  dispatcher.register(suicideCommand);
  dispatcher.register(punchCommand, ["PUNCH"]);
  dispatcher.register(kickCommand, ["KICK"]);
  dispatcher.register(jumpkickCommand, ["JUMPKICK"]);
  // F-101: attack types 7 and 4. BASH (type 6) is registered with the door
  // command below, because the DLL routes both through one _CMD_BASH.
  dispatcher.register(smashCommand, ["SMASH"]);
  dispatcher.register(backstabCommand, ["BACKSTAB"]);
  dispatcher.register(eatCommand);
  dispatcher.register(drinkCommand);
  dispatcher.register(useCommand);
  dispatcher.register(readCommand, ["READ"]);
  dispatcher.register(helpCommand, ["HELP"]);
  dispatcher.register(mapCommand);
  dispatcher.register(trackCommand);
  dispatcher.register(openCommand, ["OPEN"]);
  dispatcher.register(closeCommand, ["CLOSE"]);
  dispatcher.register(lockCommand, ["LOCK"]);
  dispatcher.register(bashCommand, ["BASH"]);
  dispatcher.register(keysCommand, ["KEYS"]);
  dispatcher.register(actionListCommand, ["ACTION"]);
  dispatcher.register(greetCommand, ["GREET"]);
  dispatcher.register(globalCommand, ["GLOBAL"]);
  dispatcher.register(askCommand, ["ASK"]);
  dispatcher.register(meditateCommand, ["MEDITATE"]);
  dispatcher.register(lightCommand, ["LIGHT"]);
  dispatcher.register(disarmCommand, ["DISARM"]);
  dispatcher.register(searchCommand, ["SEARCH"]);
  // F-112: HIDE (command-table code 0x41, min "HID") + SNEAK (0x40, min "SN"). Names
  // uppercase to the canonical command-table entries, so the abbreviation lookup resolves.
  dispatcher.register(hideCommand, ["HIDE"]);
  dispatcher.register(sneakCommand, ["SNEAK"]);
  // F-113: PICKLOCK (command-table code 0x42, min "PI"). Name uppercases to the
  // canonical command-table entry so the abbreviation lookup resolves. Fidelity
  // Unverified — confirm-capture deferred.
  dispatcher.register(picklockCommand, ["PICKLOCK"]);
  // F-097 caster milestone: CAST (0x1f, min "C") + INVOKE (0x6c). Verb-agnostic at
  // apply — separate handlers only so the tier gate knows which verb was typed.
  dispatcher.register(castCommand, ["CAST"]);
  dispatcher.register(invokeCommand, ["INVOKE"]);
  // F-204 (SYS-spells/purge-verb): PURGE <spell> (0x81) is a player verb, not sysop maintenance. Only the complete word PURGE reaches it.
  dispatcher.register(purgeCommand, ["PURGE"]);
  // F-097: SPELLS / POWERS known-list display. Names uppercase to the command-table
  // entries so the abbreviation lookup resolves; tier-gated inside the handlers.
  dispatcher.register(spellsCommand, ["SPELLS"]);
  dispatcher.register(powersCommand, ["POWERS"]);
  // SYS-chat / SYS-give-drag / SYS-party / SYS-preferences (Slice A+, live social.json 2026-10-12).
  dispatcher.register(gossipCommand, ["GOSSIP"]);
  dispatcher.register(auctionCommand, ["AUCTION"]);
  dispatcher.register(whisperCommand, ["WHISPER"]);
  dispatcher.register(broadcastCommand, ["BROADCAST"]);
  dispatcher.register(forgetCommand, ["FORGET"]);
  dispatcher.register(directCommand, ["DIRECT"]);
  dispatcher.register(quietCommand, ["QUIET"]);
  dispatcher.register(briefCommand, ["BRIEF"]);
  dispatcher.register(verboseCommand, ["VERBOSE"]);
  dispatcher.register(profileCommand, ["PROFILE"]);
  dispatcher.register(pageCommand, ["PAGE"]);
  dispatcher.register(saveCommand, ["SAVE"]);
  dispatcher.register(versionCommand, ["VERSION"]);
  dispatcher.register(feedbackCommand, ["FEEDBACK"]);
  dispatcher.register(robCommand, ["ROB"]);
  dispatcher.register(stashCommand, ["STASH"]);
  dispatcher.register(stockCommand, ["STOCK"]);
  dispatcher.register(broadgangCommand, ["BROADGANG"]);
  dispatcher.register(createCommand, ["CREATE"]);
  dispatcher.register(promoteCommand, ["PROMOTE"]);
  dispatcher.register(demoteCommand, ["DEMOTE"]);
  dispatcher.register(unstockCommand, ["UNSTOCK"]);
  dispatcher.register(markupCommand, ["MARKUP"]);
  dispatcher.register(disbandCommand, ["DISBAND"]);
  dispatcher.register(dragCommand, ["DRAG"]);
  dispatcher.register(giveCommand, ["GIVE"]);
  dispatcher.register(inviteCommand, ["INVITE"]);
  dispatcher.register(followCommand, ["FOLLOW"]);
  dispatcher.register(joinCommand, ["JOIN"]);
  dispatcher.register(partyCommand, ["PARTY"]);
  dispatcher.register(frontrankCommand, ["FRONTRANK"]);
  dispatcher.register(midrankCommand, ["MIDRANK"]);
  dispatcher.register(backrankCommand, ["BACKRANK"]);
  dispatcher.register(uninviteCommand, ["UNINVITE"]);
  dispatcher.register(leaveCommand, ["LEAVE"]);
  dispatcher.register(shareCommand, ["SHARE"]);

  return dispatcher;
}
