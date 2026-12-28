// runAdmin's messages verbs (adminCommands.ts split by area, SYS-platform-beta/file-splits).
import { REQUEST_WEBHOOK_KEY, REQUEST_WEBHOOK_LAST_KEY, postWebhook, webhookTestNotice, type WebhookPoster } from "../net/accountSettings.js";
import { BACKUP_FAILURE_KEY, backupHealth } from "../platform/backups.js";
import { resolve } from "node:path";
import { mailerFromEnv, notConfiguredText } from "../platform/mailer.js";
import { mailProblems } from "../platform/outbox.js";
import type { PushPoll } from "../platform/pushStore.js";
import { NOTICES_MORE, noticeFailureList, noticeHistory, noticePreview } from "../platform/noticeJob.js";
import { EMAIL_CONTACT_KEY, EMAIL_MODES, EMAIL_ONE_PER_KEY, EMAIL_PACK_KEY, EMAIL_SYSOP_KEY, type EmailMode, mailStatus, normalizeEmail, NOTICE_BODY_MAX, packOn } from "../platform/emailPack.js";
import { BUG_FORWARD_STATUS_KEY, type BugForwardStatus } from "../platform/bugReports.js";
import { backupScheduleNow } from "./adminBackupVerbs.js";
import { kindLabel, usage, type AdminCtx } from "./adminShared.js";

/** Messages out: mail, the request webhook, push, bug reports. False when the line is not one of this area's (runAdmin tries the next area). */
export async function messagesArea(c: AdminCtx): Promise<boolean> {
  const { db, io, json, area, verb, rest, queued } = c;
  if (area === "mail") {
    // SYS-platform-beta/email-pack: runs inside the container, so it has the SMTP_* env and sends itself.
    const mailer = mailerFromEnv(process.env);
    const show = (o: unknown): void => io.log(json ? JSON.stringify(o) : JSON.stringify(o, null, 2));
    if (!verb) {
      // s304 (email-outbox): the status carries the Mail problems list, so the console's Email card loads in one call.
      show({ ...mailStatus(db, mailer), problems: mailProblems(db, db.settings.serverSettings()[EMAIL_SYSOP_KEY]), notices: noticeHistory(db), noticeTotal: db.notices.countNoticeJobs() });
    } else if (verb === "problems") {
      show(mailProblems(db, db.settings.serverSettings()[EMAIL_SYSOP_KEY]));
    } else if ((verb === "retry" || verb === "dismiss") && /^\d+$/.test(rest[0] ?? "")) {
      // Retry now: the running server sends it on its next pass (within about 15 s). Dismiss: the row goes.
      const id = Number(rest[0]);
      const ok = verb === "retry" ? db.outbox.retryOutboxMailNow(id, Date.now()) : db.outbox.deleteOutboxMail(id);
      if (!ok) throw new Error(verb === "retry" ? `Mail #${id} is not waiting for a retry. It was sent, removed from the list, or the game server stopped trying.` : `There is no mail #${id} in the list.`);
      db.adminCommands.recordAdminAction(`mail-${verb}`, String(id), "done");
      show({ [verb === "retry" ? "retrying" : "dismissed"]: id });
    } else if (verb === "mode") {
      // SYS-platform-beta/email-mode-choice (owner s326): off, optional, or required.
      const mode = rest[0] as EmailMode;
      if (!EMAIL_MODES.includes(mode)) throw new Error("mail mode off|optional|required");
      if (mode !== "off" && !mailer.configured) throw new Error(notConfiguredText(mailer.missing ?? []));
      db.settings.setServerSetting(EMAIL_PACK_KEY, mode === "off" ? null : mode);
      db.adminCommands.recordAdminAction("mail-mode", mode, "done");
      show(mailStatus(db, mailer));
    } else if (verb === "pack" || verb === "contact") {
      if (rest[0] !== "on" && rest[0] !== "off") throw new Error(`mail ${verb} on|off`);
      if (rest[0] === "on" && !mailer.configured) throw new Error(notConfiguredText(mailer.missing ?? []));
      if (verb === "contact" && rest[0] === "on" && !db.settings.serverSettings()[EMAIL_SYSOP_KEY]) {
        throw new Error("Save an address under Address for Player Requests first (Server › Settings › Email). Request mails go there.");
      }
      // `pack on` (before email-mode-choice) means optional.
      db.settings.setServerSetting(verb === "pack" ? EMAIL_PACK_KEY : EMAIL_CONTACT_KEY, rest[0] === "on" ? (verb === "pack" ? "optional" : "on") : null);
      db.adminCommands.recordAdminAction(`mail-${verb}`, rest[0], "done");
      show(mailStatus(db, mailer));
    } else if (verb === "one-per-address") {
      // SYS-platform-beta/one-account-per-email: needs email on (Optional or Required); off always works.
      if (rest[0] !== "on" && rest[0] !== "off") throw new Error("mail one-per-address on|off");
      if (rest[0] === "on" && !packOn(db, mailer)) throw new Error("Turn email on first: pick Optional or Required on the Email card (Server › Settings › Email).");
      db.settings.setServerSetting(EMAIL_ONE_PER_KEY, rest[0] === "on" ? "on" : null);
      db.adminCommands.recordAdminAction("mail-one-per-address", rest[0], "done");
      show(mailStatus(db, mailer));
    } else if (verb === "sysop") {
      // s299: one control: an address turns request mails on (when mail works), clear turns them off.
      if (rest[0] === "clear") {
        db.settings.setServerSetting(EMAIL_SYSOP_KEY, null);
        db.settings.setServerSetting(EMAIL_CONTACT_KEY, null);
      } else {
        const addr = normalizeEmail(rest[0]);
        if (!addr) throw new Error("mail sysop <address>|clear");
        if (!mailer.configured) throw new Error(notConfiguredText(mailer.missing ?? []));
        db.settings.setServerSetting(EMAIL_SYSOP_KEY, addr);
        db.settings.setServerSetting(EMAIL_CONTACT_KEY, "on");
      }
      db.adminCommands.recordAdminAction("mail-sysop", rest[0] === "clear" ? "clear" : "set", "done"); // never the address
      show(mailStatus(db, mailer));
    } else if (verb === "remove") {
      // s299: the sysop removes a player's address (a typo, a lost mailbox, a complaint). Links and notices go with it.
      const name = rest.join(" ").trim();
      if (!name) throw new Error("mail remove <account name>");
      const account = db.findAccount(name);
      if (!account) throw new Error(`No account is named ${name}.`);
      if (!account.email) throw new Error(`${account.account_name} has no email address.`);
      db.setAccountEmail(account.id, null);
      db.adminCommands.recordAdminAction("mail-remove", account.account_name, "done");
      show({ removed: account.account_name });
    } else if (verb === "test") {
      const addr = normalizeEmail(rest[0]);
      if (!addr) throw new Error("mail test <address>");
      if (!mailer.configured) throw new Error(notConfiguredText(mailer.missing ?? []));
      const game = mailer.name ?? "the game";
      await mailer.send({
        to: addr, subject: `${game}: test mail`,
        text: `This is a test mail from ${game}. If you can read it, the server can send mail.\n\n` +
          "If it landed in spam, ask your mail relay which DNS records (SPF, DKIM) to add for your domain.\n",
      });
      db.adminCommands.recordAdminAction("mail-test", "", "sent"); // never the address
      show({ sent: true });
    } else if (verb === "notice" || verb === "notice-preview" || verb === "notice-copy") {
      // s305 (SYS-platform-beta/email-pack-notice-job): `notice` stores the notice and returns at once; the running server
      // sends it in paced batches. `notice-preview` shows the mail; `notice-copy <address> <subject>` mails it to one address.
      const to = verb === "notice-copy" ? normalizeEmail(rest.shift()) : null;
      const subject = rest.join(" ").replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 200);
      if (!subject || (verb === "notice-copy" && !to)) throw new Error(`mail ${verb}${verb === "notice-copy" ? " <address>" : ""} <subject>   (the body is read from stdin)`);
      const body = io.stdin();
      if (!body.trim()) throw new Error("The notice has no text.");
      if (body.length > NOTICE_BODY_MAX) throw new Error(`The notice is too long. It can be at most ${NOTICE_BODY_MAX} characters.`);
      if (verb === "notice-preview") {
        const m = noticePreview(mailer, "player@example.com", subject, body);
        show({ subject: m.subject, text: m.text, recipients: db.emailCounts().optedIn });
      } else if (verb === "notice-copy") {
        if (!mailer.configured) throw new Error(notConfiguredText(mailer.missing ?? []));
        await mailer.send(noticePreview(mailer, to!, subject, body));
        db.adminCommands.recordAdminAction("mail-notice-copy", subject, "sent");
        show({ sent: to });
      } else {
        if (!packOn(db, mailer)) throw new Error("Email is off. Turn it on first: pick Optional or Required on the Email card (Server › Settings › Email).");
        if (db.notices.activeNoticeJob()) throw new Error("A notice is still going out. Wait for it to finish, or cancel it.");
        const job = db.notices.addNoticeJob(subject, body, Date.now());
        db.adminCommands.recordAdminAction("mail-notice", subject, "started");
        show(job);
      }
    } else if (verb === "notices" && (rest[0] === undefined || /^\d+$/.test(rest[0]))) {
      // s334 (email-notices-collapse): the console's "Show older notices" asks for the newest <count>.
      show(noticeHistory(db, Math.min(Math.max(Number(rest[0] ?? NOTICES_MORE), 1), 10_000)));
    } else if ((verb === "notice-failures" || verb === "notice-retry" || verb === "notice-cancel") && /^\d+$/.test(rest[0] ?? "")) {
      const id = Number(rest[0]);
      if (!db.notices.getNoticeJob(id)) throw new Error(`There is no notice #${id}.`);
      if (verb === "notice-failures") show(noticeFailureList(db, id));
      else if (verb === "notice-retry") {
        const n = db.notices.retryNoticeFailures(id);
        if (n === 0) throw new Error(`Notice #${id} has no failed addresses to retry.`);
        db.adminCommands.recordAdminAction("mail-notice-retry", String(id), "done");
        show({ retrying: n });
      } else {
        if (!db.notices.cancelNoticeJob(id, Date.now())) throw new Error(`Notice #${id} is not going out. It finished or was cancelled.`);
        db.adminCommands.recordAdminAction("mail-notice-cancel", String(id), "done");
        show({ cancelled: id });
      }
    } else {
      usage();
    }
  } else if (area === "webhook") {
    // The generic request-notice URL (account-settings.md §3); read by the server at each request.
    if (verb === "test") {
      // SYS-platform-beta/webhook-test-post: one harmless post to the saved URL, now, so the sysop can check it before a
      // player request arrives. The result is the card's last-post line, marked as a test.
      const url = db.settings.serverSettings()[REQUEST_WEBHOOK_KEY];
      if (!url) throw new Error("No webhook is saved. Save one first.");
      const poster = globalThis.fetch as unknown as WebhookPoster;
      const r = await postWebhook(poster, url, webhookTestNotice(mailerFromEnv(process.env).name ?? "the game"));
      db.settings.setServerSetting(REQUEST_WEBHOOK_LAST_KEY, JSON.stringify({ ok: r.ok, at: new Date().toISOString(), test: true, detail: r.detail }));
      db.adminCommands.recordAdminAction("webhook-test", "", r.ok ? "worked" : "failed"); // never the URL (it may hold a key)
      io.log(json ? JSON.stringify(r) : r.ok ? "test post worked" : `test post failed: ${r.detail}`);
      return true;
    }
    if (verb === "clear") db.settings.setServerSetting(REQUEST_WEBHOOK_KEY, null);
    else if (verb) {
      if (!/^https:\/\/\S+$/.test(verb)) throw new Error("webhook <https://...> | clear");
      db.settings.setServerSetting(REQUEST_WEBHOOK_KEY, verb);
    }
    if (verb) {
      db.settings.setServerSetting(REQUEST_WEBHOOK_LAST_KEY, null); // the last post was to the old URL (audit gap 22)
      db.adminCommands.recordAdminAction("webhook", verb === "clear" ? "clear" : "set", "done"); // never the URL (it may hold a key)
    }
    const settings = db.settings.serverSettings();
    const url = settings[REQUEST_WEBHOOK_KEY] ?? null;
    let last: unknown = null;
    try { last = settings[REQUEST_WEBHOOK_LAST_KEY] ? JSON.parse(settings[REQUEST_WEBHOOK_LAST_KEY]) : null; } catch { /* unreadable: none */ }
    io.log(json ? JSON.stringify({ url, last }) : url ?? "no webhook");
  } else if (area === "push" && verb === "poll") {
    // SYS-platform-beta/console-pwa-push: the console's minute check for its phones (platform/pushStore.ts PushPoll).
    const reqs = db.requests.listPlayerRequests({ openOnly: false }).sort((a, b) => b.id - a.id).slice(0, 20);
    const bugs = db.bugs.listBugReports({}).sort((a, b) => b.id - a.id).slice(0, 20);
    const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
    const sched = backupScheduleNow(db);
    const h = backupHealth(dir, sched.intervalMin, sched.keep, new Date(), db.settings.serverSettings()[BACKUP_FAILURE_KEY]);
    const problems = mailProblems(db, db.settings.serverSettings()[EMAIL_SYSOP_KEY]);
    const out: PushPoll = {
      requests: { lastId: reqs[0]?.id ?? 0, newest: reqs.map((r) => ({ id: r.id, account: r.account_name, kindLabel: kindLabel(r.kind) })) },
      bugs: { lastId: bugs[0]?.id ?? 0, newest: bugs.map((r) => ({ id: r.id, from: r.player_name ?? r.account_name ?? "a player", text: r.text })) },
      backup: { configured: h.configured, failureAt: h.failure?.at ?? null, failureError: h.failure?.error ?? null, stale: h.stale, offhostStale: h.offhostStale },
      mail: { problemIds: problems.map((p) => p.id), failed: problems.filter((p) => p.state === "failed").length },
    };
    io.log(JSON.stringify(out));
  } else if (area === "bugs" && verb === "list") {
    const reports = db.bugs.listBugReports({ unforwardedOnly: rest.includes("--open"), openOnly: rest.includes("--undealt") });
    if (json) io.log(JSON.stringify(reports.map(({ snapshot: _s, ...r }) => r)));
    else for (const r of reports) {
      const where = r.closed_at ? `dealt with ${r.closed_at}` : r.forwarded_url ?? "not forwarded";
      io.log(`#${r.id}  ${r.created_at}  ${r.player_name ?? r.account_name ?? "?"}  ${r.text.split("\n")[0].slice(0, 70)}  [${where}]`);
    }
  } else if (area === "bugs" && verb === "show" && rest[0]) {
    const r = db.bugs.getBugReport(Number(rest[0]));
    if (!r) throw new Error(`There is no bug report #${rest[0]}.`);
    io.log(JSON.stringify({ ...r, snapshot: JSON.parse(r.snapshot) }, null, 2));
  } else if (area === "bugs" && verb === "status") {
    // bug-report-lifecycle (audit gaps 25, 29): the console card's header. The CLI runs in the engine's container,
    // so its env is the engine's.
    const raw = db.settings.serverSettings()[BUG_FORWARD_STATUS_KEY];
    const out = {
      github: !!((process.env.BUG_GITHUB_REPO || process.env.GITHUB_REPO) && (process.env.BUG_GITHUB_TOKEN || process.env.GITHUB_TOKEN)),
      lastPass: raw ? (JSON.parse(raw) as BugForwardStatus) : null,
      undealt: db.bugs.listBugReports({ openOnly: true }).length,
      unforwarded: db.bugs.listBugReports({ unforwardedOnly: true }).length,
      erasedIssues: db.listErasedIssues().length, // deletion-cleanup (audit gap 19): still to close and scrub
    };
    if (json) io.log(JSON.stringify(out));
    else {
      io.log(out.github ? "GitHub: set up" : "GitHub: not set up; reports are kept here");
      io.log(`${out.undealt} not dealt with, ${out.unforwarded} not on GitHub, ${out.erasedIssues} erased accounts' issues to scrub`);
      if (out.lastPass) io.log(`last pass ${out.lastPass.at}: forwarded ${out.lastPass.forwarded}, failed ${out.lastPass.failed}${out.lastPass.error ? ` (${out.lastPass.error})` : ""}`);
    }
  } else if (area === "bugs" && verb === "forward") {
    // bug-report-lifecycle (audit gap 45): the server runs the pass (one at a time, its own GitHub time limits), so a
    // long backlog is never cut off by the console's CLI limit. Not done in the wait = still running in the server.
    await queued(db.adminCommands.enqueueAdminCommand("bugs-forward", ""), true);
  } else if (area === "bugs" && verb === "close" && rest[0]) {
    // A bug report has no private note: bare words are the reply too.
    const words = rest.slice(1).filter((a) => a !== "--reply");
    const reply = words.join(" ");
    await queued(db.adminCommands.enqueueAdminCommand("bug-close", JSON.stringify({ id: Number(rest[0]), reply })), true);
  } else return false;
  return true;
}
