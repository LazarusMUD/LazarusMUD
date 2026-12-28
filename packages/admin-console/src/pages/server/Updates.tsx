// Server > Updates (old System tab: the Game server card and the Updates card).
import { useEffect, useState } from "react";
import { api, cliAs, errText } from "../../lib/api";
import { isBool, isNum, isStr, opt, shape } from "../../lib/reply";
import { runLive } from "../../lib/actions";
import { fmtTime, plural } from "../../lib/format";
import { prepareNote, readyLatest, restartNote, rollbackConfirm, isUpdateView, rollbackOffer, runFailed, updateBusy, type UpdateView } from "../../lib/server-updates";
import { hostRestartLines, isHostRestartView } from "../../lib/server-hostrestart";
import { refreshContainer, refreshStatus, useShared } from "../../lib/store";
import { connectionServerState, gameServerState, mapBuildRoomState, mapDataState } from "../../lib/server-gameserver";
import type { MapBuildView, MapDataView } from "../../lib/types";
import { ask, ActionButton, Button, Card, Field, Icon, NumberInput, Page, StepList, Toggle, toast, type HelpEntry } from "../../kit";

export const help = {
  gameServer: {
    guide: "game-server",
    what: <>
      <p><b><i>Stop Game Server</i></b> takes the game down until you press <b><i>Start Game Server</i></b>. Use it for a long fix by hand. To restart while people play, use Restart on Game › Live Ops.</p>
      <p>Usually only one of the two buttons shows: Stop while the game server runs, Start while it is stopped. If the connection server is stopped, Start shows as well, so you may see both.</p>
      <p>The connection server is a separate program that holds every player's connection. Because of it, a restart of the game server drops no one: players see "restarting" and carry on. Stop Game Server leaves the connection server running, so while the game server is stopped, anyone who opens the game reads that the server is stopped. If the connection server is ever stopped, no one can connect. Press <b><i>Start Game Server</i></b> to bring it back.</p>
      <p>The stop counts down first: players are told at once, then at 10, 5, and 1 minute left. With 0 minutes it stops at once, with no countdown, and players only read that the server is shutting down now.</p>
      <p>When the countdown ends, the server saves every player and disconnects them.</p>
      <p><b><i>Cancel the Stop</i></b> calls off a stop during its countdown. The Restart card on Game › Live Ops shows the same countdown with the same button.</p>
      <p>After a start, the game server builds the map data (the map players see, and what Travel uses) before it lets players in. Players wait on the restart screen until it is built. After an update this can take up to a minute, or longer on a small computer, and this card shows how far the build has got. A plain restart reuses the last build and opens at once.</p>
      <p>If the build fails, makes no progress for 5 minutes, or takes more than 30 minutes, the game opens anyway. Until the map data is built, players see no map and can't use Travel. This card shows a red warning while the game server keeps trying.</p>
      <p>The watchdog checks the game server every minute and restarts it if it stops answering. It pauses while the game server is stopped, so it sends no alerts and no uptime pings.</p>
    </>,
    trouble: <p>healthchecks.io emails you about 10 minutes into a stop, so for a long stop, pause the check on healthchecks.io first.</p>,
  },
  updates: {
    guide: "update",
    what: <>
      <p>A new release shows here once its files are on this computer. The console looks for one every 30 minutes, and your devices get an alert when one is ready.</p>
      <p>The update backs up the players first, then warns them and closes the game after the minutes you pick, as Close the Game on Game › Live Ops does.</p>
      <p>It puts in the new version and checks that it starts, with nobody inside, and then it opens the game.</p>
      <p>When a new release is ready, the console prepares it while the game keeps running: it loads the new game-server version and builds its map data. The switch then takes only seconds when you update. Preparing never closes the game; only the update does. If you turn <b><i>Prepare Updates in the Background</i></b> off, nothing is prepared, and the update builds the map data during the switch instead.</p>
      <p>A release that changes only the web page needs no restart, and players see it when they reload.</p>
      <p><b><i>Go Back</i></b> shows after an update, while the old version is still kept. It puts the old version back with the same warning and close as an update.</p>
      <p>What Go Back does to saved data depends on what the update changed. The confirm says which case applies:</p>
      <ul>
        <li>The update did not change how player data is saved: the players keep their progress.</li>
        <li>The update changed how player data is saved, so the old version cannot read it: the players are put back as they were before the update. Play since then is lost.</li>
        <li>The update changed only how the world is saved: the players keep their progress. The world is put back as it was before the update, so world edits published since then are lost.</li>
      </ul>
    </>,
    trouble: <p>If the new version does not start, the old one comes back by itself, with the players as they were. If the update or Go Back stops partway, the game stays closed and this card says why.</p>,
  },
  hostRestart: {
    guide: "host-restart",
    what: <>
      <p>Some system updates (a new Linux kernel, the C library) take effect only after the computer restarts. On a Linux host set up for it, the computer restarts itself once a week at the time you set, and only when the system says a restart is needed.</p>
      <p>Players get the same countdown as an update: the game saves everyone and closes, the computer restarts, and the game opens again once it is back, a few minutes later. A game you had closed yourself stays closed.</p>
      <p>The restart never starts during an update, a restore, the off-site backup copy, or the nightly cleanup. If one of those is running, the restart waits for it, for up to two hours after the set time. If it is still running then, the restart waits until the same time next week.</p>
      <p>Set the day, the time, and the length of the countdown in <b><i>Game Options › Restarts for System Updates</i></b>. Off means it never restarts by itself.</p>
    </>,
    trouble: <p>"Not set up" or "not allowed yet": run <code>deploy/linux/install-host-restart.sh</code> once on the host, and it asks for sudo to allow this one command. If the game does not come back after a restart, this card says so: check the Game Server card above.</p>,
  },
} satisfies Record<string, HelpEntry>;


/** The state line of the Updates card. */
export function updateState(v: UpdateView): string {
  const run = v.run;
  const busy = updateBusy(v);
  const c = v.check;
  let state: string;
  if (busy) state = run!.kind?.startsWith("rollback") ? `Going back from ${run!.from} to ${run!.tag}.` : `Updating from ${run!.from} to ${run!.tag}.`;
  else if (!c) state = "Not checked yet.";
  else if (!c.ok) state = (c.problems || []).join(" ");
  else if (!c.latest) state = `Up to date. This is ${c.current || "an unknown version"}.`;
  else if (!c.latest.ready) state = `${c.latest.tag} is on its way. ${c.latest.missing.join(" ")}`;
  else state = `${c.latest.tag} is ready. This is ${c.current}. ${restartNote(c.latest)}`;
  if (c && c.ok && c.problems && c.problems.length && !busy) state += ` ${c.problems.join(" ")}`;
  return state;
}

/** The Updates card on a server the console cannot update (not installed from a release: no image tag or update script). */
export const NOT_SET_UP = "This server was not installed from a release, so the console cannot update it. Update it by hand.";

function GameServer() {
  const c = useShared((s) => s.container);
  const [min, setMin] = useState("5");
  const state = gameServerState(c);
  const edgeState = connectionServerState(c);
  const host = useShared((s) => s.status?.host) as { mapData?: MapDataView; mapBuild?: MapBuildView } | undefined;
  const mapData = c?.running ? mapDataState(host?.mapData) : null;
  const mapRoom = c?.running ? mapBuildRoomState(host?.mapBuild) : null;
  return (
    <Card loading={!c} title="Game Server" help={help.gameServer} about="game server" hint="Stops the game server for a long fix, and starts it again.">
      {state && <p className="small muted">{state}</p>}
      {edgeState && <p className="small muted">{edgeState}</p>}
      {mapData && <p className={mapData.bad ? "small bad" : "small muted"}>{mapData.text}</p>}
      {mapRoom && <p className="small bad">{mapRoom}</p>}
      {/* Only the button that fits the state shows (s427 cold read): Stop while running, Start while stopped. */}
      {c?.running && !c.pendingStopAt && <Field label="Stop in" htmlFor="gs-min" hint="Whole minutes, up to 1440. 0 stops at once, with no countdown.">
        <NumberInput id="gs-min" min={0} max={1440} /* cap: input restart delay, up to a day */ placeholder="5" after="minutes" value={min} onChange={(e) => setMin(e.target.value)} />
      </Field>}
      <div className="row">
        {c?.running && !c.pendingStopAt && <ActionButton kind="danger" run={async () => {
          const raw = min.trim() || "0";
          if (!/^\d+$/.test(raw) || Number(raw) > 1440) { toast("Enter whole minutes from 0 to 1440.", true); return; }
          const minutes = Number(raw);
          const when = minutes ? `in ${plural(minutes, "minute")}. Players get a notice now and at 10, 5, and 1 minutes left. Then everyone is saved and disconnected.` : "now. Everyone is saved and disconnected at once, with no countdown.";
          if (!await ask(`Stop the game server ${when} It stays down until you press Start Game Server.\n\nThe watchdog pauses too, so it sends no alerts and no uptime pings. healthchecks.io will email you in about 10 minutes. For a long stop, pause the check on healthchecks.io first.`, { yes: "Stop Game Server" })) return;
          const r = await api(shape({ code: isNum, stdout: opt(isStr), stderr: opt(isStr) }), "/api/container/stop", { minutes }).catch((e) => ({ code: 1, stderr: errText(e), stdout: "" }));
          toast(r.code !== 0 ? `Could not stop the game server. ${r.stderr || r.stdout}` : minutes ? `The game server stops in ${plural(minutes, "minute")}. Press Cancel the Stop to call it off.` : "Game server stopping now. The watchdog is paused until you press Start Game Server.", r.code !== 0);
          void refreshContainer();
          if (!minutes) setTimeout(() => void refreshContainer(), 4000); // a stop now ends a few seconds later (F43)
          void refreshStatus();
        }}>Stop Game Server</ActionButton>}
        {c?.pendingStopAt && <ActionButton run={async (say) => { await runLive("Cancel Stop", ["restart", "cancel"], say); void refreshContainer(); void refreshStatus(); }}>Cancel the Stop</ActionButton>}
        {c?.exists && (!c.running || c.edge?.running === false) && <ActionButton run={async () => {
          const r = await api(shape({ code: isNum, stderr: opt(isStr) }), "/api/container/start", {}).catch((e) => ({ code: 1, stderr: errText(e) }));
          toast(r.code === 0 ? "Game server starting. The watchdog resumes on its next pass." : `Could not start the game server. ${r.stderr}`, r.code !== 0);
          setTimeout(() => void refreshContainer(), 2000);
        }}>Start Game Server</ActionButton>}
      </div>
    </Card>
  );
}

/** the console's own switch for preparing updates behind the scenes: (CLI prepare-updates), on unless turned off. */
function PrepareSwitch() {
  const [on, setOn] = useState<boolean>();
  useEffect(() => { void cliAs(shape({ on: isBool }), "prepare-updates").then((r) => setOn(r.on), () => undefined); }, []);
  const set = async (v: boolean) => {
    try { const r = await cliAs(shape({ on: isBool }), "prepare-updates", v ? "on" : "off"); setOn(r.on); } catch (e) { toast(errText(e), true); }
  };
  if (on === undefined) return null;
  return (
    <>
      <Toggle checked={on} onChange={(v) => void set(v)} label="Prepare Updates in the Background" />
      <p className="small muted">Loads a new version and builds its map data while the game runs, so the switch takes seconds. Preparing never closes the game.</p>
    </>
  );
}

function UpdatesCard() {
  const live = useShared((s) => s.update) as UpdateView | undefined;
  const [v, setV] = useState<UpdateView | null>(null);
  const [state, setState] = useState<string>();
  const [fail, setFail] = useState<string>(); // a load or Check Now that failed: shown as an error, never muted
  const [min, setMin] = useState("5");
  const load = async () => { try { setV(await api(isUpdateView, "/api/update")); setFail(undefined); } catch (e) { setFail(errText(e)); } };
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (live !== undefined) { setV(live); setFail(undefined); } }, [live]);
  if (!v || !v.configured) {
    return (
      <Card loading={!v && !fail} title="Updates" help={help.updates} about="updates" hint="Puts in a new version of the game.">
        {fail ? <p className="bad small" role="alert">{fail}</p>
          : <p className="small muted">{NOT_SET_UP} <a href="/guide/#update" target="_blank" rel="noopener">Guide: updating by hand</a>.</p>}
      </Card>
    );
  }
  const run = v.run;
  const busy = updateBusy(v);
  const latest = readyLatest(v);
  const engine = !!latest && latest.kind !== "client";
  const back = rollbackOffer(v);
  let out = "";
  if (run && run.interrupted) out = `The update to ${run.tag} stopped partway, because its process ended. Check the game server on the card above. The guide's Rolling back section has the steps.`;
  else if (run && !busy) out = run.message;
  const notes = !busy && latest ? latest.notes : "";
  const prep = !busy && engine ? prepareNote(v) : null;
  const checkBad = !busy && !state && !!v.check && !v.check.ok; // the check found problems: an error line, not a status line
  return (
    <Card title="Updates" help={help.updates} about="updates" id="up-card" hint="Puts in a new version of the game.">
      {fail && <p className="bad small" role="alert">{fail}</p>}
      {checkBad ? <p className="bad small" role="alert">{updateState(v)}</p> : <p className="small muted">{state ?? updateState(v)}</p>}
      {prep && <p className={prep.bad ? "bad small" : "small muted"} role={prep.bad ? "alert" : undefined}>{prep.text}</p>}
      {notes && <pre className="small">{notes}</pre>}
      {!busy && (engine || back?.engine) && (
        <Field label="Close in" htmlFor="up-min" hint="Players are warned, then the game closes after this many minutes. 0 closes it at once.">
          <NumberInput id="up-min" min={0} max={1440} /* cap: input restart delay, up to a day */ placeholder="5" after="minutes" value={min} onChange={(e) => setMin(e.target.value)} />
        </Field>
      )}
      <div className="row">
        <ActionButton disabled={busy} run={async () => {
          setState("Checking…"); setFail(undefined);
          try { setV(await api(isUpdateView, "/api/update/check", {})); } catch (e) { setFail(errText(e)); }
          setState(undefined);
        }}>Check Now</ActionButton>
        {!busy && latest && (
          <Button onClick={async () => {
            const minutes = Number(min);
            if (engine && !(Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440)) { toast("Enter whole minutes from 0 to 1440.", true); return; }
            const msg = engine
              ? `Update to ${latest.tag}?\n\nThe players are backed up first. ${minutes ? `Players are warned, and the game closes in ${minutes} minutes.` : "The game closes now, with no warning."} It opens again once the new version answers, and the console restarts at the end.\n\nIf the new version does not start, the old one comes back by itself.`
              : `Update the web page to ${latest.tag}?\n\nThe game keeps running, and players see the new page when they reload.`;
            if (!await ask(msg, { yes: "Update" })) return;
            try {
              const r = await api(shape({ ok: isBool, message: isStr }), "/api/update/apply", { tag: latest.tag, minutes: engine ? minutes : 0 });
              toast(r.message, !r.ok);
              await load();
            } catch (e) { toast(errText(e), true); }
          }}>{`Update to ${latest.tag}`}</Button>
        )}
        {back && (
          <Button kind="warn" onClick={async () => {
            const minutes = Number(min);
            if (back.engine && !(Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440)) { toast("Enter whole minutes from 0 to 1440.", true); return; }
            if (!await ask(rollbackConfirm(back, minutes), { yes: "Go Back" })) return;
            try {
              const r = await api(shape({ ok: isBool, message: isStr }), "/api/update/rollback", { minutes: back.engine ? minutes : 0, expect: back.mode });
              toast(r.message, !r.ok);
              await load();
            } catch (e) { toast(errText(e), true); }
          }}><Icon name="warn" size={14} /> {`Go Back to ${back.to}`}</Button>
        )}
      </div>
      <PrepareSwitch />
      {run && <StepList steps={run.steps} />}
      {out && (runFailed(run) ? <p className="bad small" role="alert">{out}</p> : <p className="small">{out}</p>)}
    </Card>
  );
}

/** SYS-platform-beta/host-maintenance-restart: the weekly restart for system updates (deploy/host-restart.mjs). */
function HostRestartCard() {
  const live = useShared((s) => s.update) as UpdateView | undefined;
  const [v, setV] = useState<UpdateView | null>(null);
  useEffect(() => { void api(isUpdateView, "/api/update").then(setV, () => undefined); }, []);
  useEffect(() => { if (live !== undefined) setV(live); }, [live]);
  if (!v || !v.configured) return null;
  const rec = isHostRestartView(v.hostRestart) ? v.hostRestart : null;
  return (
    <Card title="Restarts for System Updates" id="host-restart-card" help={help.hostRestart} about="restarts for system updates" hint="Restarts the computer for system updates, at a time you set.">
      {hostRestartLines(rec).map((l, i) => <p key={i} className={l.bad ? "bad small" : "small muted"} role={l.bad ? "alert" : undefined}>{l.text}</p>)}
      {rec?.steps && (rec.status === "running" || rec.status === "rebooting") && <StepList steps={rec.steps} />}
      <p className="small"><a href="#/game/options">Change the weekly time in Game Options</a></p>
    </Card>
  );
}

export default function Updates() {
  return (
    <Page title="Updates" hint="Put in a new version, or stop the game server for a long fix.">
      <GameServer />
      <UpdatesCard />
      <HostRestartCard />
    </Page>
  );
}
