// Server > Add-ons (SYS-platform-beta/addon-host-core H2, ADR-0042 rule 9): install a signed add-on from a file, turn it
// on or off, go back to the version before an update, remove it, and the keys this server trusts. Every change takes
// effect when the console restarts (engine addons/consoleAddons.ts); the page offers the restart. H2b: an add-on's own
// settings, saved at once (it reads them on use).
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "../../lib/api";
import { isSettingsData } from "../../lib/server-settings";
import { consoleRestarted, draftOf, fileBase64, installConfirm, isAddonsState, isEditor, isInspected, isMessage, isOn, restartLine, restartWaits, settingsChanges, stateLine, switchLine, type AddonRow, type AddonsState, type AddonsSwitch, type Inspected, type SettingsDraft } from "../../lib/server-addons";
import { ask, ActionButton, Button, Card, Field, NumberInput, Page, TextInput, Toggle, toast, type HelpEntry } from "../../kit";
import RemoteBuilders from "./RemoteBuilders";

export const help = {
  use: {
    guide: "add-ons-off",
    what: <>
      <p>One switch for all add-ons. Turn it off and no add-on runs. The console and the game keep working without them.</p>
      <p>Your add-ons, their data and their settings are kept, so when you turn it back on each one runs as it did before.</p>
      <p>The change takes effect when the console restarts. Press <b><i>Restart Console</i></b> when you are ready: the game keeps running.</p>
    </>,
    trouble: <p>If an add-on makes the console misbehave, turn this off, restart the console, and see if the trouble goes away.</p>,
  },
  addons: {
    guide: "add-ons",
    what: <>
      <p>An add-on is a tool that adds to your server. Each one shows here with its version and whether it runs.</p>
      <p><b><i>On</i></b> turns it on or off. <b><i>Go Back</i></b> puts back the version you had before its last update. <b><i>Remove</i></b> takes it off this server and keeps its data, so installing it again picks up where it was.</p>
      <p>Each change takes effect when the console restarts. Press <b><i>Restart Console</i></b> when you are ready: the game keeps running.</p>
      <p>Some add-ons have settings under their name. <b><i>Save Settings</i></b> applies them at once, with no restart. An empty box goes back to the add-on's own value.</p>
      <p>Under its name, the Content editor add-on also has the Remote Builders settings, which let builders open the editor from their own browsers. Those settings take effect only after you press <b><i>Save</i></b> and restart the console.</p>
    </>,
    blank: <p>The page lists nothing and installs nothing. The game and the console run as usual.</p>,
    blankTitle: "If Off",
    trouble: <>
      <p>An add-on that says Cannot start was held back, and the line says why.</p>
      <p>Made for another version of the server: install a newer version of it, or update the server on Server › Updates.</p>
      <p>Its files are not the ones that were signed, or its signed package is not here: install it again from its file, and its data and settings are kept.</p>
      <p>Signed by a key this server does not trust: add the maker's key under Trusted Keys only if you trust them, then restart the console.</p>
    </>,
  },
  install: {
    guide: "add-on-install",
    what: <>
      <p>Pick an add-on file, which ends in .lzaddon. The console checks who signed it and that it fits this server, then shows what it may do before you say yes.</p>
      <p>A new add-on is installed turned off, so it runs only once you turn it on. Installing a newer version of an add-on you have updates it. The version you had is kept, so you can go back to it.</p>
    </>,
    trouble: <p>Signed by a key this server does not trust means the file was not signed by LazarusMUD's own key or by a key you added. Add the maker's key under Trusted Keys only if you trust them.</p>,
  },
  keys: {
    guide: "add-on-keys",
    what: <>
      <p>The server installs only add-ons signed by a key on this list. LazarusMUD's own add-on key is always on it.</p>
      <p><b><i>Add Key</i></b> trusts another maker. Paste their key line: who they are, then the key. <b><i>Remove</i></b> takes a key you added off the list, and add-ons it signed stop when the console restarts.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

type Ready = Exclude<AddonsState, { configured: false }>;

function AddonSettings({ a, reload }: { a: AddonRow; reload: () => Promise<void> }) {
  const [draft, setDraft] = useState<SettingsDraft>(() => draftOf(a.settings));
  useEffect(() => setDraft(draftOf(a.settings)), [a.settings]);
  const change = settingsChanges(a.settings, draft);
  const dirty = "bad" in change || Object.keys(change.values).length > 0;
  const set = (key: string, v: string | boolean) => setDraft((d) => ({ ...d, [key]: v }));
  const save = async () => {
    if ("bad" in change) return toast(change.bad, true);
    try {
      toast((await api(isMessage, "/api/addons/settings", { name: a.name, values: change.values })).message);
    } catch (e) { toast(errText(e), true); }
    await reload();
  };
  return (
    <div className="addon-settings">
      <p className="small muted">Save Settings applies these at once, with no restart.</p>
      {a.settings.map((r) => {
        const id = `addon-${a.name}-${r.key}`;
        if (r.type === "switch") return <Toggle key={r.key} label={r.label} checked={draft[r.key] === true} onChange={(v) => set(r.key, v)} />;
        if (r.type === "secret") return (
          <Field key={r.key} label={r.label} htmlFor={id} hint={r.set ? "Saved. Paste a new one to replace it." : "Not set yet."}>
            <TextInput id={id} type="password" autoComplete="off" value={String(draft[r.key] ?? "")} placeholder="" onChange={(e) => set(r.key, e.target.value)} />
          </Field>
        );
        const ex = r.default === null ? "" : String(r.default);
        return (
          <Field key={r.key} label={r.label} htmlFor={id}>
            {r.type === "number"
              ? <NumberInput id={id} value={String(draft[r.key] ?? "")} placeholder={ex} onChange={(e) => set(r.key, e.target.value)} />
              : <TextInput id={id} value={String(draft[r.key] ?? "")} placeholder={ex} onChange={(e) => set(r.key, e.target.value)} />}
          </Field>
        );
      })}
      <div className="row">
        <ActionButton disabled={!dirty} run={save}>Save Settings</ActionButton>
      </div>
    </div>
  );
}

function AddonLine({ a, reload, canRestart, restartShown }: { a: AddonRow; reload: () => Promise<void>; canRestart: boolean; restartShown: boolean }) {
  const st = stateLine(a);
  const post = async (path: string, body: unknown) => {
    try {
      const r = await api(isMessage, path, body);
      toast(r.message);
    } catch (e) { toast(errText(e), true); }
    await reload();
  };
  return (
    <li className="addon" id={`addon-${a.name}`}>
      <div className="row">
        <b>{a.title}</b>
        <span className="small muted">{a.version}</span>
        <span className="grow" />
        <Toggle label="On" checked={a.on} onChange={(on) => void post("/api/addons/on", { name: a.name, on })} />
      </div>
      {a.description && <p className="small">{a.description}</p>}
      <p className={st.bad ? "small bad" : "small muted"} role={st.bad ? "alert" : undefined}>{st.text}</p>
      {a.settings.length > 0 && <AddonSettings a={a} reload={reload} />}
      {isEditor(a) && <RemoteBuilders canRestart={canRestart} restart={canRestart && !restartShown ? <RestartButton /> : null} />}
      <div className="row">
        {a.previous && (
          <ActionButton kind="warn" confirm={`Go Back to ${a.title} ${a.previous}?\n\nThe newer version, ${a.version}, is deleted from this server. To use it again, you would install it from its file. The add-on's data is kept. The change takes effect when the console restarts.`} confirmYes="Go Back"
            run={() => post("/api/addons/rollback", { name: a.name })}>{`Go Back to ${a.previous}`}</ActionButton>
        )}
        <ActionButton kind="danger" confirm={`Remove ${a.title}?\n\nIts data is kept, and installing it again picks it up.`} confirmYes="Remove"
          run={() => post("/api/addons/remove", { name: a.name })}>Remove</ActionButton>
        <ActionButton kind="danger" confirm={`Remove ${a.title} and delete its data?\n\nIts data cannot be brought back.`} confirmYes="Delete Data"
          run={() => post("/api/addons/remove", { name: a.name, deleteData: true })}>Remove and Delete Data</ActionButton>
      </div>
    </li>
  );
}

function RestartButton() {
  return (
    <div className="row">
      <ActionButton kind="primary" confirm={"Restart the console now?\n\nThe game keeps running. This page reconnects in a moment."} confirmYes="Restart Console"
        run={async () => {
          try { toast((await api(isMessage, "/api/addons/restart", {})).message); } catch (e) { return toast(errText(e), true); }
          // Either kind of change may be the one that waited: an add-on's, or a saved console setting (Remote Builders).
          const waits = async () => {
            if (restartWaits(await api(isAddonsState, "/api/addons"))) return true;
            const d = await api(isSettingsData, "/api/settings");
            return (d.apply ?? []).includes("console");
          };
          // The whole page reloads, not just this card: the add-ons' links in the menu are read when the console opens.
          if (await consoleRestarted(waits, (ms) => new Promise((r) => setTimeout(r, ms)))) location.reload();
          else toast("The console has not come back yet. Wait a moment, then reload this page.", true);
        }}>Restart Console</ActionButton>
    </div>
  );
}

function SwitchCard({ s, reload }: { s: AddonsSwitch; reload: () => Promise<void> }) {
  const restart = restartLine(s);
  const set = async (on: boolean) => {
    try { toast((await api(isMessage, "/api/addons/enabled", { on })).message); } catch (e) { toast(errText(e), true); }
    await reload();
  };
  return (
    <Card title="Use Add-ons" help={help.use} hint="Turns every add-on on this server on or off.">
      <Toggle label="On" checked={s.on} onChange={(on) => void set(on)} />
      <p className="small muted">{switchLine(s)}</p>
      {restart && <p className="small">{restart}</p>}
      {restart && s.canRestart && <RestartButton />}
    </Card>
  );
}

function AddonsCard({ s, reload }: { s: Ready; reload: () => Promise<void> }) {
  const restart = s.switch?.restartDue ? null : restartLine(s); // one restart covers both: the card above offers it
  const restartShown = s.restartDue || !!s.switch?.restartDue;
  return (
    <Card title="Add-ons" help={help.addons} hint={`Tools installed on this server. The server's version is ${s.core.release}.`}>
      {s.addons.length || s.removed.length ? (
        <ul className="plain-list">
          {s.addons.map((a) => <AddonLine key={a.name} a={a} reload={reload} canRestart={s.canRestart} restartShown={restartShown} />)}
          {s.removed.map((a) => (
            <li key={a.name} className="addon">
              <div className="row"><b>{a.title}</b><span className="small muted">{a.version}</span></div>
              <p className="small muted">Removed. It stops when the console restarts.</p>
            </li>
          ))}
        </ul>
      ) : <p className="small muted">None installed.</p>}
      {restart && <p className="small">{restart}</p>}
      {restart && s.canRestart && <RestartButton />}
    </Card>
  );
}

function InstallCard({ reload }: { reload: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ b64: string; info: Inspected } | null>(null);
  const [fail, setFail] = useState<string>();
  const pick = async (file: File | undefined) => {
    setPicked(null); setFail(undefined);
    if (!file) return;
    try {
      const b64 = await fileBase64(file);
      setPicked({ b64, info: await api(isInspected, "/api/addons/inspect", { package: b64 }) });
    } catch (e) { setFail(errText(e)); }
  };
  const install = async () => {
    if (!picked) return;
    const i = picked.info;
    if (!(await ask(installConfirm(i), { yes: i.update ? "Update" : "Install" }))) return;
    try {
      const r = await api(isMessage, "/api/addons/install", { package: picked.b64, ...(i.signerChanged ? { acceptSigner: i.signer.fingerprint } : {}) });
      toast(r.message);
      setPicked(null);
      if (input.current) input.current.value = "";
      await reload();
      // The card that changed is above this one: bring it into view with the toast.
      requestAnimationFrame(() => document.getElementById(`addon-${i.name}`)?.scrollIntoView({ block: "nearest" }));
      return;
    } catch (e) { toast(errText(e), true); }
    await reload();
  };
  const i = picked?.info;
  return (
    <Card title="Install an Add-on" help={help.install} hint="Installs or updates an add-on from its file.">
      <Field label="Add-on File" htmlFor="addon-file">
        <input id="addon-file" ref={input} type="file" accept=".lzaddon" onChange={(e) => void pick(e.target.files?.[0])} />
      </Field>
      {fail && <p className="bad small" role="alert">{fail}</p>}
      {i && (
        <>
          <p className="small">{i.update ? `${i.title} ${i.version}, an update from ${i.update}.` : `${i.title} ${i.version}.`} Signed by {i.signer.principal}.</p>
          {i.permissions.length > 0 && <ul className="small">{i.permissions.map((p) => <li key={p}>{p}</li>)}</ul>}
          {i.signerChanged && <p className="small bad" role="alert">This version is signed by a different key than the one you have.</p>}
          <div className="row"><Button kind="primary" onClick={() => void install()}>{i.update ? "Update" : "Install"}</Button></div>
        </>
      )}
    </Card>
  );
}

function KeysCard({ s, reload }: { s: Ready; reload: () => Promise<void> }) {
  const [line, setLine] = useState("");
  const post = async (path: string, body: unknown): Promise<boolean> => {
    try {
      toast((await api(isMessage, path, body)).message);
      await reload();
      return true;
    } catch (e) { toast(errText(e), true); return false; }
  };
  return (
    <Card title="Trusted Keys" help={help.keys} hint="Who may sign the add-ons this server installs.">
      <ul className="plain-list">
        {s.keys.map((k) => (
          <li key={k.fingerprint} className="row">
            <span>{k.principal}</span>
            <span className="small muted">{k.source === "release" ? "LazarusMUD release" : k.source === "dev" ? "This development install's own key" : k.fingerprint}</span>
            <span className="grow" />
            {k.source === "sysop" && (
              <ActionButton kind="danger" confirm={`Remove ${k.principal}'s key?\n\nAdd-ons it signed stop when the console restarts, and new ones it signs are refused.`} confirmYes="Remove"
                run={() => post("/api/addons/keys/remove", { fingerprint: k.fingerprint })}>Remove</ActionButton>
            )}
          </li>
        ))}
      </ul>
      <Field label="Key Line" htmlFor="addon-key">
        <TextInput id="addon-key" value={line} placeholder="maker@example.com ssh-ed25519 AAAAC3Nza..." onChange={(e) => setLine(e.target.value)} />
      </Field>
      <div className="row">
        <ActionButton disabled={!line.trim()} run={async () => { if (await post("/api/addons/keys/add", { line: line.trim() })) setLine(""); }}>Add Key</ActionButton>
      </div>
    </Card>
  );
}

export default function Addons() {
  const [s, setS] = useState<AddonsState | null>(null);
  const [fail, setFail] = useState<string>();
  const reload = useCallback(async () => {
    try {
      setS(await api(isAddonsState, "/api/addons"));
      setFail(undefined);
    } catch (e) { setFail(errText(e)); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return (
    <Page title="Add-ons" hint="Install, turn on, and remove tools that add to your server.">
      {fail && <p className="bad small" role="alert">{fail}</p>}
      {s === null && !fail && <Card title="Add-ons" help={help.addons} loading />}
      {s?.switch && <SwitchCard s={s.switch} reload={reload} />}
      {s && !isOn(s) && (s.problem || !s.switch) && (
        <Card title="Add-ons" help={help.addons} hint="Tools that add to your server.">
          {s.problem ? (
            <>
              <p className="bad small" role="alert">Add-ons could not start, so none are running. The rest of the console works as usual.</p>
              <p className="small">{s.problem}</p>
              <p className="small muted">Once this is fixed, restart the console.</p>
            </>
          ) : <p className="small muted">Off. This server has add-ons turned off.</p>}
        </Card>
      )}
      {s && isOn(s) && (
        <>
          <AddonsCard s={s} reload={reload} />
          <InstallCard reload={reload} />
          <KeysCard s={s} reload={reload} />
        </>
      )}
    </Page>
  );
}
