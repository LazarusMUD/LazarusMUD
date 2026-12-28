// runAdmin's accounts verbs (adminCommands.ts split by area, SYS-platform-beta/file-splits).
import { canonicalIp, maskIp } from "@lazarus/protocol/ipMask";
import type { BanFacts } from "../data/db/rows.js";
import { takeDaysFlag } from "../platform/bans.js";
import { isoUtc } from "../net/accountSettings.js";
import { CONSOLE_LOGIN_ROWS, ERASE_MAX_TRIES, type PlayerRequestRow, type PlayerRow } from "../data/database.js";
import { DEFAULT_TURNSTILE_WHEN, TURNSTILE_KEYS_MISSING_TEXT, TURNSTILE_ON_KEY, TURNSTILE_WHENS, TURNSTILE_WHEN_KEY, parseTurnstileWhen, turnstileFromEnv, turnstileStatus } from "../platform/turnstile.js";
import { maskEmail } from "../platform/emailPack.js";
import { parseCloseArgs, takeShowReason } from "./adminArgs.js";
import { ENGINE_ACTIONS, SETTINGS_LOG_MAX, kindLabel, requireAccount, characterNamed, templateNames, type AdminCtx } from "./adminShared.js";

/** A mute as the CLI and the console see it, or null. */
const muteFacts = (m: (BanFacts & { at: string }) | undefined): { at: string; until: string | null; reason: string; reasonShown: boolean } | null =>
  m ? { at: m.at, until: m.until, reason: m.reason, reasonShown: m.showReason } : null;

/** Accounts and their queues: renames, IP bans, account lists, the command queue, requests, deletions, lockouts, bots, Turnstile. False when the line is not one of this area's (runAdmin tries the next area). */
export async function accountsArea(c: AdminCtx): Promise<boolean> {
  const { db, io, json, area, verb, rest, queued, ask } = c;
  if (area === "rename" && verb && rest[0]) {
    // rename <character> <new given> [new family]
    await queued(db.adminCommands.enqueueAdminCommand("rename", JSON.stringify({ name: verb, given: rest[0], family: rest.slice(1).join(" ") })));
  } else if (area === "ban-ip" && verb) {
    // s306 (audit gap 16): `ban-ip <character>` (their live session), `ban-ip --login <id>` (a Recent-logins row) or
    // `ban-ip --ip <address>` (by hand); `--days N` anywhere makes it timed. The rest is the reason.
    const { days, rest: afterDays } = takeDaysFlag([verb, ...rest]);
    const { showReason, rest: words } = takeShowReason(afterDays);
    const target: Record<string, unknown> = {};
    if (words[0] === "--login" && /^\d+$/.test(words[1] ?? "")) target.login = Number(words.splice(0, 2)[1]);
    else if (words[0] === "--ip" && words[1]) {
      if (!canonicalIp(words[1])) throw new Error(`${words[1]} is not an IP address.`);
      target.ip = words.splice(0, 2)[1];
    } else if (words[0] && !words[0].startsWith("--")) target.name = words.shift();
    else throw new Error("ban-ip <character> | --login <id> | --ip <address>  [--days N] [reason]");
    await queued(db.adminCommands.enqueueAdminCommand("ban-ip", JSON.stringify({ ...target, reason: words.join(" "), ...(days ? { days } : {}), ...(showReason ? { showReason } : {}) })));
  } else if (area === "unban-ip" && verb && /^\d+$/.test(verb)) {
    await queued(db.adminCommands.enqueueAdminCommand("unban-ip", verb));
  } else if (area === "ipbans" && verb === "list") {
    // masked only: the full address stays in the DB (owner-questions-2026-11-05 §14)
    const rows = db.bans.listIpBans().map((b) => ({
      id: b.id, ip: maskIp(b.ip), reason: b.reason, reasonShown: b.show_reason === 1, created_at: b.created_at, expires_at: b.expires_at, seenBy: db.bans.accountsSeenOnIp(b.ip),
    }));
    if (json) io.log(JSON.stringify(rows));
    else for (const b of rows) io.log(`#${b.id}  ${b.ip}  ${b.created_at}  ${b.expires_at ? `until ${b.expires_at}` : "until lifted"}  ${b.reason}`);
  } else if (area === "mutes" && verb === "list") {
    // SYS-platform-beta/chat-mute-account: every mute that holds now
    const rows = db.chatRules.mutes().map((m) => ({ account: m.account, ...muteFacts(m)! }));
    if (json) io.log(JSON.stringify(rows));
    else for (const m of rows) io.log(`${m.account}  ${m.at}  ${m.until ? `until ${m.until}` : "until lifted"}  ${m.reason}`);
  } else if (area === "accounts" && verb === "show" && rest[0]) {
    db.bans.liftExpiredBans();
    // SYS-platform-beta/console-bot-character-search: Accounts searches by character name too, and a bot's character is
    // not on that list; a name that is no account but is a bot's character answers as that bot (people's stay an error).
    let botChar: PlayerRow | undefined;
    try { botChar = db.findAccount(rest[0]) ? undefined : characterNamed(db, rest.join(" ")); } catch { /* two people share the given name: not a bot hit */ }
    const botAccount = botChar?.account_id != null ? db.findAccountById(botChar.account_id) : undefined;
    if (botChar && botAccount?.is_bot === 1) {
      io.log(JSON.stringify({ account: botAccount.account_name, is_bot: true, character: botChar.name }, null, json ? undefined : 2));
      return true;
    }
    const account = requireAccount(db, rest[0]);
    // A bot has its own page; the console says so rather than showing a player's tools for it.
    const { classes, races } = templateNames();
    const devices = db.sessions.listDevices(account.id, Date.now());
    const detail = account.is_bot === 1 ? { account: account.account_name, is_bot: true } : {
      account: account.account_name,
      created_at: account.created_at,
      last_sign_in_at: account.last_sign_in_at ?? null,
      offline_bank_sec: db.offlineBank(account.id), // SYS-platform-beta/offline-console (ADR-0027)
      banned_at: account.banned_at ?? null,
      ban_reason: account.ban_reason ?? "",
      ban_until: account.ban_until ?? null,
      ban_reason_shown: account.ban_show_reason === 1,
      mute: muteFacts(db.chatRules.mute(account.id)),
      // s306 (audit gap 2): one device per remembered sign-in device (as the player's Account panel counts them)
      devices: devices.length,
      // audit gap 7: the devices themselves, as the player's Account panel lists them
      device_list: devices.map((t) => ({
        label: t.device_label || "Unknown device",
        created_at: isoUtc(t.device_created_at ?? t.created_at),
        last_used_at: isoUtc(t.last_used_at ?? t.created_at),
      })),
      open_requests: db.requests.listPlayerRequests({ accountId: account.id, openOnly: true }).length,
      deleting_at: account.deleting_at ?? null,
      has_recovery_code: !!account.recovery_hash,
      temp_password_until: account.temp_password_until ?? null,
      email: account.email ? maskEmail(account.email) : null,
      email_verified: !!account.email_verified_at,
      characters: db.listSlots(account.id).filter((c) => c.player_id !== null).map((c) => ({
        slot: c.slot, name: c.name, level: c.level, lives: c.lives,
        race: c.race_id === null ? null : races.get(c.race_id) ?? null, class: c.class_id === null ? null : classes.get(c.class_id) ?? null,
      })),
      logins: db.bans.loginHistory(account.id, CONSOLE_LOGIN_ROWS).map((l) => ({ id: l.id, at: l.at, ip: maskIp(l.ip), device: l.device, sharedWith: l.sharedWith })),
    };
    if (json) io.log(JSON.stringify(detail));
    else io.log(JSON.stringify(detail, null, 2));
  } else if (area === "accounts" && verb === "list") {
    const { classes, races } = templateNames();
    // The address is masked here: the full one never reaches the console (email-pack.md §3).
    const mutes = new Map(db.chatRules.mutes().map((m) => [m.accountId, m]));
    const rows = db.listAccounts(rest.join(" ")).map(({ email, email_verified_at, ...r }) => ({
      ...r,
      mute: muteFacts(mutes.get(r.id)),
      email_masked: email ? maskEmail(email) : null,
      email_verified: !!email_verified_at,
      class_name: r.class_id === null ? null : classes.get(r.class_id) ?? null,
      race_name: r.race_id === null ? null : races.get(r.race_id) ?? null,
    }));
    if (json) io.log(JSON.stringify(rows));
    else for (const r of rows) {
      const who = r.player_name ? `${r.player_name} L${r.level} ${r.race_name ?? r.race_id} ${r.class_name ?? r.class_id}` : "(no character)";
      io.log(`${r.account_name}  ${who}  created ${r.created_at}${r.banned_at ? `  BANNED ${r.banned_at} ${r.ban_reason ?? ""}` : ""}${r.mute ? `  MUTED ${r.mute.until ? `until ${r.mute.until}` : "until lifted"} ${r.mute.reason}` : ""}`);
    }
  } else if (area === "queue" && verb === "show" && rest[0]) {
    const c = db.adminCommands.getAdminCommand(Number(rest[0]));
    if (!c) throw new Error(`There is no queued action #${rest[0]}.`);
    io.log(json ? JSON.stringify(c) : `#${c.id}  ${c.created_at}  ${c.verb} ${c.arg}  ->  ${c.done_at ? c.result : "pending"}`);
  } else if (area === "queue" && verb === "cancel" && rest[0] && /^\d+$/.test(rest[0])) {
    const ok = db.adminCommands.cancelAdminCommand(Number(rest[0]));
    const row = db.adminCommands.getAdminCommand(Number(rest[0]));
    io.log(json ? JSON.stringify({ cancelled: ok, result: row?.result ?? null })
      : ok ? `#${rest[0]} cancelled` : row ? `#${rest[0]} already ran: ${row.result}` : `no queued command ${rest[0]}`);
  } else if (area === "queue" && verb === "log" && rest.length === 1 && ENGINE_ACTIONS.has(rest[0])) {
    // audit gap 43: the console's Stop engine now / Start engine act on the container, not the DB; it logs them here.
    const id = db.adminCommands.recordAdminAction(rest[0], "", "done");
    io.log(json ? JSON.stringify({ id }) : `logged #${id}`);
  } else if (area === "queue" && verb === "log" && rest.length === 2 && rest[0] === "settings-saved") {
    // SYS-platform-beta/console-fact-activity-every-change (owner s857): a Settings save on the console (consoleSettings.ts
    // saveSettings) is logged here by the console host, which reaches this DB only through the CLI. The arg is the saved
    // settings' names, never their values (a secret never enters the log).
    const id = db.adminCommands.recordAdminAction("settings", rest[1]!.slice(0, SETTINGS_LOG_MAX), "done");
    io.log(json ? JSON.stringify({ id }) : `logged #${id}`);
  } else if (area === "queue" && verb === "list") {
    const b = rest.indexOf("--before");
    const before = b >= 0 && /^\d+$/.test(rest[b + 1] ?? "") ? Number(rest[b + 1]) : undefined;
    if (b >= 0 && before === undefined) throw new Error("--before needs an action number.");
    const list = db.adminCommands.listAdminCommands(rest[0] && /^\d+$/.test(rest[0]) ? Number(rest[0]) : 20, false, before);
    if (json) io.log(JSON.stringify(list));
    else for (const c of list) {
      io.log(`#${c.id}  ${c.created_at}  ${c.verb} ${c.arg}  ->  ${c.done_at ? c.result : "pending"}`);
    }
  } else if (area === "requests" && verb === "list") {
    // SYS-platform-beta/player-requests: the sysop's queue; the contact handle shows here and nowhere else.
    const rows = db.requests.listPlayerRequests({ openOnly: rest.includes("--open") });
    if (json) io.log(JSON.stringify(rows.map((r) => ({
      id: r.id, createdAt: r.created_at, account: r.account_name, kind: r.kind, kindLabel: kindLabel(r.kind), text: r.text, contact: r.contact,
      status: r.status, note: r.note, reply: r.reply, closedAt: r.closed_at, forwardedUrl: r.forwarded_url, issueSync: r.issue_sync,
    }))));
    else for (const r of rows) io.log(`#${r.id}  ${r.created_at}  ${r.account_name}  ${kindLabel(r.kind)}  ${r.status}  ${r.text.split("\n")[0].slice(0, 60)}`);
  } else if (area === "requests" && verb === "show" && rest[0]) {
    const r = db.requests.getPlayerRequest(Number(rest[0]));
    if (!r) throw new Error(`There is no player request #${rest[0]}.`);
    io.log(JSON.stringify({
      id: r.id, createdAt: r.created_at, account: r.account_name, kind: r.kind, kindLabel: kindLabel(r.kind), text: r.text, contact: r.contact,
      status: r.status, note: r.note, reply: r.reply, closedAt: r.closed_at, forwardedUrl: r.forwarded_url, issueSync: r.issue_sync,
    }, null, json ? 0 : 2));
  } else if (area === "requests" && verb === "close" && rest[0]) {
    // s298: runs in the engine (live sessions, mail, GitHub). `--reply` goes to the player, `--note` stays private; bare words = note.
    const { reply, note } = parseCloseArgs(rest.slice(1));
    await queued(db.adminCommands.enqueueAdminCommand("request-close", JSON.stringify({ id: Number(rest[0]), reply, note })), true);
  } else if (area === "requests" && verb === "reopen" && rest[0]) {
    await queued(db.adminCommands.enqueueAdminCommand("request-reopen", String(Number(rest[0]))), true);
  } else if (area === "requests" && verb === "unsent") {
    // The console's "Not forwarded" card: open requests with no issue, and issues still owed a close/reopen.
    const pick = (r: PlayerRequestRow) => ({ id: r.id, createdAt: r.created_at, account: r.account_name, kind: r.kind, kindLabel: kindLabel(r.kind), text: r.text, status: r.status, issueSync: r.issue_sync });
    const out = { unforwarded: db.requests.listUnforwardedOpenRequests().map(pick), owed: db.requests.listRequestsNeedingSync().map(pick) };
    if (json) io.log(JSON.stringify(out));
    else for (const r of [...out.unforwarded, ...out.owed]) io.log(`#${r.id}  ${r.account}  ${r.status}  ${r.issueSync || "not forwarded"}`);
  } else if (area === "deletions" && verb === "list") {
    // deletion-cleanup (audit gap 18): a failing erase shows its tries and last error
    const rows = db.pendingDeletions().map((d) => ({
      account: d.account_name, deletingAt: d.deleting_at, eraseFailures: d.erase_failures, eraseError: d.erase_error, gaveUp: d.erase_failures >= ERASE_MAX_TRIES,
    }));
    if (json) io.log(JSON.stringify(rows));
    else for (const d of rows) io.log(`${d.account}  ${d.deletingAt}${d.eraseFailures ? `  erase failed ${d.eraseFailures}x${d.gaveUp ? " (stopped; Erase now retries)" : ""}: ${d.eraseError}` : ""}`);
  } else if (area === "deletions" && verb === "cancel" && rest[0]) {
    await queued(db.adminCommands.enqueueAdminCommand("cancel-deletion", requireAccount(db, rest[0]).account_name), true);
  } else if (area === "lockouts" && (verb === "list" || verb === undefined)) {
    // s302 (audit gap 5): the running server holds the counters, so this asks it (addresses come back masked).
    await ask("lockouts", "");
  } else if (area === "bots" && (verb === "list" || verb === undefined)) {
    // SYS-platform-beta/bots-console-page: the running server knows who is playing or resting, so this asks it.
    await ask("bots", "");
  } else if (area === "lockouts" && verb === "clear" && rest[0]) {
    await queued(db.adminCommands.enqueueAdminCommand("clear-lockout", rest[0]), true);
  } else if (area === "deletions" && verb === "erase" && rest[0]) {
    if (!rest.includes("--yes")) throw new Error("deletions erase removes the account and its characters for good; add --yes to confirm");
    await queued(db.adminCommands.enqueueAdminCommand("erase-account", requireAccount(db, rest[0]).account_name), true);
  } else if (area === "turnstile") {
    // SYS-platform-beta/turnstile-option: runs inside the container, so it sees the TURNSTILE_* env (never printed).
    const cfg = turnstileFromEnv(process.env);
    const show = (): void => io.log(json ? JSON.stringify(turnstileStatus(db.settings.serverSettings(), cfg)) : JSON.stringify(turnstileStatus(db.settings.serverSettings(), cfg), null, 2));
    if (!verb) {
      show();
    } else if (verb === "on" || verb === "off") {
      if (verb === "on" && !cfg) throw new Error(TURNSTILE_KEYS_MISSING_TEXT);
      db.settings.setServerSetting(TURNSTILE_ON_KEY, verb === "on" ? "on" : null);
      db.adminCommands.recordAdminAction("turnstile", verb, "done");
      show();
    } else if (verb === "when") {
      const when = parseTurnstileWhen(rest[0]);
      if (!when) throw new Error(`turnstile when ${TURNSTILE_WHENS.join("|")}`);
      db.settings.setServerSetting(TURNSTILE_WHEN_KEY, when === DEFAULT_TURNSTILE_WHEN ? null : when);
      db.adminCommands.recordAdminAction("turnstile-when", when, "done");
      show();
    } else {
      throw new Error("turnstile [on|off | when signups|signin|every-visit]");
    }
  } else return false;
  return true;
}
