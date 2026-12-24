// Server › Devices & Alerts › Outage Emails (SYS-platform-beta/outage-notices, owner s439): Cloudflare's own Tunnel
// Health Alert emails the host when the tunnel drops (the computer, its internet or cloudflared is down). No code, no
// new secret. The console can only guide the setup and remember that the host did it; a crashed game server on a
// running computer is the watchdog's job.
import { useLoad } from "../../app/useLoad";
import { Card, Skeleton, Toggle, toast, type HelpEntry } from "../../kit";
import { cli, cliAs, errText } from "../../lib/api";
import { isStr, nul, shape } from "../../lib/reply";
import { fmtTime } from "../../lib/format";

export const help = {
  outage: {
    guide: "outage-emails",
    what: <>
      <p>Cloudflare can email you when your game cannot be reached: the computer is off, its internet is down, or the tunnel program stopped. Cloudflare checks from outside, so it still tells you when this computer cannot.</p>
      <p>You set it up once in Cloudflare. The console cannot see your Cloudflare settings, so turn on <b><i>I set this up in Cloudflare</i></b> here as a note to yourself that it is done. The switch then shows when you marked it.</p>
      <p>A game server that crashes while the computer stays on is the watchdog's job, and it restarts the game server.</p>
    </>,
    getTitle: "Where to Start",
    get: <p>Cloudflare dashboard › Notifications › Add › Tunnel Health Alert. The steps on this card name each choice.</p>,
    blankTitle: "If Not Set Up",
    blank: <p>Nobody is told when the computer or its internet goes down. Afterwards, Server › Performance still shows when the game server was not running.</p>,
    trouble: <p>No email when you test it: check the address on the alert in Cloudflare, and your spam folder.</p>,
  },
} satisfies Record<string, HelpEntry>;

export function OutageEmails() {
  const st = useLoad(() => cliAs(shape({ setUpAt: nul(isStr) }), "outage-alerts"));
  const on = !!st.data?.setUpAt;
  const set = async (v: boolean) => {
    try { await cli("outage-alerts", v ? "on" : "off"); await st.reload(); } catch (e) { toast(errText(e), true); }
  };
  return (
    <Card title="Outage Emails" help={help.outage} about="outage emails" id="outage-card"
      hint="Cloudflare emails you when your game cannot be reached. Only for a game on your own domain through Cloudflare.">
      <ol className="steps">
        <li>Sign in at <a href="https://dash.cloudflare.com/" target="_blank" rel="noopener">dash.cloudflare.com</a> with the account that runs your game's tunnel.</li>
        <li>Open <b>Notifications</b> and press <b>Add</b>.</li>
        <li>Pick <b>Tunnel Health Alert</b>. Give it a name, such as <i>Game down</i>.</li>
        <li>Choose your game's tunnel and put in your email address. Save.</li>
      </ol>
      <p className="small muted">Cloudflare then emails you when the tunnel goes down and when it is back.</p>
      {st.error ? <p className="error">{st.error}</p> : st.first ? <Skeleton lines={1} /> : (
        <Toggle checked={on} disabled={!st.data} onChange={(v) => void set(v)}
          label={<>I set this up in Cloudflare{on && st.data?.setUpAt ? <span className="muted small">{` (marked ${fmtTime(st.data.setUpAt)})`}</span> : null}</>} />
      )}
    </Card>
  );
}
