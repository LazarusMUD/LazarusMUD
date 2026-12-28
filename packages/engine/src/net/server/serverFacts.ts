/**
 * What the server tells clients about itself (facts line, privacy notice, Turnstile, client texts) and its two small HTTP answers.
 * Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split); state other parts use stays on GameServer
 * (`this.x` became `this.host.x`).
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { log } from "@lazarus/protocol/log";
import type { PrivacyInfo, ServerFactsMessage } from "@lazarus/protocol/messages";
import { PVP_MIN_LEVEL } from "../../commands/castUserTargetHooks.js";
import { effectiveLvlDiff } from "../../data/sysopOptions.js";
import type { ClientOriginals } from "../../originals/clientSet.js";
import { worldClientSet } from "../../originals/worldClientSet.js";
import { offhostMode } from "../../platform/backups.js";
import { BANNER_ASSET, bannerEffect, bannerFacts, bannerPoweredBy } from "../../platform/banner.js";
import { checkUnsubscribeToken, LINK_DEAD_TEXT } from "../../platform/emailPack.js";
import { loadTelemetry } from "../../platform/loadTelemetry.js";
import { maintenanceState } from "../../platform/maintenance.js";
import { playCounts } from "../../platform/playCounts.js";
import { privacyNoticeVersion, privacySettings } from "../../platform/privacy.js";
import { systemName } from "../../platform/systemName.js";
import {
  DEFAULT_TURNSTILE_WHEN, parseTurnstileWhen, TURNSTILE_ON_KEY, TURNSTILE_WHEN_KEY, type TurnstileConfig, type TurnstileWhen,
} from "../../platform/turnstile.js";
import type { GameServer } from "../server.js";

/** The GameServer members ServerFacts reaches (state stays on GameServer). */
export type ServerFactsHost = Pick<GameServer,
  | "backups"
  | "bugForwarder"
  | "emailPackOn"
  | "gameData"
  | "maint"
  | "noticeVersion"
  | "playerDb"
  | "turnstile"
  | "turnstileLive"
  | "world"
>;

export class ServerFacts {
  constructor(private readonly host: ServerFactsHost) {}

  /** client-matchers-from-server: the world's client text set and command words (originals/worldClientSet.ts; made once per game data). */
  clientOriginalsSet(): ClientOriginals {
    return worldClientSet(this.host.gameData);
  }

  /** s334 backup-schedule-console: the schedule the notice states, as the console last saved it (zeros = no backups). */
  private backupFacts(): Pick<PrivacyInfo, "backupKeep" | "backupIntervalMin" | "backupDaily" | "backupWeekly"> {
    const s = this.host.backups?.schedule();
    return { backupKeep: s?.keep ?? 0, backupIntervalMin: s?.intervalMin ?? 0, backupDaily: s?.daily ?? 0, backupWeekly: s?.weekly ?? 0 };
  }

  /** privacy-story: the facts the notice states, from the settings and this server's setup. */
  /**
   * SYS-platform-beta/sysop-banner: the banner's bytes. The name carries the sha, so the answer never changes (immutable);
   * a replaced or cleared banner's old name is a 404. Never sniffed as anything but the image type it was checked as.
   */
  serveBanner(sha: string, head: boolean, res: ServerResponse): void {
    const a = this.host.playerDb?.settings.brandAssetBytes(BANNER_ASSET, sha) ?? null;
    if (!a) {
      res.writeHead(404, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end("Not Found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": a.mime, "Content-Length": a.bytes.length, "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'", "Cross-Origin-Resource-Policy": "cross-origin",
    });
    res.end(head ? undefined : a.bytes);
  }

  /** SYS-platform-beta/rates-line: the public facts line (rates, banner text, the PvP gate). MINPVPLEVEL is. */
  serverFacts(): ServerFactsMessage {
    const { expMultiplier, cashMultiplier, dropMultiplier, spawnMultiplier, regenMultiplier, bannerLabel, notice } = this.host.world.effectiveOptions();
    return {
      type: "serverFacts", expMultiplier, cashMultiplier, dropMultiplier, spawnMultiplier, regenMultiplier, bannerLabel, notice, pvpRange: effectiveLvlDiff(), pvpMinLevel: PVP_MIN_LEVEL,
      systemName: this.host.playerDb ? systemName(this.host.playerDb) : "",
      banner: this.host.playerDb ? bannerFacts(this.host.playerDb) : null,
      bannerPoweredBy: this.host.playerDb ? bannerPoweredBy(this.host.playerDb) : true,
      bannerEffect: this.host.playerDb ? bannerEffect(this.host.playerDb) : "none",
      maintenance: this.maintenanceFacts(),
      maintenanceClosing: this.maintenanceClosingFacts(),
    };
  }

  /** SYS-platform-beta/maintenance-mode: the sign-in page's and character list's notice; null while the game is open. */
  private maintenanceFacts(): { text: string } | null {
    if (!this.host.playerDb) return null;
    const st = maintenanceState(this.host.playerDb);
    return st.on ? { text: st.text } : null;
  }

  /** SYS-platform-beta/maintenance-countdown: the page strip's "closes in N minutes"; null when no close is pending. */
  private maintenanceClosingFacts(): { text: string; inSeconds: number } | null {
    const inSeconds = this.host.maint.pendingCloseSeconds();
    if (!this.host.playerDb || inSeconds === undefined) return null;
    return { text: maintenanceState(this.host.playerDb).text, inSeconds };
  }

  privacyInfo(): PrivacyInfo {
    const p = this.host.playerDb ? privacySettings(this.host.playerDb) : { operator: "", contact: "", idleYears: 0, testNote: "" };
    const pack = this.host.emailPackOn();
    return {
      version: this.host.noticeVersion(), operator: p.operator, contact: p.contact, testNote: p.testNote, emailPack: pack,
      idleEraseYears: pack ? p.idleYears : 0,
      ...this.backupFacts(),
      offhost: offhostMode(this.host.backups?.dir),
      turnstile: this.host.turnstileLive() !== null, bugForwarding: this.host.bugForwarder !== null,
      telemetry: loadTelemetry.enabled, playCounts: playCounts.enabled,
    };
  }

  /** privacy-retention-reask: the notice version in force (moves when the backups come to be kept longer). */
  noticeVersion(): number {
    return this.host.playerDb ? privacyNoticeVersion(this.host.playerDb, this.host.backups?.schedule() ?? null) : 1;
  }

  /** The notice version the account still has to accept, or undefined when it has. */
  privacyRequired(accountId: number): number | undefined {
    const accepted = this.host.playerDb?.findAccountById(accountId)?.privacy_version ?? 0;
    const version = this.host.noticeVersion();
    return accepted >= version ? undefined : version;
  }

  // --- SYS-platform-beta/turnstile-option (platform-audit.md) ---

  /** The option is live: keys set and the console switch on. Read per request, so a console toggle applies at once. */
  turnstileLive(): { cfg: TurnstileConfig; when: TurnstileWhen } | null {
    if (!this.host.turnstile || !this.host.playerDb) return null;
    const s = this.host.playerDb.settings.serverSettings();
    if (s[TURNSTILE_ON_KEY] !== "on") return null;
    return { cfg: this.host.turnstile, when: parseTurnstileWhen(s[TURNSTILE_WHEN_KEY]) ?? DEFAULT_TURNSTILE_WHEN };
  }

  /**
   * SYS-platform-beta/email-pack-notice-job: `/unsubscribe?t=<token>` over plain HTTP. A POST is the mail program's one-click
   * unsubscribe (RFC 8058): it works even with email switched off, like the link. A GET (a person, or a link scanner) only
   * redirects to the client's unsubscribe page, which asks the server over the WebSocket.
   */
  oneClickUnsubscribe(req: IncomingMessage, res: ServerResponse): void {
    const token = new URL(req.url ?? "/", "http://x").searchParams.get("t") ?? "";
    if (req.method === "GET" || req.method === "HEAD") {
      res.writeHead(303, { Location: `/#unsubscribe=${encodeURIComponent(token)}`, "Cache-Control": "no-store" });
      res.end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "GET, POST", "Content-Type": "text/plain" });
      res.end("Method Not Allowed");
      return;
    }
    req.resume(); // the body is just `List-Unsubscribe=One-Click`; the token says who
    req.on("end", () => {
      const db = this.host.playerDb;
      const id = db ? checkUnsubscribeToken(db, token) : null;
      if (db && id !== null) {
        db.setEmailNotices(id, false);
        log("info", "notice_unsubscribed", { account: db.accountName(id), via: "one-click" });
      }
      res.writeHead(id === null ? 400 : 200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end(id === null ? LINK_DEAD_TEXT : "You are unsubscribed from server notices.");
    });
  }
}
