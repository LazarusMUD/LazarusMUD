// runAdmin's access verbs (adminCommands.ts split by area, SYS-platform-beta/file-splits).
import { BAN_APPEAL_KEY, MAX_BAN_APPEAL, banUntil, cleanAppeal, takeDaysFlag } from "../platform/bans.js";
import { TEMP_PASSWORD_TTL_MS } from "../net/accountSettings.js";
import { firstBootOptions, optionKey, parseSysopOption } from "../data/sysopOptions.js";
import { hashPasswordSync } from "../platform/passwords.js";
import { takeShowReason } from "./adminArgs.js";
import { newInviteCode, tempPassword, requireAccount, type AdminCtx } from "./adminShared.js";

/** Invites, passwords, sign-ins, kicks, bans and appeals. False when the line is not one of this area's (runAdmin tries the next area). */
export async function accessArea(c: AdminCtx): Promise<boolean> {
  const { db, io, json, area, verb, rest, queued } = c;
  if (area === "invite" && verb === "create") {
    const count = rest[0] && /^\d+$/.test(rest[0]) ? Number(rest.shift()) : 1;
    const note = rest.join(" ");
    const codes = Array.from({ length: count }, () => newInviteCode());
    for (const code of codes) db.bans.addInvite(code, note);
    db.adminCommands.recordAdminAction("invite-create", JSON.stringify({ count, note }), "done"); // audit gap 43 (not the codes)
    io.log(json ? JSON.stringify(codes) : codes.join("\n"));
  } else if (area === "invite" && verb === "list") {
    if (json) io.log(JSON.stringify(db.bans.listInvites()));
    else for (const inv of db.bans.listInvites()) {
      const state = inv.used_at ? `used ${inv.used_at} by ${inv.used_by_name ?? "an erased account"}` : "unused";
      io.log(`${inv.code}  ${state}  ${inv.note}`);
    }
  } else if (area === "invite" && verb === "gate" && !rest.length) {
    // s306 (audit gap 13) + SYS-platform-beta/invite-gate-live: the INVITEGATE option the engine saved. Before the engine's
    // first boot nothing is saved, and engine.env's INVITE_GATE is what that boot will take.
    const seed = firstBootOptions(db.settings.serverSettings(), process.env).find(([n]) => n === "INVITEGATE");
    const saved = db.settings.serverSettings()[optionKey("INVITEGATE")];
    const parsed = parseSysopOption("INVITEGATE", saved ?? "yes");
    const required = seed ? seed[1] === true : !("value" in parsed) || parsed.value !== false;
    io.log(json ? JSON.stringify({ required }) : `sign-up needs an invite: ${required ? "yes" : "no"} (Game › Game options: Sign-Up Needs an Invite)`);
  } else if (area === "invite" && verb === "revoke" && rest[0]) {
    const revoked = db.bans.revokeInvite(rest[0]);
    if (revoked) db.adminCommands.recordAdminAction("invite-revoke", rest[0], "done");
    io.log(revoked ? "revoked" : "no unused invite with that code");
  } else if (area === "password" && verb === "reset" && rest[0]) {
    const account = db.findAccount(rest[0]);
    if (!account) throw new Error(`No account is named ${rest[0]}.`);
    // s302 (audit gaps 11, 3): the temporary password expires, the player must choose a new one at sign-in, the old
    // recovery code is void (a reset after a compromise must not leave it working), and anyone online is disconnected.
    const pw = tempPassword();
    const expiresAt = new Date(Date.now() + TEMP_PASSWORD_TTL_MS).toISOString();
    db.setAccountPassword(account.id, hashPasswordSync(pw), expiresAt);
    db.setRecoveryHash(account.id, null);
    const revoked = db.sessions.deleteAccountSessions(account.id, "sysopReset"); // audit gap 8: the device is told why
    // the running server disconnects them with the same reason; "not online" otherwise
    db.adminCommands.enqueueAdminCommand("signout", JSON.stringify({ account: account.account_name, reason: "sysopReset" }));
    io.log(json
      ? JSON.stringify({ account: account.account_name, password: pw, revoked, expiresAt, recoveryCodeVoided: true })
      : `temporary password for ${account.account_name}: ${pw}\n` +
        `It works until ${expiresAt}, only to sign in and choose a new password (Account > Change password).\n` +
        `Their recovery code no longer works; they make a new one under Account. ${revoked} sign-in(s) revoked; anyone online is disconnected.\n` +
        "Tell them the temporary password yourself (it is not mailed).");
  } else if (area === "sessions" && verb === "revoke" && rest[0]) {
    const account = db.findAccount(rest[0]);
    if (!account) throw new Error(`No account is named ${rest[0]}.`);
    const revoked = db.sessions.deleteAccountSessions(account.id, "sysopRevoke"); // audit gap 8: the device is told why
    // audit gap 7: the running server also hangs up live and reconnect-held sockets, with the same reason
    db.adminCommands.enqueueAdminCommand("signout", JSON.stringify({ account: account.account_name, reason: "sysopRevoke" }));
    io.log(json
      ? JSON.stringify({ account: account.account_name, revoked })
      : `${revoked} sign-in(s) revoked; anyone online is disconnected.`);
  } else if (area === "kick" && verb && !rest.length) {
    await queued(db.adminCommands.enqueueAdminCommand("kick", requireAccount(db, verb).account_name));
  } else if (area === "ban" && verb) {
    const account = requireAccount(db, verb);
    const { days, rest: afterDays } = takeDaysFlag(rest); // s306 (audit gap 6): `--days N` makes it a timed ban
    const { showReason, rest: words } = takeShowReason(afterDays); // audit gap 15: the player sees the reason only if asked
    const reason = words.join(" ");
    db.bans.setAccountBan(account.id, reason, banUntil(days, Date.now()), showReason); // takes effect for sign-in at once
    db.sessions.deleteAccountSessions(account.id, "banned");
    await queued(db.adminCommands.enqueueAdminCommand("ban", JSON.stringify({ account: account.account_name, reason, ...(days ? { days } : {}), ...(showReason ? { showReason } : {}) })));
  } else if (area === "appeal") {
    // audit gap 15: the appeal line every ban text ends with (an address, "ask in #help"); read live by the server.
    if (verb === "clear") db.settings.setServerSetting(BAN_APPEAL_KEY, null);
    else if (verb) {
      const line = cleanAppeal([verb, ...rest].join(" "));
      if (line === null) throw new Error(`The appeal line can be at most ${MAX_BAN_APPEAL} characters.`);
      db.settings.setServerSetting(BAN_APPEAL_KEY, line || null);
    }
    if (verb) db.adminCommands.recordAdminAction("appeal", verb === "clear" ? "" : db.settings.serverSettings()[BAN_APPEAL_KEY] ?? "", "done");
    const now = db.settings.serverSettings()[BAN_APPEAL_KEY] ?? "";
    io.log(json ? JSON.stringify({ appeal: now }) : now ? `appeal line: ${now}` : "no appeal line (ban texts say nothing about appeals)");
  } else if (area === "mute" && verb) {
    // SYS-platform-beta/chat-mute-account: the ban's shape, but only their chat stops
    const account = requireAccount(db, verb);
    const { days, rest: afterDays } = takeDaysFlag(rest);
    const { showReason, rest: words } = takeShowReason(afterDays);
    const reason = words.join(" ");
    db.chatRules.setMute(account.id, reason, banUntil(days, Date.now()), showReason); // holds even if the server is down
    await queued(db.adminCommands.enqueueAdminCommand("mute", JSON.stringify({ account: account.account_name, reason, ...(days ? { days } : {}), ...(showReason ? { showReason } : {}) })));
  } else if (area === "unmute" && verb && !rest.length) {
    const account = requireAccount(db, verb);
    db.chatRules.liftMute(account.id);
    await queued(db.adminCommands.enqueueAdminCommand("unmute", account.account_name));
  } else if (area === "unban" && verb && !rest.length) {
    const account = requireAccount(db, verb);
    db.bans.setAccountBan(account.id, null);
    await queued(db.adminCommands.enqueueAdminCommand("unban", account.account_name));
  } else return false;
  return true;
}
