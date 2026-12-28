// The server's results and the sysop's actions in plain words (SYS-platform-beta/console-command-queue,
// console-server-strings), ported from the old console.js. Text that names a place in the console names the new
// navigation (SYS-platform-beta/console-nav-topbar).
import { cliAs, pj } from "./api";
import { arrOf, isBool, isStr, nul, opt, optNul, parsedAs, shape } from "./reply";
import { cap1, fmtSecs, fmtSecsLater, fmtWhen, plural } from "./format";

/** What the sysop asked for, as a short sentence. */
export function actionName(verb: string, arg = ""): string {
  // The verb's JSON argument, read loosely: every field is optional words or numbers.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = (pj(arg) ?? {}) as Record<string, any>;
  switch (verb) {
    case "kick": case "kick-char": return `Disconnect ${arg}`;
    case "offline-stop": return `Stop ${arg}'s autopilot`;
    case "ban": return `Ban ${j.account ?? arg}${j.days ? ` for ${plural(j.days, "day")}` : ""}${j.reason ? `. Reason: ${j.reason}${j.showReason ? ". The player sees it" : ""}` : ""}`;
    case "mute": return `Mute ${j.account ?? arg}${j.days ? ` for ${plural(j.days, "day")}` : ""}${j.reason ? `. Reason: ${j.reason}${j.showReason ? ". The player sees it" : ""}` : ""}`;
    case "unmute": return `Unmute account ${arg}`;
    case "signout": return j.reason === "sysopReset" ? `Reset ${j.account ?? arg}'s password and sign them out`
      : j.reason === "sysopRevoke" ? `Sign ${j.account ?? arg} out of every device` : `Sign out ${j.account ?? arg}`;
    case "unban": return `Unban account ${arg}`;
    case "ban-ip": return `Ban ${j.name ? `the address of ${j.name}` : j.login ? `the address of sign-in #${j.login}` : j.ip ? "an address typed by hand" : arg}${j.days ? ` for ${plural(j.days, "day")}` : ""}${j.reason ? `. Reason: ${j.reason}` : ""}`;
    case "unban-ip": return `Lift address ban #${arg}`;
    case "broadcast": return `Broadcast "${arg}"`;
    case "wipe": return arg === "--all" ? "Wipe every character" : `Wipe ${arg}'s character`;
    case "wipe-char": return `Wipe the character ${arg}`;
    case "delete-account": return `Delete the account ${arg}`;
    case "erase-account": return `Erase the account ${arg} now`;
    case "rename": return `Rename ${j.name} to ${[j.given, j.family].filter(Boolean).join(" ")}`;
    case "set": {
      const who = j.account;
      if (j.field === "hp" && j.value === "full") return `Heal ${who} to full`;
      if (j.field === "topten") return `${j.value === "hide" ? `Hide ${who} from` : `Show ${who} on`} the character top ten`;
      if (j.field === "gang") return j.value === "none" ? `Take ${who} out of their gang` : `Move ${who} to the gang ${j.value}`;
      if (j.field === "coins") return `Set ${who}'s ${j.denomination} to ${j.value}`;
      return `Set ${who}'s ${j.field === "exp" ? "experience" : j.field === "hp" ? "hit points" : j.field} to ${j.value}`;
    }
    case "test-tools":
      if (j.op === "move") return `Move ${j.character} to map ${j.map} room ${j.room}`;
      if (j.op === "give") return `Give ${j.character} ${j.count > 1 ? `${j.count} of ` : ""}item ${j.item}`;
      if (j.op === "teach") return `Teach ${j.character} spell ${j.spell}`;
      if (j.op === "set") return `Set ${j.character}'s ${Object.entries(j.values ?? {}).map(([f, v]) => `${f === "evil" ? "evil points" : f} to ${v}`).join(", ")}`;
      return `Test Tools ${j.character ?? ""}`.trim();
    case "spawn": { // "<monster id> <map> <room>"
      const [id, map, room] = arg.split(" ");
      return `Spawn monster ${id} in map ${map} room ${room}`;
    }
    case "restart": return j.reset ? (j.seconds ? `Reset the world in ${fmtSecsLater(j.seconds)}` : "Reset the world now") : j.stop ? `Stop the game server in ${fmtSecsLater(j.seconds ?? 0)}` : j.seconds === 0 ? "Restart now" : `Restart in ${fmtSecsLater(j.seconds ?? 0)}`;
    case "restart-cancel": return arg === "reset" ? "Cancel the world reset" : "Cancel a restart or stop";
    case "reset-world": return "Reset the world"; // the boot's own row: how it went
    case "rates": {
      const name: Record<string, string> = {
        expMultiplier: "experience", cashMultiplier: "coins", bannerLabel: "banner text", notice: "server notice",
        dropMultiplier: "item drops", spawnMultiplier: "monster spawns", regenMultiplier: "health and mana regeneration",
      };
      const parts = Object.entries(j).map(([k, v]) => (v === null ? `${name[k] ?? k} back to default` : k === "bannerLabel" || k === "notice" ? `${name[k]} "${v}"` : `${name[k] ?? k} ×${v}`));
      return `Change rates: ${parts.join(", ")}`;
    }
    case "events": {
      if (j.end) return `End event ${j.end}`;
      if (j.seriesStop) return `Stop repeating event ${j.seriesStop.id}${j.seriesStop.endRunning ? " and end its run" : ""}`;
      if (j.seriesStart || j.seriesEdit) {
        const x = j.seriesStart ?? j.seriesEdit, what = evWhat(x);
        const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].filter((_, d) => (x.days ?? []).includes(d)).join(", ");
        const at = `${String(Math.floor((x.startMinute ?? 0) / 60)).padStart(2, "0")}:${String((x.startMinute ?? 0) % 60).padStart(2, "0")}`;
        return `${j.seriesEdit ? `Change repeating event ${j.seriesEdit.id}` : "Start repeating event"}: ${x.name}${what ? ` (${what})` : ""}, every ${days} at ${at} for ${evLen(x.minutes * 60000)}`;
      }
      if (j.presetDelete) return `Delete event preset ${j.presetDelete}`;
      if (j.presetSave) {
        const p = j.presetSave, what = evWhat(p);
        return `Save event preset: ${p.name}${what ? ` (${what})` : ""}, ${evLen(p.minutes * 60000)}`;
      }
      const e = j.start;
      if (!e) return "Look at the events";
      const what = evWhat(e);
      return `Start event: ${e.name}${what ? ` (${what})` : ""} for ${evLen(e.minutes * 60000)}${e.startAt ? `, from ${fmtWhen(e.startAt)}` : ""}`;
    }
    case "options": return `Change options: ${Object.entries(j).map(([k, v]) => (v === null ? `${optTitle(k)} back to default` : `${optTitle(k)} to ${v}`)).join(", ")}`;
    case "coin-sweep": return "Sweep coins off the floors";
    case "gang": {
      if (j.verb === "disband") return `Disband the gang ${j.name}`;
      if (j.verb === "hide") return `Hide the gang ${j.name} from the top gangs`;
      if (j.verb === "show") return `Show the gang ${j.name} on the top gangs`;
      if (j.verb === "size") return `Set the member count of gang ${j.name} to ${j.size}`;
      return `Gang ${j.verb ?? ""} ${j.name ?? ""}`.trim();
    }
    case "cancel-deletion": return `Cancel the deletion of ${arg}`;
    case "clear-lockout": return "Clear a sign-in lockout";
    case "request-close": return `Close player request #${j.id}`;
    case "request-reopen": return `Reopen player request #${arg}`;
    case "bug-close": return `Close bug report #${j.id}`;
    case "bugs-forward": return "Forward bug reports and requests to GitHub";
    // audit gap 43: changes the CLI makes itself, logged as done at once (recordAdminAction)
    case "invite-create": return `Make ${plural(j.count ?? 1, "invite")}${j.note ? `. Note: ${j.note}` : ""}`;
    case "invite-revoke": return `Revoke the invite ${arg}`;
    case "appeal": return arg ? `Set the ban appeal line to "${arg}"` : "Clear the ban appeal line";
    case "reset-monsters": return arg === "cancel" ? "Cancel the monster reset" : "Reset monsters at the next restart";
    case "mail-retry": return `Try mail #${arg} again now`;
    case "mail-dismiss": return `Remove mail #${arg} from the Mail Problems list`;
    case "mail-pack": return `Turn Email ${arg}`;
    case "mail-contact": return `Turn request mails ${arg}`;
    case "mail-sysop": return arg === "clear" ? "Stop request mails and clear the address" : "Set the address request mails go to";
    case "mail-remove": return `Remove ${arg}'s email address`;
    case "mail-test": return "Send a test mail";
    case "mail-notice": return `Send the notice "${arg}" to players`;
    case "mail-notice-copy": return `Mail a copy of the notice "${arg}"`;
    case "mail-notice-retry": return `Try notice #${arg}'s failed addresses again`;
    case "mail-notice-cancel": return `Cancel notice #${arg}`;
    case "webhook": return arg === "clear" ? "Clear the request webhook" : "Set the request webhook";
    case "webhook-test": return "Send a test post to the request webhook";
    case "backup": return arg ? `Back Up Now. ${arg}` : "Back Up Now";
    case "backup-schedule": { // s334: "intervalMin=60 keep=48 daily=default" (cli.ts backup schedule)
      const words: Record<string, string> = { intervalMin: "minutes between backups", keep: "recent backups kept", daily: "days with one a day", weekly: "weeks with one a week" };
      const parts = arg.split(" ").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return `${words[k] ?? k} ${v === "default" ? "back to the default" : `to ${v}`}`; });
      return `Change the backup schedule: ${parts.join(", ")}`;
    }
    case "backup-encrypt": return arg === "on" ? "Encrypt the backups kept on this computer" : "Stop encrypting the backups kept on this computer";
    case "engine-stop": return "Stop the game server now";
    case "engine-start": return "Start the game server";
    case "settings": return `Change settings: ${arg}`; // console-fact-activity-every-change: the saved settings' labels
    case "outage-alerts": return arg === "on" ? "Record that outage emails are set up in Cloudflare" : "Record that outage emails are not set up in Cloudflare";
    case "prepare-updates": return arg === "on" ? "Prepare Updates in the Background" : "Stop preparing updates in the background";
    case "play-counts": return arg === "on" ? "Turn on Play Counts (where players go, fight and die, for your builders)" : "Turn off Play Counts";
    case "time-zone": return arg ? `Set the server's time zone to ${arg}` : "Use the server computer's own time zone";
    default: return `${verb} ${arg}`.trim();
  }
}

/** Sysop option titles by key (from the Options list), so actions and errors never show a key like XTRALVL. */
let optionTitles: Record<string, string> | null = null;
export const optTitle = (k: string): string => (optionTitles && optionTitles[k]) || k;
export function keepOptionTitles(options: { name: string; title?: string; label?: string }[]): void {
  optionTitles = {};
  for (const o of options) optionTitles[o.name] = o.title ?? o.label ?? o.name;
}
/** Load the titles once when a list needs them before the Options tab was opened. */
export async function ensureOptionTitles(): Promise<void> {
  if (optionTitles) return;
  try { const r = await cliAs(nul(shape({ result: optNul(isStr) })), "options"); const j = r && r.result ? parsedAs(r.result, shape({ options: opt(arrOf(shape({ name: isStr, title: opt(isStr), label: opt(isStr) }))) }), "options") : null; if (j && j.options) keepOptionTitles(j.options); } catch { /* keys stay */ }
}

/**
 * What the sysop should check for an error text another service sent (HTTP 404, "connection timed out", GitHub's
 * "Bad credentials"). `kind` is "webhook", "github" or "mail". Returns null when the text says nothing we can read.
 * The raw text always stays visible next to it (see `hinted`).
 */
export type ProviderKind = "webhook" | "github" | "mail";
export function providerHint(raw: unknown, kind: ProviderKind): string | null {
  const t = String(raw ?? "");
  const code = /\bHTTP (\d{3})\b/.exec(t);
  const status = code ? Number(code[1]) : 0;
  if (/bad credentials/i.test(t) || status === 401 || (status === 403 && kind !== "webhook")
    || (kind === "mail" && /\b535\b|authentication failed|invalid login/i.test(t))) {
    return kind === "github" ? "The GitHub token is wrong or has run out. Make a new token, replace it on the GitHub card under Server › Settings › Integrations, then save and restart."
      : kind === "mail" ? "The mail service did not accept the sign-in. Check SMTP Username and SMTP Password on the Mail Server card under Server › Settings › Mail Server, then save and restart."
      : "The webhook did not accept the post. Check the URL.";
  }
  if (status === 404) {
    return kind === "webhook" ? "The webhook URL is wrong, or the webhook was deleted. Create a new one and save its URL here."
      : kind === "github" ? "GitHub cannot find the repository or the issue. Check the repository on the GitHub card under Server › Settings › Integrations, and check that the token can see that repository. Then save and restart."
      : "The SMTP host is wrong. Check it on the Mail Server card under Server › Settings › Mail Server, then save and restart.";
  }
  if (status === 403) return "The webhook refused the post. Check the URL, and that the webhook is still allowed to post.";
  if (status === 429) return "The service says there were too many requests. Wait an hour, then try again.";
  if (status >= 500) return "The service had a problem on its own side. Try again later.";
  if (/timed out|timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|network/i.test(t)) {
    return "The game server could not reach the service. Check that this computer has internet, and that the service is not down.";
  }
  return null;
}
/** The hint, then the service's own words: "<hint> <lead> <raw>." Without a hint it is just "<lead> <raw>.". */
export function hinted(raw: unknown, kind: ProviderKind, lead: string): string {
  const h = providerHint(raw, kind);
  return `${h ? `${h} ` : ""}${lead} ${raw}${/[.!?]$/.test(String(raw)) ? "" : "."}`;
}
/** Where the nightly cleanup runs, in words. The console learns the real time from the Overview's host facts. */
let cleanupAtShown: string | null = null;
/** The Overview learns the real cleanup time from the host facts. */
export const setCleanupAt = (t: string | null) => { cleanupAtShown = t; };
export const nightlyCleanupWords = (): string => cleanupAtShown
  ? `the nightly cleanup, which runs at ${cleanupAtShown} server time`
  : "the nightly cleanup, which runs at 03:10 server time unless you changed the Nightly Cleanup Time option";
/** A choice option's token ("USER_DEFINED") as the console shows it ("user defined"). */
export const choiceWords = (c: unknown): string => String(c).toLowerCase().replaceAll("_", " ");
/**
 * Split a close or reopen result into its parts. Only "; " before a part we know starts a new one, so a service's error
 * text with "; " in it ("mail failed (relay said: busy; try later)") stays whole.
 */
export function splitCloseParts(result: string): string[] {
  const known = "(?:told \\d+ sessions?|mailed|not mailed \\([^)]*\\)|no reporter account|github: not forwarded|github closed|github open|github: failed[^;]*)(?:; |$)";
  return result.split(new RegExp(`; (?=${known}|mail failed \\()`));
}

/** One part of a close or reopen result ("closed; told 1 session; mailed; github closed"). */
export function closePart(p: string, noun: string): string {
  let m: RegExpExecArray | null;
  if (p === "closed") return `${noun} closed.`;
  if (p === "reopened") return `${noun} reopened.`;
  if ((m = /^told (\d+) sessions?$/.exec(p))) return Number(m[1]) ? "The player saw it in the game." : "The player was not in the game.";
  if (p === "mailed") return "A mail went to the player.";
  if (p === "not mailed (email is off)") return "No mail went out: Email is off.";
  if (p === "not mailed (no confirmed address)") return "No mail went out: the player has not confirmed an email address. While Email is Required, they confirm it with a code mailed at their next sign-in.";
  const retry = p.endsWith(", will try again (see Mail Problems)");
  if ((m = /^mail failed \((.*)\)$/.exec(retry ? p.slice(0, p.lastIndexOf(", will try again")) : p))) return `${hinted(m[1], "mail", "The mail failed:")}${retry ? " It will be tried again. See Mail Problems." : ""}`;
  if (p === "no reporter account") return "No account is linked to it, so nobody was told.";
  if (p === "github: not forwarded") return "It has no GitHub issue.";
  if (p === "github closed") return "Its GitHub issue is closed too.";
  if (p === "github open") return "Its GitHub issue is open again.";
  if (/^github: failed/.test(p)) return `Its GitHub issue could not be ${noun.endsWith("reopened") ? "reopened" : "closed"} yet, and the game server tries again within the hour. To try now, press Send Waiting Reports to GitHub on the Bug Reports card.`;
  return `${cap1(p)}.`;
}
const CLOSE_VERBS: Record<string, string> = { "bug-close": "Bug report", "request-close": "Player request", "request-reopen": "Player request" };

/** A gang reply from the game server's sysop gang verbs (engine admin/gangVerbs.ts), in the console's words. */
export function gangText(result: string): string | null {
  let m;
  if ((m = /^no gang named (.+)$/.exec(result))) return `No gang is named ${m[1]}.`;
  if ((m = /^gang (.+) disbanded$/.exec(result))) return `Gang ${m[1]} disbanded. Each member leaves it at their next sign-in, and the record is deleted at ${nightlyCleanupWords()}.`;
  if ((m = /^gang (.+) hidden$/.exec(result))) return `Gang ${m[1]} is hidden from the gang top ten.`;
  if ((m = /^gang (.+) shown$/.exec(result))) return `Gang ${m[1]} shows on the gang top ten again.`;
  if ((m = /^gang (.+) member count (-?\d+)$/.exec(result))) return `Gang ${m[1]} now has a member count of ${m[2]}.`;
  if (result === "member count cannot be 0") return "The member count cannot be 0: to remove a gang, disband it.";
  if ((m = /^(.+): gang changed from "(.*)" to "(.*)"$/.exec(result))) {
    const moved = !m[3] ? `Took ${m[1]} out of gang ${m[2]}.` : !m[2] ? `Put ${m[1]} in gang ${m[3]}.` : `Moved ${m[1]} from gang ${m[2]} to gang ${m[3]}.`;
    return `${moved} Moving a player does not change the member count the game keeps for each gang. To correct it, use Set Member Count.`;
  }
  return null;
}

const RESULT_WORDS: Record<string, string> = {
  "cancelled by the sysop": "Cancelled before it ran",
  failed: "Failed. The game server hit an error. Check Logs.",
  "bad arg": "The game server could not read this request. Update it on Server › Updates so it matches the console.",
  "unknown verb": "The game server is older than this console and cannot do this. Update it on Server › Updates so they match.",
  "no such account": "No account by that name",
  "no such character": "No character by that name",
  "no character": "That account has no character",
  kicked: "Signed out",
  stopping: "Stopping. The character walks out of danger, then quits.",
  "already stopping": "Already stopping",
  "not playing offline": "They were not on autopilot",
  "signed out": "Signed out",
  banned: "Banned. They were offline.",
  "banned+kicked": "Banned and signed out",
  unbanned: "Ban lifted",
  muted: "Muted",
  unmuted: "Mute lifted",
  wiped: "Character wiped",
  "account deleted": "Account deleted",
  "account erased": "Account erased",
  "deletion cancelled": "Deletion cancelled",
  "no deletion pending": "No deletion was pending",
  "lockout cleared": "Lockout cleared",
  "no such lockout": "No such lockout. It may have run out.",
  "ambiguous name: use the character's full name": "Two characters share that name: use the full name",
  "kick the character first": "They are online. Disconnect them first.", // copy-ok: the server's reply
  "name taken": "That name is taken",
  "no address": "Their address is not known",
  "no such ban": "No such IP address ban",
  "no such sign-in": "That sign-in is no longer in the 7-day history",
  "not an address": "That is not an IP address",
  "mail off": "Email is off, so no mail goes out.",
  "too many mails": "Too many mails went to that account or address lately. Try again later.",
  "no restart pending": "No restart was scheduled",
  "no world reset pending": "No world reset was scheduled",
  expired: "Not run. A restart that waits over 3 minutes for the game server is dropped.",
  "no open bug report with that number": "That bug report is not open. It may be closed already.",
  "no open request with that number": "That player request is not open. It may be closed already.",
  "no closed request with that number": "That player request is not closed.",
  "GitHub is not set up; reports are kept here": "GitHub is not set up, so reports stay here in the console. To send them to GitHub, fill in the GitHub card under Server › Settings › Integrations.",
  "no player database": "The game server has no player database. Check Logs.",
  "bad rate: above 0 and at most 1000": "A rate must be above 0 and at most 1000.",
  "bad rate: above 0 and at most 10": "Item Drops, Monster Spawns and Regeneration must be above 0 and at most 10.",
  "players in arena rooms": "Arena mode cannot change while players are in arena rooms, so try again when they have left.",
  "missing race or class data": "This character's race or class is missing from the game data files, so it cannot be changed. Check that the game data is complete.",
  revoked: "Invite revoked.",
  "no unused invite with that code": "No unused invite has that code. It may be used already.",
};

/** Why a world reset failed (admin/resetWorld.ts), with what the sysop can do. */
export function resetFailureText(error: string): string {
  if (/^The world editor's file/.test(error)) return "The reset makes a backup first, and the backup failed because the world editor's file is damaged. The help button (?) on this card says how to fix it.";
  if (/still using players\.db/.test(error)) return "Another program was using the players' file. Close it, then try again.";
  if (/^the request was too old/.test(error)) return "The game server did not start again within an hour after the countdown ended, or it could not read the reset request. Press Reset World to try again.";
  if (/^(No backup folder is set|The server stopped during)/.test(error)) return error;
  return `The game server said: ${error.replace(/\.?$/, ".")}`;
}

/** A verb's `{ok, text}` answer (test-tools and spawn: engine admin/testTools.ts `TestToolAnswer`): whether it was refused is a field, not a
 *  guess from the words. Null for every other verb, and for a row that never ran. */
export function sentenceAnswer(verb: string, result: string | null | undefined): { ok: boolean; text: string } | null {
  const j = verb === "test-tools" || verb === "spawn" ? pj(result) : null;
  return isSentenceAnswer(j) ? j : null;
}
const isSentenceAnswer = shape({ ok: isBool, text: isStr });

/** The server's result for one action, as plain words (never raw JSON). */
export function resultText(verb: string, result: string | null | undefined): string {
  if (result === null || result === undefined) return "";
  const answer = sentenceAnswer(verb, result);
  if (answer) return answer.text;
  if (verb === "restart-cancel" && result === "cancelled") return "Restart cancelled";
  const calledOff = /^(.+); world reset called off$/.exec(result); // another countdown took the reset's place
  if (calledOff) return `${resultText(verb, calledOff[1])}. The world reset is cancelled`;
  if (verb === "reset-world") {
    const was = /^backed up (\d+) account\(s\), (\d+) character\(s\)/.exec(result);
    if (was) return `Backed up ${plural(Number(was[1]), "account")} and ${plural(Number(was[2]), "character")} first`;
    return result.startsWith("failed, nothing was reset: ") ? `Nothing was reset. ${resetFailureText(result.slice("failed, nothing was reset: ".length)).replace("on this card", "on the World Reset card")}` : cap1(result);
  }
  if (result === "not online") return "They were already offline";
  // s339 console-strings-live-check: a failed test post is the service's answer, not a game server error.
  if (verb === "webhook-test") return result === "worked" ? "Test post worked" : "Test post failed. The Request Webhook card says why.";
  if (RESULT_WORDS[result]) return RESULT_WORDS[result];
  if (result === "started") return "Going out in batches";
  let m;
  if (CLOSE_VERBS[verb] && /^(closed|reopened)(;|$)/.test(result)) return splitCloseParts(result).map((p) => closePart(p, verb === "request-reopen" && p.startsWith("github") ? "reopened" : CLOSE_VERBS[verb])).join(" ");
  if ((m = /^forwarded (\d+)(?:; (\d+) closed on GitHub)?(?:; (\d+) failed: (.*))?$/.exec(result))) {
    return [Number(m[1]) ? `Sent ${plural(Number(m[1]), "item")} to GitHub.` : m[3] ? "" : "Nothing new to send to GitHub.", // s342: not when sends failed
      m[2] ? `${plural(Number(m[2]), "report")} ${Number(m[2]) === 1 ? "was" : "were"} closed on GitHub, so ${Number(m[2]) === 1 ? "it is" : "they are"} now closed here too.` : "",
      m[3] ? `${plural(Number(m[3]), "item")} did not get through. ${hinted(m[4], "github", "GitHub said:")} The game server tries again within the hour, and if it keeps failing, check the GitHub token: the help button (?) on the Tester Issues card says how.` : ""].filter(Boolean).join(" ");
  }
  const gang = verb === "gang" || verb === "set" ? gangText(result) : null;
  if (gang) return gang;
  if ((m = /^bad banner label: at most (\d+) characters$/.exec(result))) return `The banner text can be at most ${m[1]} characters.`;
  if ((m = /^unknown option (\S+)$/.exec(result))) return `The game server is older than this console and does not know the option ${m[1]}. Update it on Server › Updates so they match.`;
  if ((m = /^([A-Z][A-Z0-9_]+) must be one of (.+)$/.exec(result))) return `${optTitle(m[1])} must be one of: ${m[2].split(", ").map(choiceWords).join(", ")}.`;
  if ((m = /^([A-Z][A-Z0-9_]+) must be (.+)$/.exec(result))) return `${optTitle(m[1])} must be ${m[2]}.`;
  if ((m = /^renamed to (.+)$/.exec(result))) return `Renamed to ${m[1]}.`;
  if ((m = /^broadcast to (\d+)$/.exec(result))) return Number(m[1]) ? `Sent to ${plural(Number(m[1]), "player")}` : "Nobody was in the game to see it";
  if ((m = /^(scheduled|rescheduled) in (\d+) s$/.exec(result))) return `${cap1(m[1])}. The game server restarts in ${fmtSecsLater(Number(m[2]))}`;
  if ((m = /^(scheduled|rescheduled) world reset in (\d+) s$/.exec(result))) return `${cap1(m[1])}. The game server restarts and resets the world ${Number(m[2]) ? `in ${fmtSecsLater(Number(m[2]))}` : "now"}`;
  if ((m = /^(scheduled|rescheduled) stop in (\d+) s$/.exec(result))) return `${cap1(m[1])}. The game server stops in ${fmtSecsLater(Number(m[2]))}`;
  if ((m = /^wiped (\d+) character\(s\)$/.exec(result))) return `Wiped ${plural(Number(m[1]), "character")}`;
  if ((m = /^banned (.+) \((\d+) session\(s\) closed(?:; seen on it: (.+))?\)$/.exec(result))) {
    return `Banned the IP address ${m[1]}. ${plural(Number(m[2]), "session")} closed.${m[3] ? ` Accounts seen on it: ${m[3]}.` : ""}`;
  }
  if ((m = /^(.+?) = (.+?)( \(online\))?$/.exec(result)) && verb === "set") {
    const field = ({ exp: "experience", hp: "hit points" } as Record<string, string>)[m[1]!] ?? m[1];
    return `Now ${field} ${m[2]}. ${m[3] ? "Changed live." : "Saved. They were offline."}`;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = (result.startsWith("{") ? pj(result) : null) as Record<string, any> | null;
  if (j && verb === "rates") {
    const boosts = BOOSTS.filter((b) => typeof j[b.key] === "number" && j[b.key] !== 1).map((b) => `, ${b.words} ${fmtMult(j[b.key])}`).join("");
    return `Now experience ×${j.expMultiplier}, coins ×${j.cashMultiplier}${boosts}${j.bannerLabel ? `, banner text "${j.bannerLabel}"` : ""}${j.notice ? `, server notice "${j.notice}"` : ""}`;
  }
  if (j && verb === "events") return "Done";
  if (j && verb === "coin-sweep") {
    const coins = Object.entries((j.coins ?? {}) as Record<string, number>).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
    return coins.length ? `Swept ${coins.join(", ")} from ${plural(j.rooms, "room")}` : "There were no coins on the floors";
  }
  if (j) return "Done";
  return cap1(result);
}

// The result shows where the button was clicked: a small bubble anchored at that button's spot (it survives the panel
// re-rendering underneath). Without a recent click it falls back to a toast.
// Positions are page coordinates, so a bubble scrolls with its button; clicks on one spot share one bubble.
// In the installed app the page itself never scrolls (no iOS edge blur over moving content): `.shell` does, so bubbles
// live in it and take its coordinates.

const fmtMult = (n: number) => `×${Number(n)}`;
/** The drop, spawn and regen rates (an event's boosts, and the everyday rates on the Rates tab), as the cards name them. */
export const BOOSTS = [
  { key: "dropMultiplier", words: "item drops" },
  { key: "spawnMultiplier", words: "monster spawns" },
  { key: "regenMultiplier", words: "health and mana regeneration" },
] as const;
export interface EventEffects {
  expMultiplier?: number; cashMultiplier?: number; dropMultiplier?: number; spawnMultiplier?: number; regenMultiplier?: number;
}
/** An event's effects as words ("experience ×2, coins ×1.5, item drops ×2"). A missing boost counts as 1. */
export function evWhat(e: EventEffects): string {
  const parts: string[] = [];
  if (e.expMultiplier !== undefined && e.expMultiplier !== 1) parts.push(`experience ${fmtMult(e.expMultiplier)}`);
  if (e.cashMultiplier !== undefined && e.cashMultiplier !== 1) parts.push(`coins ${fmtMult(e.cashMultiplier)}`);
  for (const b of BOOSTS) { const v = e[b.key]; if (v !== undefined && v !== 1) parts.push(`${b.words} ${fmtMult(v)}`); }
  return parts.join(", ");
}
/** A length of time in ms as "2 hours 30 minutes". */
export function evLen(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60;
  const parts: string[] = [];
  if (d) parts.push(plural(d, "day"));
  if (h) parts.push(plural(h, "hour"));
  if (mi && d === 0) parts.push(plural(mi, "minute"));
  return parts.join(" ") || plural(m, "minute");
}
export { fmtMult };
