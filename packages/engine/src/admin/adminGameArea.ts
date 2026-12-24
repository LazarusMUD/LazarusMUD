// runAdmin's game verbs (adminCommands.ts split by area, SYS-platform-beta/file-splits).
import { parseSetArgs } from "./setCharacter.js";
import { parseTestTool } from "./testTools.js";
import { gatePublishArgs, publishRowArg } from "../content/publishRow.js";
import { parseGangArgs } from "./gangVerbs.js";
import { lastResetOutcome } from "./resetWorld.js";
import { RESET_MONSTERS_KEY } from "../world/activeMonsters.js";
import { parseEventsArgs, parseOptionsArgs, parseRatesArgs } from "./adminArgs.js";
import { requireAccount, characterNamed, type AdminCtx } from "./adminShared.js";

/** The running game: broadcasts, wipes, gangs, character settings, restarts, rates, events, options, world, spawns, content, characters. False when the line is not one of this area's (runAdmin tries the next area). */
export async function gameArea(c: AdminCtx): Promise<boolean> {
  const { argv, db, io, json, area, verb, rest, queued, ask } = c;
  if (area === "broadcast" && verb) {
    await queued(db.adminCommands.enqueueAdminCommand("broadcast", [verb, ...rest].join(" ")));
  } else if (area === "wipe" && verb === "--all") {
    if (!rest.includes("--yes")) throw new Error("wipe --all deletes every character; add --yes to confirm");
    await queued(db.adminCommands.enqueueAdminCommand("wipe", "--all"));
  } else if (area === "wipe" && verb && !rest.length) {
    await queued(db.adminCommands.enqueueAdminCommand("wipe", requireAccount(db, verb).account_name));
  } else if (area === "delete-account" && verb) {
    if (!rest.includes("--yes")) throw new Error("delete-account erases the account and its character for good; add --yes to confirm");
    await queued(db.adminCommands.enqueueAdminCommand("delete-account", requireAccount(db, verb).account_name));
  } else if (area === "gang" && verb) {
    const spec = parseGangArgs([verb, ...rest]);
    if (typeof spec === "string") throw new Error(spec);
    await ask("gang", JSON.stringify(spec));
  } else if (area === "set" && verb) {
    // A character name (picks that character; ADR-0024) or an account name (its first character); the server resolves
    // which. SYS-platform-beta/admin-set-character-target.
    const character = characterNamed(db, verb);
    const account = db.findAccount(verb);
    if (character && account && character.account_id !== account.id) throw new Error(`${verb} is the name of one account and of a character on a different account. To pick the character, type its full name, first and last.`);
    const target = character?.name ?? requireAccount(db, verb).account_name;
    io.error(character ? `set: character ${character.name}` : `set: account ${target} (its first live, else saved, character)`);
    const spec = parseSetArgs(target, rest);
    if (typeof spec === "string") throw new Error(spec);
    await queued(db.adminCommands.enqueueAdminCommand("set", JSON.stringify(spec)));
  } else if (area === "test-tools") {
    // SYS-platform-beta/console-test-tools: move <character> <map> <room> | give <character> <item id> [count] | teach <character> <spell id> | set <character> <field> <number> ... | show | find
    const spec = parseTestTool(verb, rest[0], rest.slice(1));
    if (typeof spec === "string") throw new Error(spec);
    await ask("test-tools", JSON.stringify(spec));
  } else if (area === "restart" && (verb === "in" || verb === "now")) {
    const minutes = verb === "now" ? 0 : Number(rest[0]);
    if (!(minutes >= 0 && minutes <= 1440) || (verb === "in" && !/^\d+(\.\d+)?$/.test(rest[0] ?? ""))) throw new Error("restart in <minutes> (0-1440) [--stop [--as-restart]]");
    // --stop: the same countdown, worded as a shutdown and ending without an exit; the console's timed Stop engine
    // then stops the container (SYS-platform-beta/stop-restart-warnings).
    // --as-restart (with --stop): Settings Apply, which starts the game again at once, so players read restart.
    const stop = argv.includes("--stop");
    const say = stop && argv.includes("--as-restart") ? { say: "restart" } : {};
    await queued(db.adminCommands.enqueueAdminCommand("restart", JSON.stringify(stop ? { seconds: Math.round(minutes * 60), stop, ...say } : { seconds: Math.round(minutes * 60) })));
  } else if (area === "restart" && verb === "cancel") {
    await queued(db.adminCommands.enqueueAdminCommand("restart-cancel"));
  } else if (area === "rates") {
    const spec = parseRatesArgs([verb, ...rest].filter((a): a is string => a !== undefined));
    if (typeof spec === "string") throw new Error(spec);
    await ask("rates", JSON.stringify(spec));
  } else if (area === "events") {
    const spec = parseEventsArgs(verb, rest.filter((a): a is string => a !== undefined));
    if (typeof spec === "string") throw new Error(spec);
    await ask("events", JSON.stringify(spec));
  } else if (area === "options") {
    const spec = parseOptionsArgs([verb, ...rest].filter((a): a is string => a !== undefined));
    if (typeof spec === "string") throw new Error(spec);
    await ask("options", JSON.stringify(spec));
  } else if (area === "world" && verb === "reset-monsters" && (rest.length === 0 || (rest.length === 1 && rest[0] === "cancel"))) {
    // Read at the next boot (world/activeMonsters.ts resetMonstersIfAsked); nothing changes in the running world.
    const cancel = rest[0] === "cancel";
    db.settings.setServerSetting(RESET_MONSTERS_KEY, cancel ? null : "1");
    db.adminCommands.recordAdminAction("reset-monsters", cancel ? "cancel" : "", "done");
    io.log(json ? JSON.stringify({ resetMonsters: !cancel }) : cancel ? "monster reset cancelled" : "monsters reset at the next restart");
  } else if (area === "world" && verb === "reset" && ["in", "now", "cancel"].includes(rest[0] ?? "")) {
    // SYS-platform-beta/reset-world: a restart countdown that carries the reset; the server asks the next boot for it at 0.
    const words = rest.filter((a) => a !== "--yes");
    if (words[0] === "cancel") {
      await queued(db.adminCommands.enqueueAdminCommand("restart-cancel", "reset"));
      return true;
    }
    const minutes = words[0] === "now" ? 0 : Number(words[1]);
    if (words.length !== (words[0] === "now" ? 1 : 2) || !/^\d+(\.\d+)?$/.test(words[1] ?? "0") || minutes > 1440) throw new Error("world reset in <minutes> (0-1440) --yes | world reset now --yes | world reset cancel");
    if (!rest.includes("--yes")) throw new Error("world reset deletes every character and gang and puts the monsters, floors and shops back as on a first start (accounts and the world stay; a backup is made first); add --yes to confirm");
    await queued(db.adminCommands.enqueueAdminCommand("restart", JSON.stringify({ seconds: Math.round(minutes * 60), reset: true })));
  } else if (area === "spawn" && verb && rest.length === 2 && [verb, ...rest].every((w) => /^\d+$/.test(w))) {
    // spawn <monster id> <map> <room>: one monster into a room of the running world (a test aid; nothing is announced)
    await queued(db.adminCommands.enqueueAdminCommand("spawn", [verb, ...rest].join(" ")), true);
  } else if (area === "world" && verb === "coin-sweep" && !rest.length) {
    await queued(db.adminCommands.enqueueAdminCommand("coin-sweep"), true);
  } else if (area === "world" && verb === "status" && !rest.length) {
    const pending = db.settings.serverSettings()[RESET_MONSTERS_KEY] === "1";
    const last = lastResetOutcome(db);
    io.log(json ? JSON.stringify({ resetMonsters: pending, lastReset: last })
      : `${pending ? "monster reset pending (next restart)" : "no monster reset pending"}; ${!last ? "no world reset so far" : last.ok ? `world reset at ${last.at}` : `world reset failed at ${last.at}, nothing was reset: ${last.error}`}`);
  } else if (area === "status" && !verb) {
    await ask("status");
  } else if (area === "profile" && verb === "cpu" && rest.length <= 1) {
    // SYS-platform-beta/vps-engine-cpu-episodes: a CPU profile of every engine thread into <data>/profiles
    await queued(db.adminCommands.enqueueAdminCommand("profile-cpu", rest[0] ?? ""), true);
  } else if (area === "content" && verb === "publish" && gatePublishArgs(rest)) {
    // SYS-platform-beta/editor-publish-backend: publish change sets into the running world (ADR-0034); the result is the
    // publisher's outcome, once applied or refused. This is the publish gate's own transport (content/publishRow.ts,
    // content/service.ts publishLive): `--author` names who publishes, asked by the add-on before the gate is called. A
    // bundle is `<d>,<d>,...`: one publish, consecutive revisions, all or none. The editor's own CLI verbs (a no-author
    // publish as the CLI, `content schedule`) were dropped at editor-addon-move M3 3b-ii (main s767): the editor's page
    // does both, and an add-on cannot add verbs to this CLI (it runs in the engine container; add-ons load on the host).
    const { draftIds, author } = gatePublishArgs(rest)!;
    await queued(db.adminCommands.enqueueAdminCommand("content-publish", publishRowArg(draftIds, author)), true);
  } else if (area === "content" && verb === "live-use" && rest.length === 1) {
    // the holders of the records named ([{kind, id}] JSON), for the editor's publish preview (a lookup: never an action)
    await ask("content-live-use", rest[0]);
  } else if (area === "offline-stop" && verb) {
    // SYS-platform-beta/offline-console: end a character's offline run (it walks out and quits; the card says the sysop stopped it)
    await queued(db.adminCommands.enqueueAdminCommand("offline-stop", [verb, ...rest].join(" ")));
  } else if (area === "kick-char" && verb) {
    await queued(db.adminCommands.enqueueAdminCommand("kick-char", [verb, ...rest].join(" ")));
  } else if (area === "wipe-char" && verb) {
    if (!rest.includes("--yes")) throw new Error("wipe-char deletes that character for good; add --yes to confirm");
    await queued(db.adminCommands.enqueueAdminCommand("wipe-char", [verb, ...rest.filter((a) => a !== "--yes")].join(" ")));
  } else return false;
  return true;
}
