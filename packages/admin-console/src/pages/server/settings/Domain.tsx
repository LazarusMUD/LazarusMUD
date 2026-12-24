// Server › Settings › Domain & Tunnel: who can play (SYS-platform-beta/console-mode-switch), the game domain and the
// Cloudflare tunnel token.
import { useState } from "react";
import { ask, Button, Card, Field, TextInput, toast, type HelpEntry } from "../../../kit";
import { api, errText } from "../../../lib/api";
import { isNum, isStr, opt, shape } from "../../../lib/reply";
import { MODE_RESTART_AGAIN, MODE_RESTART_OWED, internetBlocker, isSettingsData, modeRestartFailedWords, modeState, modeSwitchWords, type GameMode } from "../../../lib/server-settings";
import SettingsGroup from "./SettingsGroup";
import { SettingsTop } from "./PendingBar";
import { setSettingsData, useSettings } from "./pending";
import { RemoteWarning } from "./remoteParts";

export const help = {
  address: {
    guide: "settings-address",
    what: <>
      <p>The game domain is where players open your game. The tunnel token connects this computer to Cloudflare, which puts the game on that domain.</p>
      <p><b><i>Test Connection</i></b> checks the domain in the box, whether it is saved or not. It checks the tunnel as it is running now, so a new token is checked only after the tunnel restarts with it.</p>
      <p>After you save, the restart bar at the bottom of the page asks to restart: a new domain restarts the game server, and a new token restarts the tunnel.</p>
    </>,
    getTitle: "Get the Tunnel Token",
    // Steps, not a click path (s427 cold read: the one-line path read as expert-level).
    get: <ol>
      <li>Sign in to the Cloudflare dashboard. Open Networking, then Tunnels.</li>
      <li>Press Create a tunnel and pick Cloudflared. Name it after your game and save it.</li>
      <li>Cloudflare asks how to install it. Pick Docker, and it shows a command with a long string after <code>--token</code>.</li>
      <li>Copy only that long string. You do not run the command: this server runs the tunnel for you.</li>
      <li>Paste it into Tunnel Token, press Save, then restart from the restart bar.</li>
    </ol>,
    example: <p>Type <code>play.mygame.com</code>, and the console adds <code>https://</code> for you.</p>,
    trouble: <p>If the domain is wrong, sign-up mail links and the web client point to the wrong place.</p>,
  },
  mode: {
    guide: "settings-mode",
    what: <>
      <p>Who Can Play: only you, on this computer, or other people, over the internet. You picked one when you installed, and you can switch it here at any time.</p>
      <p>Just this computer: the game opens at http://localhost and a port. Nothing goes on the internet.</p>
      <p>The internet: players open the game at your domain. Cloudflare carries it there through the tunnel.</p>
      <p>Switching between them restarts the game server, the web proxy and the tunnel at once. Anyone playing is cut off and can sign in again after.</p>
      <p>Running the installer again keeps the choice you made here.</p>
    </>,
    blankTitle: "If Not Set Up",
    blank: <p>For the internet, save the tunnel token on the Domain & Tunnel card first, then type your domain here.</p>,
    trouble: <>
      <p>If the port is in use, pick another one from 1024 to 65535.</p>
      <p>If a switch is saved but its restart fails, the card shows Restart Again. Fix what the error names, then press it.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

const isModeReply = shape({ code: isNum, stderr: opt(isStr) });

/** Who can play: the mode, one switch to the other one, and the restart it needs. */
function ModeCard({ mode }: { mode: GameMode }) {
  const local = mode.mode === "local";
  const [port, setPort] = useState("8080");
  const [domain, setDomain] = useState(() => mode.domain.replace(/^https:\/\//, ""));
  const [busy, setBusy] = useState(false);
  const blocker = local ? internetBlocker(mode, domain) : null;
  const target = local ? `https://${(domain.trim() || mode.domain).replace(/^https:\/\//, "").replace(/\/+$/, "")}` : port.trim() || "8080";
  const label = local ? "Put the Game Online" : "Switch to This Computer Only";
  const run = async () => {
    if (!await ask(modeSwitchWords(local ? "internet" : "local", target), { yes: label })) return;
    setBusy(true);
    try {
      const body = local ? { to: "internet", domain: domain.trim() } : { to: "local", port: port.trim() };
      const r = await api(isModeReply, "/api/settings/mode", body);
      try { setSettingsData(await api(isSettingsData, "/api/settings")); } catch { /* the next read shows it */ }
      toast(r.code === 0 ? (local ? `The game is on the internet, at ${target}.` : `The game is only on this computer, at http://localhost:${target}.`)
        : modeRestartFailedWords(r.stderr), r.code !== 0);
    } catch (e) { toast(errText(e), true); }
    setBusy(false);
  };
  // The switch is saved; only its restart is run again (the web proxy is not on the restart bar).
  const again = async () => {
    setBusy(true);
    try {
      const r = await api(isModeReply, "/api/settings/mode/restart", {});
      try { setSettingsData(await api(isSettingsData, "/api/settings")); } catch { /* the next read shows it */ }
      toast(r.code === 0 ? `The restart finished. ${modeState(mode)}` : modeRestartFailedWords(r.stderr, true), r.code !== 0);
    } catch (e) { toast(errText(e), true); }
    setBusy(false);
  };
  return (
    <Card title="Who Can Play" help={help.mode} about="who can play" id="mode-card" hint="Just this computer, or other people over the internet.">
      <p className="small muted" data-testid="mode-state">{modeState(mode)}</p>
      {mode.restartOwed && <>
        <p className="small" role="alert" data-testid="mode-restart-owed">{MODE_RESTART_OWED}</p>
        <div className="actions"><Button disabled={busy} onClick={() => void again()}>{MODE_RESTART_AGAIN}</Button></div>
      </>}
      {local
        ? <Field label="Game Domain" htmlFor="mode-domain" hint="Where players will open the game, like play.mygame.com.">
          <div className="actions"><span className="muted">https://</span>
            <TextInput id="mode-domain" value={domain} autoComplete="off" spellCheck={false} placeholder="play.mygame.com" onChange={(e) => setDomain(e.target.value)} /></div>
        </Field>
        : <Field label="Port on This Computer" htmlFor="mode-port" hint="You open the game at http://localhost: followed by this number. Keep 8080 unless another program uses it.">
          <TextInput id="mode-port" value={port} inputMode="numeric" autoComplete="off" placeholder="8080" onChange={(e) => setPort(e.target.value)} />
        </Field>}
      {blocker && <p className="small" data-testid="mode-blocker">{blocker}</p>}
      <div className="actions"><Button disabled={busy || !!blocker} onClick={() => void run()}>{label}</Button></div>
    </Card>
  );
}

export default function Domain() {
  const { data } = useSettings();
  return (
    <>
      <SettingsTop />
      {data?.gameMode && <ModeCard key={data.gameMode.mode} mode={data.gameMode} />}
      <SettingsGroup id="address" title="Domain & Tunnel" help={help.address} about="domain & tunnel" hint={<>Test Connection checks the domain in the box, saved or not.<RemoteWarning data={data} /></>} />
    </>
  );
}
