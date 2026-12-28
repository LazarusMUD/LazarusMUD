// Server > Devices & alerts (old System tab "Phones" card, SYS-platform-beta/console-pwa-push): pairing, alert devices
// and switches; the routes are platform/consolePush.ts. Uses the service worker and Web Push.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "../../lib/api";
import { arrOf, isBool, isObj, isStr, opt, optNul, shape, type Guard } from "../../lib/reply";
import { pollWhileShown, type Poll } from "../../lib/poll";
import { b64ToBytes, deviceHint, pairCode, phoneTestText, phoneWhen } from "../../lib/server-devices";
import { ask, Button, Card, Page, Sub, toast, type HelpEntry } from "../../kit";
import { OutageEmails } from "./OutageEmails";


export const help = {
  phones: {
    guide: "phone",
    what: <>
      <p>Devices are phones and other browsers that open this console through remote access. Each can also get an alert when something needs you.</p>
      <p>The device buttons and alert switches show only once remote access is on. Each kind of alert has its own switch.</p>
      <p>Game server alerts come from the watchdog. They still arrive while the console is down, as long as the computer is on. They also cover any error the game server writes, such as a failed backup.</p>
      <p>Every other alert comes from the console, so while the console is down, those wait until it is back.</p>
      <p>If remote access is not set up, set it up on Server › Settings › Remote Access first.</p>
    </>,
    get: <p>Open the console's address on the device. Cloudflare asks for your email first, then the device shows a code, and you approve that code here.</p>,
    trouble: <p>These buttons appear once remote access is on and a device is listed. If you lose a phone, press <b><i>Sign Out</i></b> or <b><i>Remove</i></b> next to it: either one stops it opening the console.</p>,
  },
} satisfies Record<string, HelpEntry>;

/** engine platform/consolePush.ts status() (phoneUrl is null when remote access is off). */
interface PushState {
  phoneUrl?: string | null;
  vapidPublicKey: string;
  pairing: { code: string; label: string }[];
  signIns?: { id: string; label: string; addedAt: string }[];
  devices: { id: string; label: string; addedAt: string; lastError?: string; lastOkAt?: string }[];
  events: { key: string; label: string; on: boolean }[];
}
const isPushState: Guard<PushState> = shape({
  phoneUrl: optNul(isStr), vapidPublicKey: isStr, pairing: arrOf(shape({ code: isStr, label: isStr })),
  signIns: opt(arrOf(shape({ id: isStr, label: isStr, addedAt: isStr }))),
  devices: arrOf(shape({ id: isStr, label: isStr, addedAt: isStr, lastError: opt(isStr), lastOkAt: opt(isStr) })),
  events: arrOf(shape({ key: isStr, label: isStr, on: isBool })),
});

const nav = typeof navigator === "undefined" ? undefined : navigator;
const ios = !!nav && (/iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1));
const standalone = () => (nav as unknown as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;

export default function Devices() {
  const [st, setSt] = useState<PushState | null>(null);
  const [err, setErr] = useState<string>();
  const [out, setOut] = useState<{ text: string; bad: boolean }>({ text: "", bad: false });
  const poll = useRef<Poll | undefined>(undefined);
  const alive = useRef(true);
  const say = (text: string, bad = false) => setOut({ text, bad });
  const dev = deviceHint({
    ios, standalone: !!nav && standalone(),
    canPush: !!nav && "serviceWorker" in nav && "PushManager" in window && window.isSecureContext,
  });

  const load = useCallback(async (): Promise<number> => {
    let waiting = 0;
    try {
      const r = await api(isPushState, "/api/push");
      if (!alive.current) return 0;
      setSt(r); setErr(undefined);
      waiting = (r.pairing ?? []).length;
    } catch (e) { if (alive.current) setErr(`Could not read the device list. ${errText(e)}`); }
    // a code waiting is polled every 3 seconds, an idle card every 15, only while the page shows and at once when it shows
    // again (pollWhileShown)
    return waiting ? 3000 : 15000;
  }, []);
  useEffect(() => {
    alive.current = true;
    const p = pollWhileShown(load);
    poll.current = p;
    return () => { alive.current = false; p.stop(); };
  }, [load]);

  const call = async (path: string, body: unknown, okText?: (r: Record<string, unknown>) => string) => {
    try {
      const r = await api(isObj, path, body);
      if (okText) say(okText(r));
      if (isPushState(r)) setSt(r); else await poll.current?.now();
      return r;
    } catch (e) { say(errText(e), true); toast(errText(e), true); return null; }
  };
  const testText = (r: Record<string, unknown>) => phoneTestText(r as { sent?: number; failed?: number; gone?: number });

  const enable = async () => {
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      if ((await Notification.requestPermission()) !== "granted") { say("This browser blocks alerts for this page. Allow them in its settings, then try again.", true); return; }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(st?.vapidPublicKey ?? "") as BufferSource });
      const r = await api(isPushState, "/api/push/subscribe", { subscription: sub.toJSON() });
      say("This device now gets alerts. Press Send Test Alert to check.");
      setSt(r);
    } catch (e) { say(`Could not turn on alerts here. ${errText(e)}`, true); }
  };

  return (
    <Page title="Devices & Alerts" hint="Devices that can open this console, and the alerts they get.">
      <Card loading={!st && !err} title="Devices" help={help.phones} about="devices" id="phones-card" hint="Approves the devices that open this console, and picks which get alerts.">
        {err && <p className="small bad">{err}</p>}
        <p>
          {st?.phoneUrl
            ? <>Open it on your phone at <a href={st.phoneUrl} target="_blank" rel="noopener">{st.phoneUrl}</a>.</>
            : st ? <>Remote Access is not set up yet. Set it up on Server › Settings › Remote Access. <a href="/guide/#phone-setup" target="_blank" rel="noopener">Guide: setting up remote access</a>.</> : null}
        </p>
        <div>
          {(st?.pairing ?? []).map((p) => (
            <div className="row" key={p.code}>
              <span>{`Code ${pairCode(p.code)} from ${p.label}`}</span>
              <Button kind="primary" onClick={() => void call("/api/pair/approve", { code: p.code }, () => "Device approved. It can open the console now.")}>Approve</Button>
              <Button onClick={() => void call("/api/pair/deny", { code: p.code }, () => "Sign-in denied.")}>Deny</Button>
            </div>
          ))}
        </div>
        <Sub>Signed-in Devices</Sub>
        <p className="small muted">Devices that can open this console. Sign one out to stop it.</p>
        {(st?.signIns ?? []).length
          ? st!.signIns!.map((s) => (
            <div className="row" key={s.id}>
              <span>{`${s.label}. Signed in ${phoneWhen(s.addedAt)}.`}</span>
              <Button kind="danger" onClick={async () => { if (await ask(`Sign Out ${s.label}? It can no longer open the console, and it stops getting alerts.`, { yes: "Sign Out" })) void call("/api/pair/signout", { id: s.id }, () => "Device signed out."); }}>Sign Out</Button>
            </div>))
          : st && <p className="muted">No device is signed in.</p>}
        <Sub>This Device</Sub>
        {dev.hint && <p className="small muted">{dev.hint}</p>}
        {dev.canEnable && <div className="row"><Button kind="primary" onClick={() => void enable()}>Get Alerts on This Device</Button></div>}
        <Sub>Devices Getting Alerts</Sub>
        <p className="small muted">Devices that get a push alert when something needs you. A device joins this list once you press Get Alerts on This Device on it.</p>
        {st?.devices?.length
          ? (st.devices ?? []).map((d) => (
            <div className="row" key={d.id}>
              <span>
                {`${d.label}. Added ${phoneWhen(d.addedAt)}. `}
                {d.lastError ? <span className="bad">{`The last alert failed: ${d.lastError}`}</span> : d.lastOkAt ? `Last alert sent ${phoneWhen(d.lastOkAt)}.` : "No alert sent yet."}
              </span>
              <Button onClick={() => void call("/api/push/test", { id: d.id }, testText)}>Send Test Alert</Button>
              <Button kind="danger" onClick={async () => { if (await ask(`Remove ${d.label}? It stops getting alerts and is signed out of the console.`, { yes: "Remove" })) void call("/api/push/remove", { id: d.id }, () => "Device removed."); }}>Remove</Button>
            </div>))
          : st && <p className="muted">No device gets alerts yet.</p>}
        <div className="row"><Button disabled={!st?.devices?.length} onClick={() => void call("/api/push/test", {}, testText)}>Send Test Alert to All</Button></div>
        {(st?.events ?? []).length > 0 && <Sub>Alerts</Sub>}
        {(st?.events ?? []).map((ev) => (
          <div className="row" key={ev.key}>
            <label><input type="checkbox" checked={ev.on} onChange={(e) => void call("/api/push/events", { key: ev.key, on: e.target.checked })} /> {ev.label}</label>
          </div>
        ))}
        {out.text && <p className={`small${out.bad ? " bad" : ""}`}>{out.text}</p>}
      </Card>
      <OutageEmails />
    </Page>
  );
}
