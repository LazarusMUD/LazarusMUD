// Overview (old tab-overview): what is happening now, as tiles, and a card of shortcuts. The tiles that need a service
// of their own (bug reports, requests, backups, the security check) load it when the page opens; status, rates and the
// container come from the live store.
import { useEffect, type ReactNode } from "react";
import { go } from "../app/router";
import { useRestartLeft } from "../app/Shell";
import { useLoad } from "../app/useLoad";
import { Button, Card, Page, Skeleton, Tile, Tiles, type HelpEntry } from "../kit";
import { cli, cliAs } from "../lib/api";
import { fmtSecs } from "../lib/format";
import { cliJsonAs } from "../lib/players-api";
import {
  alertsTile, backupTile, hostTiles, turnstileTile, watchdogTile,
  isBackupHealthTile, isTurnstileState, type HostFacts, type TileView,
} from "../lib/players-overview";
import { loadIssuesData, loadRequestCount } from "../lib/players-reports";
import { lagTile, loadSpeed, sparkPath, speedTile } from "../lib/server-performance";
import { refreshStatus, useShared } from "../lib/store";
import { setCleanupAt } from "../lib/words";
import "../styles/players.css";

export const help = {
  online: {
    guide: "tile-online",
    what: <>
      <p>How many players are in the game right now. The small line names up to 4 of them, and Players › Online Now lists them all.</p>
    </>,
  },
  rates: {
    guide: "tile-rates",
    what: <>
      <p>The experience rate, then the coin rate. ×1 is the normal rate, and ×2 is double. The small line shows your banner text.</p>
      <p>Change both under Rates on Game › Live Ops.</p>
    </>,
  },
  restart: {
    guide: "tile-restart",
    what: <>
      <p>Time left until a planned restart or stop, or None when nothing is planned.</p>
      <p>Plan or cancel one on Game › Live Ops.</p>
    </>,
  },
  bugs: {
    guide: "tile-bugs",
    what: <>
      <p>Bug reports you have not closed yet. Read and close them on Players › Reports.</p>
    </>,
  },
  requests: {
    guide: "tile-requests",
    what: <>
      <p>Player requests you have not closed yet, each from a player who is waiting for your reply. Answer them on Players › Reports.</p>
    </>,
  },
  backup: {
    guide: "tile-backup",
    what: <>
      <p>How long ago the server last backed up the player file, with the number of backups kept on the small line.</p>
      <ul>
        <li>Off: automatic backups are not set up.</li>
        <li>None: no backup has run yet.</li>
        <li>Red: the last backup failed, or the newest one is late, meaning older than twice the backup interval.</li>
        <li>No off-site backup yet: no copy has been made on another computer.</li>
        <li>Off-site backup is old: the copy on another computer is more than 36 hours old, or older than every recent backup kept here.</li>
      </ul>
      <p>Backups are on Server › Backups.</p>
    </>,
  },
  watchdog: {
    guide: "watchdog",
    what: <>
      <p>The watchdog is a small program that checks the game server every minute and restarts it when it stops answering. If you set up GitHub alerts, it also opens an alert when the game server crashes, stays down, or logs an error.</p>
      <ul>
        <li>Watching: all is well, and the small line says when it last ran.</li>
        <li>Not set up: it has never run on this computer.</li>
        <li>Not running: it has not run for over 5 minutes.</li>
        <li>Paused: you stopped the game server from the console, so no alerts go until you start it again.</li>
        <li>Resuming: you started the game server, and the watchdog takes over on its next pass.</li>
        <li>Alerts not sent: GitHub refused some alerts, and the watchdog tries again every 10 minutes.</li>
        <li>Not used: this console runs a game server on this computer without the watchdog.</li>
      </ul>
    </>,
    trouble: <p>For Not set up or Not running, install or restart the watchdog with the steps in the guide.</p>,
  },
  securityCheck: {
    guide: "tile-security-check",
    what: <>
      <p>Whether the security check runs on the forms you chose. Set it under Server › Settings › Security Check.</p>
      <p>When it is on, the small line counts visitors let in without a check since the game server started, which happens only when Cloudflare cannot be reached. Green means every visitor was checked, and amber means some were not.</p>
    </>,
    trouble: <p>Keys are not set means the Cloudflare site key and secret key are missing: fill them in on the Security Check card, under Server › Settings › Security Check.</p>,
  },
  runningFor: {
    guide: "tile-running-for",
    what: <>
      <p>How long the game server has run since it last started. A restart, a stop, a crash, or an update resets it, but the nightly cleanup does not.</p>
    </>,
  },
  cleanup: {
    guide: "tile-nightly-cleanup",
    what: <>
      <p>How long ago the game ran its nightly cleanup. The small line says when the next one runs, in the server's time. The cleanup runs 10 minutes after the time set in the Nightly Cleanup Time option on Game › Game Options.</p>
      <p>The cleanup tidies the world and the saved characters while players stay online. The tile says Not yet until the first cleanup on this server.</p>
      <p>To disconnect everyone and restart the game at the cleanup, turn on <b><i>Disconnect Players at Cleanup</i></b> on Game Options, under Cleanup and Coin Sweep. Players are then warned 5 minutes before the cleanup.</p>
      <p>Change the time with the Nightly Cleanup Time option on Game › Game Options.</p>
    </>,
  },
  memory: {
    guide: "tile-memory",
    what: <>
      <p>How much of the computer's memory the game server uses now. Most of it holds the game world, so it changes little with the number of players.</p>
    </>,
    trouble: <p>A number that keeps growing for days points to a fault in the game server. Restarting it frees the memory, but tell the <a href="https://github.com/LazarusMUD/LazarusMUD/issues" target="_blank" rel="noopener noreferrer">LazarusMUD project</a> how fast memory use grew.</p>,
  },
  cpu: {
    guide: "tile-cpu",
    what: <>
      <p>How busy the game server was over the last minute, as a share of one processor core.</p>
      <p>The game runs on one core, however many cores the computer has, so players feel lag near 100%. The game's helper threads count too, so the figure can pass 100%.</p>
      <p>It turns red at 80% or more, and it shows a number once the game server has run for a minute.</p>
    </>,
  },
  gameSpeed: {
    guide: "tile-game-speed",
    what: <>
      <p>Whether the game runs smoothly now. A beat is the game's once-a-second update of the whole world. The tile shows how long the slowest beats of the last 5 minutes took: 99 beats in 100 finished in less than the time shown.</p>
      <ul>
        <li>Smooth: under a quarter of a second, and players feel nothing.</li>
        <li>Slow: a quarter of a second or more, which quick players may notice.</li>
        <li>Very slow: three quarters of a second or more, and everyone feels lag.</li>
        <li>No data yet: the game server has recorded no numbers in the last 5 minutes.</li>
      </ul>
      <p>Server › Performance has the charts behind it.</p>
    </>,
  },
  lag: {
    guide: "tile-connection-lag",
    what: <>
      <p>How long a message takes to reach the typical (median) player online and come back, over the last 5 minutes. The small chart shows the last 24 hours.</p>
      <p>It is judged against what is usual for your server, learned from the last 7 days, and it says Learning until it has 6 hours of numbers.</p>
      <ul>
        <li>Normal: close to usual.</li>
        <li>Slower than usual: over 1.5 times usual, and at least 30 ms more.</li>
        <li>Much slower: over 3 times usual, and at least 150 ms more.</li>
      </ul>
      <p>Press this tile to see each player's lag on Players › Online Now.</p>
    </>,
    trouble: <p>If everyone is slow, look at Server › Performance for the cause. If only one player is slow, the delay is in that player's own internet connection.</p>,
  },
  alerts: {
    guide: "tile-open-alerts",
    what: <>
      <p>Alerts the watchdog filed on your GitHub repository that nobody has closed yet, one each time the game server crashes, stays down, or logs an error. These are not player bug reports.</p>
      <p><b><i>Open alert</i></b> opens it on GitHub, where you close it once you have dealt with it.</p>
    </>,
    blankTitle: "If Not Set Up",
    blank: <p>There are no alerts until you fill in the GitHub card under Server › Settings › Integrations.</p>,
  },
  shortcuts: {
    guide: "shortcuts",
    what: <>
      <p>Each button opens the page for one common job. The words beside it give that page's name in the menu. The menu reaches every page.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

/** Overview › Shortcuts: one job per button, with the page it opens beside it (s421 cold read: five bare links, one of
 *  them two jobs). */
export const SHORTCUTS: { label: string; where: string; to: string; card?: string }[] = [
  { label: "See Who Is Online", where: "Players › Online Now", to: "/players/online" },
  { label: "Find an Account", where: "Players › Accounts", to: "/players/accounts" },
  { label: "Send a Broadcast", where: "Game › Live Ops › Broadcast", to: "/game/live-ops/broadcast", card: "broadcast-card" },
  { label: "Restart the Game Server", where: "Game › Live Ops › Restart", to: "/game/live-ops/restart", card: "restart-card" },
  { label: "Read Bug Reports", where: "Players › Reports › Bug Reports", to: "/players/reports/bugs" },
  { label: "Check Backups", where: "Server › Backups", to: "/server/backups" },
];

/** A tile's small line, with the "Open alert" link the Watchdog tile can add. */
const Sub = ({ v }: { v: TileView }) => (
  <>{v.sub}{v.link && <> <a href={v.link} target="_blank" rel="noopener">Open alert</a></>}</>
);

function useOverviewLoads() {
  // Bug reports not closed (a failed read shows …), player requests not closed, backups and the security check.
  const bugs = useLoad(async () => { const b = await cli("bugs", "list", "--undealt"); return Array.isArray(b) ? b.length : 0; });
  const reqs = useLoad(() => loadRequestCount());
  const backup = useLoad(async () => {
    return cliAs(isBackupHealthTile, "backup", "status");
  });
  const ts = useLoad(() => cliJsonAs(isTurnstileState, "turnstile"));
  const issues = useLoad(() => loadIssuesData());
  const speed = useLoad(() => loadSpeed(), [], 30_000);
  return { bugs, reqs, backup, ts, issues, speed };
}

export default function Overview() {
  const status = useShared((s) => s.status);
  const container = useShared((s) => s.container);
  const statusError = useShared((s) => s.statusError);
  const containerError = useShared((s) => s.containerError);
  const restart = useRestartLeft();
  const { bugs, reqs, backup, ts, issues, speed } = useOverviewLoads();

  useEffect(() => { void refreshStatus(); }, []);
  const host = status?.host as HostFacts | undefined;
  useEffect(() => { if (host?.cleanupAt) setCleanupAt(host.cleanupAt); }, [host?.cleanupAt]);

  const players = status?.players ?? [];
  const rates = status?.rates;
  const names = players.slice(0, 4).map((p) => p.name).join(", ") + (players.length > 4 ? ", …" : "");
  const bk = backupTile(backup.data ?? null);
  const wd = watchdogTile(container);
  const al = alertsTile(issues.data ?? null, !!issues.error);
  const sc = turnstileTile(ts.data ?? null);
  const h = hostTiles(status ? host : undefined);
  const sp = speedTile(speed.data ?? null, !!speed.error);
  const lg = lagTile(speed.data ? speed.data.lag ?? null : undefined, !!speed.error);
  const spark = sparkPath(speed.data?.lag?.spark ?? []);
  const count = (n: number | null | undefined, failed: boolean) => (n == null ? (failed ? "?" : "…") : String(n));
  // A tile whose first answer has not come shows a skeleton in place of its value (owner s507: never an empty card).
  const sk = (wait: boolean, v: ReactNode): ReactNode => (wait ? <Skeleton lines={1} /> : v);
  // waiting only until the first answer or its error ("Game server not answering" shows on the top bar's chips)
  const noStatus = !status && !statusError;
  const waitBug = bugs.first, waitReq = reqs.first;

  return (
    <Page title="Overview">
      <Tiles>
        <Tile label="Online" help={help.online} value={sk(noStatus, String(players.length))} sub={status ? names : ""} onOpen={() => go("/players/online")} />
        <Tile label="Rates" help={help.rates} value={sk(noStatus, rates ? `×${rates.expMultiplier} / ×${rates.cashMultiplier}` : "?")}
          sub={rates?.bannerLabel ? `“${rates.bannerLabel}”` : "experience / coins"} onOpen={() => go("/game/live-ops/rates")} />
        <Tile label="Restart" help={help.restart} value={restart ? fmtSecs(restart.left) : "None"} sub={restart?.reset ? "until the world reset" : "until a planned restart or stop"} />
        <Tile label="Open Bug Reports" help={help.bugs} value={sk(waitBug, count(bugs.data, !!bugs.error))} sub="sent from the game, not closed" onOpen={() => go("/players/reports/bugs")} />
        <Tile label="Player Requests" help={help.requests} value={sk(waitReq, count(reqs.data, !!reqs.error))} sub="waiting for your reply" onOpen={() => go("/players/reports/requests")} />
        <Tile label="Last Backup" help={help.backup} value={sk(backup.first, bk.value)} sub={bk.sub} tone={bk.tone} onOpen={() => go("/server/backups")} />
        <Tile label="Watchdog" help={help.watchdog} value={sk(!container && !containerError, wd.value)} sub={<Sub v={wd} />} tone={wd.tone} />
        <Tile label="Open Watchdog Alerts" help={help.alerts} value={sk(issues.first, al.value)} sub={<Sub v={al} />} tone={al.tone}
          onOpen={al.value === "Not set up" ? () => go("/server/settings/integrations") : undefined} />
        <Tile label="Security Check" help={help.securityCheck} value={sk(ts.first, sc.value)} sub={sc.sub} tone={sc.tone} />
        <Tile label="Running for" help={help.runningFor} value={sk(noStatus, h.up.value)} sub={h.up.sub} />
        <Tile label="Last Nightly Cleanup" help={help.cleanup} value={sk(noStatus, h.cleanup.value)} sub={h.cleanup.sub} />
        <Tile label="Game Speed" help={help.gameSpeed} value={sk(speed.first, sp.value)} sub={sp.sub} tone={sp.tone} onOpen={() => go("/server/performance")} />
        <Tile label="Connection Lag" help={help.lag} value={sk(speed.first, lg.value)} tone={lg.tone} onOpen={() => go("/players/online")}
          sub={<>{lg.sub}{spark && <svg className="spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><path d={spark} /></svg>}</>} />
        <Tile label="Memory" help={help.memory} value={sk(noStatus, h.mem.value)} sub={h.mem.sub} />
        <Tile label="CPU" help={help.cpu} value={sk(noStatus, h.cpu.value)} sub={h.cpu.sub} tone={h.cpu.tone} />
      </Tiles>
      <Card title="Shortcuts" help={help.shortcuts} about="shortcuts" hint="Common jobs, one button each.">
        <ul className="shortcuts">
          {SHORTCUTS.map((s) => (
            <li key={s.label}><Button onClick={() => go(s.to, s.card)}>{s.label}</Button><span className="muted small">{`Opens ${s.where}`}</span></li>
          ))}
        </ul>
      </Card>
    </Page>
  );
}
