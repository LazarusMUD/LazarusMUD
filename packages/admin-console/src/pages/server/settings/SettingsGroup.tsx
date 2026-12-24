// One settings card for any group of GET /api/settings (old console.js SU_GROUPS: fields, secrets write-only, Save,
// Test, "saved but not in use yet"). Used by every Server › Settings sub-page so each stays small.
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { api, errText } from "../../../lib/api";
import {
  exampleFor, foundText, groupWarning, isSettingsData, isSettingsTestReply, savedValue, SU_APPLY, secretState, settingsChanges, shownValue, waitingNames,
  type SettingField, type SettingsData,
} from "../../../lib/server-settings";
import { ask, Button, Card, Chip, Field, HelpButton, Skeleton, TextInput, type HelpEntry, type Tone } from "../../../kit";
import { loadSettings, setSettingsData, useSettings } from "./pending";

interface Props {
  id: string;
  title: string;
  help: HelpEntry;
  about?: string;
  hint?: ReactNode;
  /** A secret the test cannot run without: the test button stays grey, with a line saying so, while it is neither saved
   *  nor typed (s426 cold read: Test Connection was offered with the Turnstile secret key Not set). */
  testNeeds?: string;
  /** The second button's words (the default below, or Check on the Remote access card). */
  testLabel?: string;
  /** The email card also asks where to send the test. */
  emailTo?: boolean;
  /** One line under the test box saying what the test proves (the Mail Server card's test vs the Email card's, s421). */
  testHint?: ReactNode;
  /** The card's state line from the saved values (Integrations' GitHub and Uptime check cards). */
  state?: (fields: SettingField[]) => ReactNode;
  /** A one-word status chip in the card title from the saved values (board 1: GitHub "Connected"). After a Test in this
   *  view it reads "Connected" (when the saved values were complete) or "Test failed". */
  chip?: (fields: SettingField[]) => { tone?: Tone; text: string };
  children?: ReactNode;
  /** A page's own box for a plain setting (Remote access's address picker); null/undefined = the usual text box. */
  renderField?: (f: SettingField, value: string, set: (v: string) => void) => ReactNode;
  /** Drawn inside another card's entry (the editor's, on Server › Add-ons) instead of as a card of its own. `waiting` is
   *  shown while a saved setting here waits for the restart, in place of the line about the restart bar. */
  section?: { waiting: (names: string[]) => ReactNode };
}

/** The group's frame inside another card: a sub-heading with its own ?. */
function Section({ title, help, about, id, loading, children }: { title: string; help: HelpEntry; about?: string; id: string; loading?: boolean; children?: ReactNode }) {
  return (
    <section className="addon-settings" id={id} aria-label={title}>
      <div className="card-head"><h4>{title}</h4><span className="grow" /><HelpButton help={help} about={about ?? title.toLowerCase()} /></div>
      {loading ? <Skeleton /> : children}
    </section>
  );
}

function SecretRow({ f, state, onReplace, onRemove, onType, typed, replacing, removing, group }: {
  f: SettingField; state: string; onReplace: () => void; onRemove: () => void; onType: (v: string) => void; typed: string; replacing: boolean; removing: boolean; group: string;
}) {
  const label = f.label;
  return (
    <Field label={label} hint={f.hint} optional={f.optional}>
      <div className="row">
        <span className="muted">{removing ? "Removed when you press Save." : replacing ? "Paste the new one, then press Save." : state}</span>
        <Button onClick={onReplace}>{f.set ? "Replace" : "Add"}</Button>
        {f.set && (
          <Button kind="danger" onClick={async () => {
            if (!await ask(`Remove the ${label.toLowerCase()}? The game stops using it after you save${(SU_APPLY[group] ?? []).length ? " and restart" : ""}.`, { yes: "Remove" })) return;
            onRemove();
          }}>Remove</Button>
        )}
      </div>
      {replacing && <TextInput type="password" autoComplete="off" aria-label={label} placeholder={exampleFor(f)} value={typed} onChange={(e) => onType(e.target.value)} autoFocus />}
    </Field>
  );
}

export default function SettingsGroup({ id, title, help, about, hint, testNeeds, testLabel = "Test Connection", emailTo, testHint, state, chip, children, renderField, section }: Props) {
  const { data, configured, error } = useSettings();
  const Frame = section ? Section : Card;
  const fields = data?.groups?.find((g) => g.id === id)?.fields;
  const [plain, setPlain] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [replacing, setReplacing] = useState<ReadonlySet<string>>(new Set());
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [to, setTo] = useState("");
  const [out, setOut] = useState<{ text: string; err: boolean }>({ text: "", err: false });
  const [tested, setTested] = useState<boolean | null>(null);
  // a fresh read of the settings starts every box from what is saved (as the old page's repaint did)
  useEffect(() => { setPlain({}); setTyped({}); setReplacing(new Set()); setRemoved(new Set()); setTested(null); }, [fields]);
  if (!data && error) {
    return (
      <Frame title={title} help={help} about={about} id={`su-${id}`}>
        <p className="error">{`Could not read the settings. ${error}`}</p>
        <div className="bar"><Button onClick={() => void loadSettings()}>Try Again</Button></div>
      </Frame>
    );
  }
  if (!data) return <Frame loading title={title} help={help} about={about} id={`su-${id}`} />;
  if (!configured || !fields) return null;

  const say = (text: string, err = false) => setOut({ text, err });
  const changes = () => settingsChanges(fields, plain, typed, removed);
  const test = async () => {
    const body: Record<string, unknown> = { group: id, changes: changes() };
    if (emailTo) body.to = to.trim();
    say(id === "server" || id === "builders" ? "Checking with Cloudflare…" : "Testing the connection…");
    try {
      const r = await api(isSettingsTestReply, "/api/settings/test", body);
      if (r.groups) setSettingsData({ ...(r as SettingsData), configured: true }); // the phone card's Check saved what it found
      setTested(!!r.ok);
      say(r.ok && r.groups && r.unused?.length ? `${r.message} Restart from the restart bar at the bottom of the page to use it.` : r.message, !r.ok);
    } catch (e) { setTested(false); say(errText(e), true); }
  };
  const save = async () => {
    const c = changes();
    if (!Object.keys(c).length) { say("Nothing changed."); return; }
    say("Saving…");
    try {
      const r = await api(isSettingsData, "/api/settings", { changes: c });
      setSettingsData({ ...r, configured: true }); // the save reply omits `configured` (a save only happens on a console that has settings)
      // The phone card checks with Cloudflare at once: that finds the two values nobody types.
      if (id === "server" && r.groups?.find((g) => g.id === "server")?.fields.some((f) => f.key === "ADMIN_CONSOLE_PHONE_HOST" && f.value)) {
        await test();
        return;
      }
      say(section && waitingNames(r, id).length ? "" : section ? "Saved." : (r.apply ?? []).length ? "Saved. Restart from the restart bar at the bottom of the page to use it." : "Saved.");
    } catch (e) { say(errText(e), true); }
  };
  const waiting = waitingNames(data, id);
  const warn = section ? "" : groupWarning(waiting);
  const needed = testNeeds ? fields.find((f) => f.key === testNeeds) : undefined;
  const noTest = !!needed && (!needed.set || removed.has(needed.key)) && !(typed[needed.key] ?? "").trim();
  const flip = (set: ReadonlySet<string>, k: string, on: boolean) => { const n = new Set(set); if (on) n.add(k); else n.delete(k); return n; };
  const base = chip?.(fields);
  const shown = !base ? null : tested === false ? { tone: "bad" as Tone, text: "Test failed" }
    : tested && base.tone === "ok" ? { tone: "ok" as Tone, text: "Connected" } : base;
  return (
    <Frame title={title} help={help} about={about} id={`su-${id}`} {...(section ? {} : { status: shown && <Chip tone={shown.tone}>{shown.text}</Chip> })}>
      {hint && <div className="small muted">{hint}</div>}
      {state && <p className="small muted">{state(fields)}</p>}
      {children}
      <div>
        {fields.map((f) => {
          const label = f.label;
          // a value Check finds, never typed: plain text with a hint, so it never reads as a box (s421 cold read)
          if (f.found) return <Field key={f.key} label={label} hint={`${f.hint ? `${f.hint} ` : ""}Save or Check fills it in, so you never type it.`}><span className={f.value ? "found-value" : "found-value muted"}>{foundText(f)}</span></Field>;
          if (!f.secret) {
            const own = renderField?.(f, plain[f.key] ?? f.value ?? "", (v) => setPlain((p) => ({ ...p, [f.key]: v })));
            if (own) return <Fragment key={f.key}>{own}</Fragment>;
            const box = (
              <TextInput id={`su-f-${f.key}`} autoComplete="off" spellCheck={false} placeholder={exampleFor(f)}
                value={shownValue(f, plain[f.key] ?? f.value ?? "")} onChange={(e) => setPlain((p) => ({ ...p, [f.key]: savedValue(f, e.target.value) }))} />
            );
            return (
              <Field key={f.key} label={label} hint={f.hint} optional={f.optional} htmlFor={`su-f-${f.key}`}>
                {f.prefix ? <div className="affix"><span className="muted">{f.prefix}</span>{box}</div> : box}
              </Field>
            );
          }
          return (
            <SecretRow key={f.key} f={f} group={id} state={secretState(f)} typed={typed[f.key] ?? ""}
              replacing={replacing.has(f.key) && !removed.has(f.key)} removing={removed.has(f.key)}
              onReplace={() => { setReplacing((s) => flip(s, f.key, true)); setRemoved((s) => flip(s, f.key, false)); setTyped((t) => ({ ...t, [f.key]: "" })); }}
              onRemove={() => { setRemoved((s) => flip(s, f.key, true)); setReplacing((s) => flip(s, f.key, false)); setTyped((t) => ({ ...t, [f.key]: "" })); }}
              onType={(v) => setTyped((t) => ({ ...t, [f.key]: v }))} />
          );
        })}
      </div>
      {emailTo && (
        <Field label="Test Mail to" htmlFor="su-email-to" hint={testHint}>
          <TextInput id="su-email-to" type="email" placeholder="you@example.com" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      )}
      <div className="row">
        <Button onClick={() => void save()}>Save</Button>
        <Button disabled={noTest} onClick={() => void test()}>{testLabel}</Button>
      </div>
      {noTest && <p className="small muted">{`${testLabel} needs the ${needed!.label.toLowerCase()}. Type it first.`}</p>}
      {warn && <p className="small muted">{warn}</p>}
      {out.text && <p className={out.err ? "bad small" : "small"} role={out.err ? "alert" : undefined}>{out.text}</p>}
      {section && waiting.length > 0 && section.waiting(waiting)}
    </Frame>
  );
}
