// runAdmin's host verbs (adminCommands.ts split by area, SYS-platform-beta/file-splits).
import { defaultSysopOptions, optionKey, parseSysopOption } from "../data/sysopOptions.js";
import { mailerFromEnv } from "../platform/mailer.js";
import { MAX_PRIVACY_NOTE, MAX_PRIVACY_TEXT, PRIVACY_CONTACT_KEY, PRIVACY_TEST_NOTE_KEY, cleanPrivacyNote, PRIVACY_IDLE_YEARS_KEY, PRIVACY_OPERATOR_KEY, cleanPrivacyText, idleYearsRefusal, privacyStatus } from "../platform/privacy.js";
import { MAX_SYSTEM_NAME, SYSTEM_NAME_KEY, cleanSystemName, systemName } from "../platform/systemName.js";
import { CONSOLE_ZONE_KEY, cleanZone, consoleZone, hostZone } from "../platform/consoleZone.js";
import { PLAY_COUNTS_KEY, playCountsOn } from "../platform/playCounts.js";
import { MAINTENANCE_ALLOW_KEY, MAINTENANCE_CLOSE_AT_KEY, MAX_CLOSE_MINUTES, MAINTENANCE_ON_KEY, MAINTENANCE_SINCE_KEY, MAINTENANCE_TEXT_KEY, MAX_MAINTENANCE_ALLOW, MAX_MAINTENANCE_TEXT, cleanMaintenanceText, maintenanceState, parseAllowList } from "../platform/maintenance.js";
import { BANNER_ANIMATED_KEY, BANNER_EFFECT_KEY, BANNER_EFFECTS, checkAnimatedSettings, checkBannerEffect } from "../platform/bannerAnimated.js";
import { BANNER_ASSET, BANNER_MAX_BYTES, BANNER_MAX_H, BANNER_MAX_W, BANNER_PIXEL_ART_KEY, BANNER_POWERED_BY_KEY, bannerEffect, bannerFacts, bannerPoweredBy, bannerSha, checkAnsiBanner, checkBanner } from "../platform/banner.js";
import { packOn } from "../platform/emailPack.js";
import { backupScheduleNow } from "./adminBackupVerbs.js";
import { storedText } from "./adminArgs.js";
import { OUTAGE_ALERTS_KEY, PREPARE_UPDATES_KEY, type AdminCtx } from "./adminShared.js";

/** Host settings: system name, outage alerts, updates, host restart, currency, counts, time zone, maintenance, banner, privacy. False when the line is not one of this area's (runAdmin tries the next area). */
export async function hostArea(c: AdminCtx): Promise<boolean> {
  const { db, io, json, area, verb, rest } = c;
  if (area === "system-name") {
    // SYS-platform-beta/sysop-system-name: the text is the rest of the line (the console sends it as one argument).
    const words = [verb, ...rest].filter((w): w is string => w !== undefined);
    if (words.length) {
      const raw = storedText(words, "system-name");
      const text = raw === "clear" ? "" : cleanSystemName(raw);
      if (text === null) throw new Error(`The system name can be at most ${MAX_SYSTEM_NAME} characters.`);
      db.settings.setServerSetting(SYSTEM_NAME_KEY, text || null);
      db.adminCommands.recordAdminAction("system-name", text, "done");
    }
    const name = systemName(db);
    io.log(json ? JSON.stringify({ name, max: MAX_SYSTEM_NAME }) : name ? `system name: ${name}` : "no system name set (the product name shows)");
  } else if (area === "outage-alerts") {
    // SYS-platform-beta/outage-notices (owner s439: Cloudflare's own Tunnel Health Alert emails, no code): the sysop ticks
    // that they set the alert up in Cloudflare; the console's Outage emails card shows it. Nothing here can check it.
    if (verb === "on" || verb === "off") {
      db.settings.setServerSetting(OUTAGE_ALERTS_KEY, verb === "on" ? new Date().toISOString() : null);
      db.adminCommands.recordAdminAction("outage-alerts", verb, "done");
    } else if (verb !== undefined) throw new Error("outage-alerts [on|off]");
    io.log(JSON.stringify({ setUpAt: db.settings.serverSettings()[OUTAGE_ALERTS_KEY] ?? null }));
  } else if (area === "prepare-updates") {
    // SYS-platform-beta/update-prebuild-map-data: the Updates card's prepare-updates switch, label (on unless turned off)
    if (verb === "on" || verb === "off") {
      db.settings.setServerSetting(PREPARE_UPDATES_KEY, verb === "off" ? "off" : null);
      db.adminCommands.recordAdminAction("prepare-updates", verb, "done");
    } else if (verb !== undefined) throw new Error("prepare-updates [on|off]");
    io.log(JSON.stringify({ on: db.settings.serverSettings()[PREPARE_UPDATES_KEY] !== "off" }));
  } else if (area === "host-restart" && verb === undefined) {
    // SYS-platform-beta/host-maintenance-restart: what deploy/host-restart.mjs needs from the DB (read only; the options
    // are set with `options HOSTRESTART <value>`): the weekly time, the countdown, the cleanup time, and the zone they read in.
    const saved = db.settings.serverSettings();
    const opt = <N extends "HOSTRESTART" | "HOSTRESTARTWARN" | "CLEANUP">(name: N) => {
      const raw = saved[optionKey(name)];
      const v = raw === undefined ? undefined : parseSysopOption(name, raw);
      return v && "value" in v ? v.value : defaultSysopOptions()[name];
    };
    io.log(JSON.stringify({ schedule: opt("HOSTRESTART"), warn: opt("HOSTRESTARTWARN"), cleanup: opt("CLEANUP"), zone: consoleZone(db) || hostZone() }));
  } else if (area === "currency-name" && verb === undefined) {
    // SYS-platform-beta/editor-runic-name-shown: the fifth coin's name (USRCURNM) as the game server last saved it, read only,
    // with no game server needed: what add-ons read as `ctx.game.currencyName()` (addon-api 2.14.0). A saved value the
    // option's check refuses reads as the default, as the game's own boot does (applySavedSysopOptions skips it).
    const raw = db.settings.serverSettings()[optionKey("USRCURNM")];
    const v = raw === undefined ? undefined : parseSysopOption("USRCURNM", raw);
    const name = v && "value" in v ? String(v.value) : defaultSysopOptions().USRCURNM;
    io.log(json ? JSON.stringify({ name }) : name);
  } else if (area === "play-counts") {
    // SYS-platform-beta/editor-telemetry-map (§19.2, main s795k): Settings › General's Play counts switch (on unless turned
    // off). The game reads it every minute (platform/playCounts.ts PLAY_CHECK_MS), so it needs no restart.
    if (verb === "on" || verb === "off") {
      db.settings.setServerSetting(PLAY_COUNTS_KEY, verb === "off" ? "off" : null);
      db.adminCommands.recordAdminAction("play-counts", verb, "done");
    } else if (verb !== undefined) throw new Error("play-counts [on|off]");
    io.log(JSON.stringify({ on: playCountsOn(db) }));
  } else if (area === "time-zone") {
    // SYS-platform-beta/console-time-zone: the zone every console time shows in, and (server-zone-wall-clock) the game's wall clock.
    if (verb !== undefined) {
      if (rest.length) throw new Error("time-zone [<zone>|clear]");
      const zone = verb === "clear" ? "" : cleanZone(verb);
      if (zone === null) throw new Error(`"${verb}" is not a time zone this server knows. Pick one from the list, like America/New_York.`);
      db.settings.setServerSetting(CONSOLE_ZONE_KEY, zone || null);
      db.adminCommands.recordAdminAction("time-zone", zone, "done");
    }
    const zone = consoleZone(db);
    io.log(json ? JSON.stringify({ zone }) : zone ? `console time zone: ${zone}` : "no console time zone set (the server's own zone is used)");
  } else if (area === "maintenance") {
    // SYS-platform-beta/maintenance-mode: the switch lives in the DB (kept over a restart, settable with the engine down);
    // a running engine applies it when the queued `maintenance` verb arrives (net/server/maintenance.ts applyMaintenance).
    const words = rest.filter((w): w is string => w !== undefined);
    let changed = false;
    if (verb === "on" || verb === "off") {
      // SYS-platform-beta/maintenance-countdown: `on <minutes>` closes after a countdown (0 or none = now); the engine
      // switches it on when the time comes. `off` opens the game and cancels a pending close.
      const minutes = verb === "on" && words.length === 1 ? Number(words[0]) : 0;
      if (words.length > (verb === "on" ? 1 : 0) || !Number.isInteger(minutes) || minutes < 0 || minutes > MAX_CLOSE_MINUTES) {
        throw new Error(`maintenance on [minutes, 0-${MAX_CLOSE_MINUTES}] | off`);
      }
      const on = verb === "on";
      const st = maintenanceState(db);
      if (on && minutes > 0) {
        if (st.on) throw new Error("The game is already closed.");
        db.settings.setServerSetting(MAINTENANCE_CLOSE_AT_KEY, new Date(Date.now() + minutes * 60_000).toISOString());
      } else {
        if (on !== st.on) {
          db.settings.setServerSetting(MAINTENANCE_ON_KEY, on ? "1" : null);
          db.settings.setServerSetting(MAINTENANCE_SINCE_KEY, on ? new Date().toISOString() : null);
        }
        db.settings.setServerSetting(MAINTENANCE_CLOSE_AT_KEY, null);
      }
      db.adminCommands.recordAdminAction("maintenance", minutes > 0 ? `on ${minutes}` : verb, "done");
      changed = true;
    } else if (verb === "text") {
      const raw = storedText(words, "maintenance text");
      const text = raw === "clear" ? "" : cleanMaintenanceText(raw);
      if (text === null) throw new Error(`The maintenance text can be at most ${MAX_MAINTENANCE_TEXT} characters.`);
      db.settings.setServerSetting(MAINTENANCE_TEXT_KEY, text || null);
      db.adminCommands.recordAdminAction("maintenance", `text ${text}`, "done");
    } else if (verb === "allow") {
      const raw = words.join(" ");
      const names = raw === "clear" ? [] : parseAllowList(raw);
      if (names === null) throw new Error(`At most ${MAX_MAINTENANCE_ALLOW} accounts can be let in.`);
      const unknown = names.filter((n) => !db.findAccount(n));
      if (unknown.length) throw new Error(`No account is named ${unknown.join(", ")}.`);
      db.settings.setServerSetting(MAINTENANCE_ALLOW_KEY, names.length ? names.join(",") : null);
      db.adminCommands.recordAdminAction("maintenance", `allow ${names.join(",")}`, "done");
      changed = true;
    } else if (verb !== undefined && verb !== "status") {
      throw new Error("maintenance [status | on [minutes] | off | text <text>|clear | allow <accounts>|clear]");
    }
    // A closed game with a shorter list logs the dropped accounts off too; the engine's pass is idempotent.
    const queuedId = changed ? db.adminCommands.enqueueAdminCommand("maintenance") : null;
    const st = maintenanceState(db);
    if (json) io.log(JSON.stringify({ ...st, queued: queuedId }));
    else {
      io.log(st.on ? `the game is closed for maintenance (since ${st.since ?? "?"})` : st.closeAt ? `the game closes for maintenance at ${st.closeAt}` : "the game is open");
      io.log(`text: ${st.text || "(none)"}; may still enter: ${st.allow.join(", ") || "(nobody)"}`);
      if (queuedId !== null) io.log(`queued #${queuedId}`);
    }
  } else if (area === "banner") {
    // SYS-platform-beta/sysop-banner: the sign-in banner. `set` reads the image as base64 on stdin (the console's upload).
    // A new image, ANSI art or clear also ends an animated banner (its still is replaced or gone).
    if (verb === "set") {
      const bytes = Buffer.from(io.stdin().replace(/\s+/g, ""), "base64");
      const check = checkBanner(bytes);
      if (!check.ok) throw new Error(check.reason);
      db.settings.setBrandAsset(BANNER_ASSET, { ...check.facts, sha: bannerSha(bytes), bytes });
      db.settings.setServerSetting(BANNER_ANIMATED_KEY, null);
      db.adminCommands.recordAdminAction("banner-set", `${check.facts.width}x${check.facts.height}`, "done");
    } else if (verb === "set-animated") {
      // SYS-platform-beta/sysop-banner-animated-console: the settings string (bannerAnimated.ts) as the argument and its still,
      // a frame the console rendered, as base64 on stdin. Both are checked before either is stored.
      const anim = checkAnimatedSettings(rest[0] ?? "");
      if (!anim.ok) throw new Error(anim.reason);
      const bytes = Buffer.from(io.stdin().replace(/\s+/g, ""), "base64");
      const check = checkBanner(bytes);
      if (!check.ok) throw new Error(check.reason);
      db.settings.setBrandAsset(BANNER_ASSET, { ...check.facts, sha: bannerSha(bytes), bytes });
      db.settings.setServerSetting(BANNER_ANIMATED_KEY, anim.value);
      db.settings.setServerSetting(BANNER_PIXEL_ART_KEY, null);
      db.adminCommands.recordAdminAction("banner-set-animated", anim.value, "done");
    } else if (verb === "animated") {
      // Stop animating; the still stays as the banner.
      if (rest[0] !== "off") throw new Error("banner animated off");
      db.settings.setServerSetting(BANNER_ANIMATED_KEY, null);
      db.adminCommands.recordAdminAction("banner-animated", "off", "done");
    } else if (verb === "set-ansi" || verb === "preview-ansi") {
      // SYS-platform-beta/sysop-banner-ansi: a .ANS file as base64 on stdin, drawn into a PNG. `preview-ansi` only answers
      // the PNG (the console's preview before Use this banner); `set-ansi` stores it and turns pixel art on.
      const bytes = Buffer.from(io.stdin().replace(/\s+/g, ""), "base64");
      const check = checkAnsiBanner(bytes);
      if (!check.ok) throw new Error(check.reason);
      if (verb === "preview-ansi") {
        const { width, height } = check.facts;
        io.log(JSON.stringify({ mime: "image/png", base64: check.png.toString("base64"), width, height, cols: check.cols, rows: check.rows }));
        return true;
      }
      db.settings.setBrandAsset(BANNER_ASSET, { ...check.facts, sha: bannerSha(check.png), bytes: check.png });
      db.settings.setServerSetting(BANNER_PIXEL_ART_KEY, "1");
      db.settings.setServerSetting(BANNER_ANIMATED_KEY, null);
      db.adminCommands.recordAdminAction("banner-set-ansi", `${check.cols}x${check.rows} cells`, "done");
    } else if (verb === "clear") {
      db.settings.setBrandAsset(BANNER_ASSET, null);
      db.settings.setServerSetting(BANNER_ANIMATED_KEY, null);
      db.adminCommands.recordAdminAction("banner-clear", "", "done");
    } else if (verb === "pixel-art" || verb === "powered-by") {
      const on = rest[0];
      if (on !== "on" && on !== "off") throw new Error(`banner ${verb} on|off`);
      const key = verb === "pixel-art" ? BANNER_PIXEL_ART_KEY : BANNER_POWERED_BY_KEY;
      // Stored only off the default: pixel art is off unless set, the powered-by line is on unless hidden.
      db.settings.setServerSetting(key, verb === "pixel-art" ? (on === "on" ? "1" : null) : (on === "off" ? "0" : null));
      db.adminCommands.recordAdminAction(`banner-${verb}`, on, "done");
    } else if (verb === "effect") {
      // SYS-platform-beta/sysop-banner-animated-effects (owner s630): the effect over the animated banner; `none` clears it.
      const name = checkBannerEffect(rest[0] ?? "");
      if (!rest[0] || name === null) throw new Error(`banner effect <${BANNER_EFFECTS.join("|")}>`);
      db.settings.setServerSetting(BANNER_EFFECT_KEY, name === "none" ? null : name);
      db.adminCommands.recordAdminAction("banner-effect", name, "done");
    } else if (verb === "image") {
      // The console's preview of the current banner: the bytes as base64 (the console cannot reach the game's web port).
      const a = db.settings.brandAsset(BANNER_ASSET);
      const got = a ? db.settings.brandAssetBytes(BANNER_ASSET, a.sha) : null;
      io.log(JSON.stringify(got ? { mime: got.mime, base64: got.bytes.toString("base64") } : { mime: null, base64: "" }));
      return true;
    } else if (verb !== undefined && verb !== "status") {
      throw new Error("banner [status | image | set (image as base64 on stdin) | set-ansi | preview-ansi (.ANS as base64 on stdin) | set-animated <settings> (still as base64 on stdin) | animated off | effect <name>|none | clear | pixel-art on|off | powered-by on|off]");
    }
    const b = bannerFacts(db);
    const st = { banner: b, effect: bannerEffect(db), poweredBy: bannerPoweredBy(db), maxBytes: BANNER_MAX_BYTES, maxWidth: BANNER_MAX_W, maxHeight: BANNER_MAX_H };
    io.log(json ? JSON.stringify(st) : b ? `banner: ${b.width} x ${b.height}${b.pixelArt ? ", pixel art" : ""}${b.animated ? ", animated" : ""}; effect ${st.effect}; powered-by line ${st.poweredBy ? "shown" : "hidden"}` : "no banner set (the product wordmark shows)");
  } else if (area === "privacy") {
    // SYS-platform-beta/privacy-story: the notice's operator + contact, and the idle-account erase (needs the email pack).
    const pack = packOn(db, mailerFromEnv(process.env));
    const show = (): void => {
      const st = privacyStatus(db, pack, new Date(), process.env.BACKUP_DIR ? backupScheduleNow(db) : null);
      io.log(json ? JSON.stringify(st) : JSON.stringify(st, null, 2));
    };
    if (!verb) {
      show();
    } else if (verb === "operator" || verb === "contact") {
      const raw = storedText(rest, `privacy ${verb}`);
      const text = raw === "clear" ? "" : cleanPrivacyText(raw);
      if (text === null) throw new Error(`That text can be at most ${MAX_PRIVACY_TEXT} characters.`);
      db.settings.setServerSetting(verb === "operator" ? PRIVACY_OPERATOR_KEY : PRIVACY_CONTACT_KEY, text || null);
      db.adminCommands.recordAdminAction(`privacy-${verb}`, text, "done");
      show();
    } else if (verb === "test-note") {
      // SYS-platform-beta/privacy-wording-wider-circle: the test-server note, shown first on the notice.
      const raw = rest.join(" ");
      const text = raw === "clear" ? "" : cleanPrivacyNote(raw);
      if (text === null) throw new Error(`The note can be at most ${MAX_PRIVACY_NOTE} characters.`);
      db.settings.setServerSetting(PRIVACY_TEST_NOTE_KEY, text || null);
      db.adminCommands.recordAdminAction("privacy-test-note", text, "done");
      show();
    } else if (verb === "idle-years") {
      const years = Number(rest[0]);
      const refusal = idleYearsRefusal(years, pack);
      if (refusal) throw new Error(refusal);
      db.settings.setServerSetting(PRIVACY_IDLE_YEARS_KEY, years > 0 ? String(years) : null);
      db.adminCommands.recordAdminAction("privacy-idle-years", String(years), "done");
      show();
    } else {
      throw new Error("privacy [operator <text>|clear | contact <text>|clear | test-note <text>|clear | idle-years <0-20>]");
    }
  } else return false;
  return true;
}
