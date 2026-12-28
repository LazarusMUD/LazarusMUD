/**
 * Bug reports: filing, and the forward pass that retries what did not reach GitHub.
 * Moved verbatim from net/server.ts (SYS-platform-beta/server-ts-split); state stays on GameServer, reached through
 * `BugReportsHost` (`this.x` became `this.host.x`).
 */
import { BUG_FORWARD_STATUS_KEY, BUG_ISSUES_CHECKED_KEY, BUG_TEXT_MAX, type BugForwarder, type BugForwardStatus, bugIssueCloseComment, type BugSnapshot, buildSnapshot, closedIssuesSinceFrom, issueSyncComment } from "../../platform/bugReports.js";
import { formatRequestIssue, isRequestKind } from "../accountSettings.js";
import { log, logError } from "@lazarus/protocol/log";
import { cleanFreeText } from "./shared.js";
import { Session } from "../session.js";
import type { BugReportMessage } from "@lazarus/protocol/messages";
import { type BugReportRow, PlayerDatabase } from "../../data/database.js";
import type { Clock } from "../../util/rng.js";
import { WindowCounter } from "@lazarus/protocol/rateLimit";
import type { WorldState } from "../../world/state.js";
import type { GameData } from "../../types/templates.js";

/** The GameServer members BugReports reaches (state stays on GameServer). */
export interface BugReportsHost {
  playerDb: PlayerDatabase | null;
  clock: Clock;
  build: string;
  tick: () => number;
  bugForwarder: BugForwarder | null;
  bugReports: WindowCounter;
  world: WorldState;
  gameData: GameData;
  tellBugReporter(db: PlayerDatabase, row: BugReportRow, reply: string): Promise<string[]>;
}

export class BugReports {
  constructor(private readonly host: BugReportsHost) {}

  /** @internal net/server modules */
  /**
   * bug-report-lifecycle (audit gaps 25, 28, 29, 45): forward what never reached GitHub (bug reports, then requests),
   * retry the issue closes/reopens still owed, then mark dealt with the reports whose issue was closed on GitHub. Runs
   * in the engine, so no console time limit cuts it off; each GitHub call has its own limit. The result is kept for
   * the console card (`BUG_FORWARD_STATUS_KEY`).
   */
  async runBugForwardPass(): Promise<string> {
    const db = this.host.playerDb;
    if (!db) return "no player database";
    const fwd = this.host.bugForwarder;
    const startedAt = this.host.clock.isoNow();
    const status: BugForwardStatus = { at: startedAt, configured: !!fwd, forwarded: 0, failed: 0, closedFromGitHub: 0, error: null };
    const save = () => db.settings.setServerSetting(BUG_FORWARD_STATUS_KEY, JSON.stringify(status));
    if (!fwd) {
      save();
      return "GitHub is not set up; reports are kept here";
    }
    const failed = (err: string | null | undefined) => {
      status.failed++;
      status.error = err ?? "GitHub did not take it";
    };
    for (const r of db.bugs.listBugReports({ unforwardedOnly: true })) {
      const url = await fwd.forward({
        id: r.id, createdAt: r.created_at, accountName: r.account_name, playerName: r.player_name, text: r.text,
        snapshot: JSON.parse(r.snapshot) as BugSnapshot,
      });
      if (url) {
        db.bugs.markBugReportForwarded(r.id, url);
        status.forwarded++;
      } else {
        failed(fwd.lastError?.());
        db.bugs.markBugForwardFailed(r.id, status.error!);
      }
    }
    if (fwd.forwardRequest) {
      for (const r of db.requests.listUnforwardedOpenRequests()) {
        if (!isRequestKind(r.kind)) continue;
        const url = await fwd.forwardRequest({ id: r.id, ...formatRequestIssue({ id: r.id, kind: r.kind, accountName: r.account_name, text: r.text, createdAt: r.created_at }) });
        if (url) {
          db.requests.markPlayerRequestForwarded(r.id, url);
          status.forwarded++;
        } else failed(fwd.lastError?.());
      }
    }
    for (const r of db.requests.listRequestsNeedingSync()) {
      const state = r.issue_sync === "open" ? "open" : "closed";
      if ((await fwd.setIssueState?.(r.forwarded_url!, state, issueSyncComment(state, r.reply))) ?? false) db.requests.setRequestIssueSync(r.id, "");
      else failed(fwd.lastError?.());
    }
    for (const r of db.bugs.listBugReports({ needsSync: true })) {
      if ((await fwd.setIssueState?.(r.forwarded_url!, "closed", bugIssueCloseComment(r.reply))) ?? false) db.bugs.setBugIssueSync(r.id, "");
      else failed(fwd.lastError?.());
    }
    // deletion-cleanup (audit gap 19): an erased account's issues are closed with their title and text replaced
    if (fwd.scrubIssue) {
      for (const r of db.listErasedIssues()) {
        if (await fwd.scrubIssue(r.url)) db.deleteErasedIssue(r.id);
        else failed(fwd.lastError?.());
      }
    }
    // Issues closed on GitHub since the last check (GitHub's `since` is the last update, which a close is).
    const open = db.bugs.listBugReports({ openOnly: true }).filter((r) => r.forwarded_url);
    if (open.length && fwd.closedIssuesSince) {
      const since = closedIssuesSinceFrom(db.settings.serverSettings()[BUG_ISSUES_CHECKED_KEY] || open[0].forwarded_at || open[0].created_at);
      const urls = await fwd.closedIssuesSince(since);
      if (urls === null) failed(fwd.lastError?.());
      else {
        db.settings.setServerSetting(BUG_ISSUES_CHECKED_KEY, startedAt);
        for (const url of urls) {
          const row = db.bugs.findOpenBugReportByUrl(url);
          if (!row || !db.bugs.closeBugReport(row.id, "", "github")) continue;
          status.closedFromGitHub++;
          const parts = await this.host.tellBugReporter(db, row, "");
          log("info", "bug_closed_on_github", { id: row.id, result: parts.join("; ") });
        }
      }
    }
    save();
    if (status.failed) log("warn", "bug_forward_pass_failed", { failed: status.failed, error: status.error });
    const bits = [`forwarded ${status.forwarded}`];
    if (status.closedFromGitHub) bits.push(`${status.closedFromGitHub} closed on GitHub`);
    if (status.failed) bits.push(`${status.failed} failed: ${status.error}`);
    return bits.join("; ");
  }

  /** @internal net/server modules */
  /**
   * SYS-platform-beta/tester-intake: store the tester's words plus the server's own snapshot, ack with the report
   * number, then forward to the tracker in the background. Platform chrome: no game output.
   */
  handleBugReport(session: Session, msg: BugReportMessage): void {
    const ack = (ok: boolean, text: string, id?: number) => session.send({ type: "bugReportAck", ok, id, text, ref: typeof msg.ref === "string" ? msg.ref.slice(0, 64) : undefined });
    if (session.accountId === null || !this.host.playerDb) {
      ack(false, "Sign in before reporting a bug.");
      return;
    }
    // Keep newlines and tabs from the textarea; drop every other control byte.
    const text = cleanFreeText(String(msg.text ?? "")).trim().slice(0, BUG_TEXT_MAX);
    if (!text) {
      ack(false, "Please describe what happened.");
      return;
    }
    const key = `acct:${session.accountId}`;
    if (this.host.bugReports.blocked(key)) {
      ack(false, "That's a lot of reports in a short time. Please try again later.");
      return;
    }
    const snapshot = buildSnapshot({
      build: this.host.build,
      tick: this.host.tick(),
      serverTime: this.host.clock.isoNow(),
      accountId: session.accountId,
      accountName: session.accountName,
      player: session.player,
      world: this.host.world,
      gameData: this.host.gameData,
      recentInput: [...session.recentInput],
      recentOutput: [...session.recentOutput],
      recentOwnOutput: [...session.recentOwnOutput],
      knownNames: this.host.playerDb?.characterNames() ?? [],
      client: msg.client,
    });
    const db = this.host.playerDb;
    const playerName = session.player?.name ?? null;
    const { id, createdAt } = db.bugs.addBugReport({
      accountId: session.accountId, accountName: session.accountName, playerName, text, snapshot: JSON.stringify(snapshot),
    });
    this.host.bugReports.record(key);
    log("info", "bug_report", { id, account: session.accountName, player: playerName });
    ack(true, `Bug report #${id} filed. Thank you!`, id);
    this.host.bugForwarder
      ?.forward({ id, createdAt, accountName: session.accountName, playerName, text, snapshot })
      .then((url) => {
        if (url) db.bugs.markBugReportForwarded(id, url);
        else db.bugs.markBugForwardFailed(id, this.host.bugForwarder?.lastError?.() ?? "GitHub did not take it");
      })
      .catch((err) => logError("bug_forward_failed", err, { reportId: id }));
  }
}
