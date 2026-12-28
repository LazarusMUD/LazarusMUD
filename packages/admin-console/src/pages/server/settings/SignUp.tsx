// Server › Settings › Sign-up (privacy notice, invites) and Server › Settings › Security Check (Security Check card, the
// Cloudflare Turnstile check): old Settings tab "Spam protection" + old Sign-up tab, split in two sub-pages for length
// (SYS-platform-beta/console-long-pages, owner s424).
import { useCallback, useEffect, useState } from "react";
import { cliAs, errText } from "../../../lib/api";
import { arrOf, either, isBool, isStr, opt, optNul, shape, type Guard } from "../../../lib/reply";
import { fmtTime, plural, sortTime } from "../../../lib/format";
import { applyOption } from "../../../lib/server-options";
import {
  privacyState, privacyWarned, turnstileBad, turnstileState, unwarnableLine, validInviteCount, isPrivacy, isTurnstile, type Privacy, type Turnstile,
} from "../../../lib/server-signup";
import { resultText } from "../../../lib/words";
import { ask, ActionButton, Button, Card, DataTable, ErrorLine, Field, InputField, NumberInput, PageTabs, Select, Sub, TextArea, TextInput, Toggle, toast, type HelpEntry, type TabDef } from "../../../kit";
import SettingsGroup from "./SettingsGroup";
import { SettingsTop } from "./PendingBar";

export const help = {
  spam: {
    guide: "settings-spam",
    what: <>
      <p>These two keys come from Cloudflare Turnstile, the free service behind the security check below. They turn the check on.</p>
      <p><b><i>Test Connection</i></b> asks Cloudflare whether it knows the secret key, using the key in the box, saved or not.</p>
    </>,
    getTitle: "Get the Keys",
    get: <p>Cloudflare dashboard › Turnstile › Add widget. In the box Cloudflare calls Hostname, add your game's domain, like play.example.com, which must match your game's address. Choose the mode Managed, where Cloudflare decides when to show a check. Copy the Site Key and the Secret Key it shows.</p>,
    blank: <p>The security check stays off, and with only one key it stays off too.</p>,
  },
  securityCheck: {
    guide: "security-check",
    what: <>
      <p>The security check makes sure a person, not a script, is using the form. Players see a short check, and most never notice it, but it stops scripts that make accounts or guess passwords in bulk.</p>
      <p>It needs the two keys on the Security Check card above. This card, When to Check Players, sets whether and when the check runs.</p>
      <p><b><i>Check Players</i></b> turns the check on or off.</p>
      <p><b><i>Check Players at</i></b> picks when it runs.</p>
      <ul>
        <li>Making an Account and Resetting a Password: the lightest choice.</li>
        <li>Those, and Every Sign-in: also at every sign-in, including a sign-in with a recovery code.</li>
        <li>Those, and Every Time the Game Opens: also each time a device that is still signed in opens the game.</li>
      </ul>
      <p>Both save as soon as you change them.</p>
    </>,
    trouble: <p>If Cloudflare cannot be reached, creating an account and resetting a password wait until it is back, but signing in still works.</p>,
  },
  privacy: {
    guide: "privacy-notice",
    what: <>
      <p>The privacy notice tells players what the server keeps about them and for how long. Players read it at <code>/privacy</code> and tick a box when they sign up. Existing accounts are asked once, at their next sign-in.</p>
      <p>The notice names you as the person who runs the server, and says how to reach you, so fill in both before you open the server to players.</p>
      <p>Idle accounts: an account is idle when nobody signs in to it. The server mails the player 30, 7, and 1 days before it erases the account, and any sign-in keeps it.</p>
      <p>Version: the number of the notice's wording. It goes up when what the notice says changes, and players are then asked to accept it again.</p>
      <p>This needs Email set to Optional or Required, on Server › Settings › Email. Accounts with no confirmed address are never erased this way.</p>
    </>,
    example: <p>Your name and contact: <code>Jane Smith</code> and <code>jane@example.com</code>, or a Discord invite link.</p>,
    blankTitle: "If Off",
    blank: <p>With idle accounts set to 0, idle accounts are never erased.</p>,
  },
  testNote: {
    guide: "test-server-note",
    what: <>
      <p>For a test server. The privacy notice at <code>/privacy</code> shows this note first, under Test Server.</p>
      <p>Say what happens to players&apos; data when the test ends. While a note is set, the notice also says that the anonymous play statistics (counts of how the game is played, with no names) are kept only until the test ends, not for good.</p>
      <p>Setting a note does not ask players to accept the notice again, because the note only ever promises to keep less data, never more.</p>
    </>,
    example: <p><code>This is a test server. Everything on it is deleted when the game opens to the public.</code></p>,
    blankTitle: "If Blank",
    blank: <p>No note is shown, and the notice reads as for any server.</p>,
  },
  invites: {
    guide: "invites",
    what: <>
      <p>An invite is a code a new player types to create an account. Use invites to keep a test server to people you know.</p>
      <p><b><i>Sign-Up Needs an Invite</i></b> turns invites on or off. It asks you to confirm, then applies at once, to everyone, so turn it off when you open the game to the public.</p>
      <p>Each code works once, so send each player their own code. The note is for you, like where you posted the codes.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

function SecurityCheck() {
  const [st, setSt] = useState<Turnstile>();
  const [err, setErr] = useState<string>();
  const load = useCallback(async () => { try { setSt(await cliAs(isTurnstile, "turnstile")); setErr(undefined); } catch (e) { setErr(errText(e)); } }, []);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const verb = async (label: string, ...args: string[]) => {
    try { setSt(await cliAs(isTurnstile, "turnstile", ...args)); toast(label); } catch (e) { toast(errText(e), true); void load(); }
  };
  return (
    <Card loading={!st && !err} title="When to Check Players" help={help.securityCheck} about="security check" id="ts-card" hint="Stops scripts from creating accounts and guessing passwords.">
      <ErrorLine text={err} />
      {!err && (!st || turnstileState(st)) && <p className={st && turnstileBad(st) ? "bad small" : "small muted"} role={st && turnstileBad(st) ? "alert" : undefined}>{st ? turnstileState(st) : "Loading…"}</p>}
      <div className="row">
        <Toggle checked={!!st?.setting} disabled={!st || (!st.keysSet && !st.setting)} label="Check Players"
          onChange={(on) => void verb(on ? "Security check on." : "Security check off.", on ? "on" : "off")} />
      </div>
      <Field label="Check Players at" htmlFor="ts-when" hint="Each choice checks more often than the one above it.">
        <Select id="ts-when" value={st?.when ?? "signups"} onChange={(e) => void verb("Saved. The security check now runs at the times you picked.", "when", e.target.value)}>
          <option value="signups">Making an Account and Resetting a Password</option>
          <option value="signin">Those, and Every Sign-in</option>
          <option value="every-visit">Those, and Every Time the Game Opens</option>
        </Select>
      </Field>
    </Card>
  );
}

function PrivacyNotice() {
  const [st, setSt] = useState<Privacy>();
  const [err, setErr] = useState<string>();
  const [operator, setOperator] = useState("");
  const [contact, setContact] = useState("");
  const [idle, setIdle] = useState("0");
  const paint = useCallback((s: Privacy) => { setSt(s); setOperator(s.operator || ""); setContact(s.contact || ""); setIdle(String(s.idleYears || 0)); setErr(undefined); }, []);
  const load = useCallback(async () => { try { paint(await cliAs(isPrivacy, "privacy")); } catch (e) { setErr(errText(e)); } }, [paint]);
  useEffect(() => { void load(); }, [load]);
  const verb = async (label: string, ...args: string[]) => {
    try { paint(await cliAs(isPrivacy, "privacy", ...args)); toast(label); } catch (e) { toast(errText(e), true); void load(); }
  };
  return (
    <Card loading={!st && !err} title="Privacy Notice" help={help.privacy} about="privacy notice" id="pv-card" hint="The notice players agree to when they sign up. Its version is the number of its wording: it goes up when the wording changes, and players are asked to accept it again.">
      <ErrorLine text={err} />
      {!err && <p className="small muted">{st ? privacyState(st) : "Loading…"}</p>}
      {/* the text is one argument (the CLI joins it back); empty = clear */}
      <Field label="Run by" htmlFor="pv-operator">
        <div className="actions">
          <TextInput id="pv-operator" value={operator} maxLength={120} /* cap: input operator and contact text length */ placeholder="Jane Smith" onChange={(e) => setOperator(e.target.value)} />
          <Button onClick={() => void verb(operator.trim() ? "Name saved." : "Name removed.", "operator", operator.trim() || "clear")}>Save Run-by Name</Button>
        </div>
      </Field>
      <Field label="Contact" htmlFor="pv-contact">
        <div className="actions">
          <TextInput id="pv-contact" value={contact} maxLength={120} /* cap: input operator and contact text length */ placeholder="jane@example.com" onChange={(e) => setContact(e.target.value)} />
          <Button onClick={() => void verb(contact.trim() ? "Contact saved." : "Contact removed.", "contact", contact.trim() || "clear")}>Save Contact Address</Button>
        </div>
      </Field>
      <Field label="Erase Idle Accounts After" htmlFor="pv-idle"
        hint={<>An account is idle when nobody signs in to it. 0 means never. Needs Email set to Optional or Required on <a href="#/server/settings/email">Email</a>.</>}>
        <div className="actions">
        <NumberInput id="pv-idle" min={0} max={20} /* cap: input idle years before accounts go */ step={1} placeholder="3" after="years" value={idle} onChange={(e) => setIdle(e.target.value)} />
        <Button onClick={async () => {
          const n = Number(idle);
          if (!Number.isInteger(n) || n < 0 || n > 20) { toast("Type whole years from 0 to 20.", true); return; }
          if (n && !await ask(`Erase accounts nobody signs in to for ${plural(n, "year")}? Each player is mailed 30, 7, and 1 days first, and an erased account cannot be brought back.`, { yes: "Erase Idle Accounts" })) return;
          void verb(n ? `Idle accounts are erased after ${plural(n, "year")}.` : "Idle accounts are never erased.", "idle-years", String(n));
        }}>Save Idle-account Limit</Button>
        </div>
      </Field>
      <p className="small">{st ? privacyWarned(st) : ""}</p>
      <p className="small muted">{st ? unwarnableLine(st.unwarnable) : ""}</p>
    </Card>
  );
}

interface Invite { code: string; created_at: string; used_at?: string | null; used_by_name?: string | null; note?: string | null }
const isInvite: Guard<Invite> = shape({ code: isStr, created_at: isStr, used_at: optNul(isStr), used_by_name: optNul(isStr), note: optNul(isStr) });

function Invites() {
  const [gate, setGate] = useState<boolean | null>(null);
  const [rows, setRows] = useState<Invite[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [unused, setUnused] = useState(true);
  const [n, setN] = useState("1");
  const [note, setNote] = useState("");
  const [fresh, setFresh] = useState<string>();
  const load = useCallback(async () => {
    // whether sign-up needs an invite at all
    cliAs(shape({ required: opt(isBool) }), "invite", "gate").then((g) => setGate(g && typeof g === "object" ? !!g.required : null)).catch(() => setGate(null));
    try {
      const list = await cliAs(arrOf(isInvite), "invite", "list");
      setRows((Array.isArray(list) ? list : []).slice().reverse());
    } catch (e) { toast(errText(e), true); }
    setLoaded(true);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const shown = rows.filter((i) => !unused || !i.used_at);
  return (
    <Card loading={!loaded} title="Invites" help={help.invites} about="invites" hint="Codes that let a new player create an account.">
      {/* One switch is both the state and the action (s421 cold read: an "On." line sat above a button that did the
          opposite). The same option as Game Options, with the same confirm. */}
      {gate !== null && (
        <div className="row">
          <Toggle checked={gate} label="Sign-Up Needs an Invite" onChange={async (on) => {
            if ((await applyOption({ name: "INVITEGATE", title: "Sign-Up Needs an Invite", default: true }, on ? "yes" : "no")) !== null) void load();
          }} />
        </div>
      )}
      {gate === true && <p className="small muted">The switch asks you to confirm, then saves at once.</p>}
      {gate === false && <p className="small muted">Anyone can sign up now, so new players do not need these codes.</p>}
      <Sub>New Invites</Sub>
      <Field label="How Many" htmlFor="inv-n" hint="1 to 50 codes.">
        <NumberInput id="inv-n" min={1} max={50} /* cap: input invite codes per batch */ placeholder="5" after="codes" value={n} onChange={(e) => setN(e.target.value)} />
      </Field>
      <InputField label="Note" optional hint="Only you see it, in the list below." value={note} placeholder="Posted on Discord" onChange={(e) => setNote(e.target.value)} />
      <div className="row">
        <Button kind="primary" onClick={async () => {
          const c = n.trim();
          if (!validInviteCount(c)) { toast("Type a number from 1 to 50.", true); return; }
          try {
            const codes = await cliAs(either(isStr, arrOf(isStr)), "invite", "create", c, ...(note.trim() ? [note.trim()] : []));
            setFresh((Array.isArray(codes) ? codes : [codes]).join("\n"));
            void load();
          } catch (e) { toast(errText(e), true); }
        }}>Create Invites</Button>
      </div>
      {fresh && <pre className="codes">{fresh}</pre>}
      <div className="bar">
        <Button onClick={() => void load()}>Reload</Button>
        <label><input type="checkbox" checked={unused} onChange={(e) => setUnused(e.target.checked)} /> Show unused only</label>
      </div>
      <DataTable sortKey="console.signup.invites.sort" rows={shown} rowKey={(i) => i.code} empty="No invites."
        columns={[
          { key: "code", head: "Code", sort: (i) => i.code, className: "secret", cell: (i) => i.code },
          { key: "created", head: "Created", sort: (i) => sortTime(i.created_at), cell: (i) => fmtTime(i.created_at) },
          { key: "state", head: "State", sort: (i) => (i.used_at ? "Used" : "Unused"), cell: (i) => (i.used_at ? `Used ${fmtTime(i.used_at)} by ${i.used_by_name ?? "an erased account"}` : "Unused") },
          { key: "note", head: "Note", wrap: true, sort: (i) => i.note || null, cell: (i) => i.note ?? "" },
          { key: "act", head: "Action", cell: (i) => (i.used_at ? null : (
            <ActionButton confirmYes="Revoke Invite" confirm={`Revoke invite ${i.code}${i.note ? ` (${i.note})` : ""}? Nobody can use it after that.`}
              run={async () => {
                try { const r = await cliAs(isStr, "invite", "revoke", i.code); toast(resultText("invite-revoke", String(r)), r !== "revoked"); } catch (e) { toast(errText(e), true); }
                void load();
              }} label={`Revoke Invite ${i.code}`}>Revoke Invite</ActionButton>
          )) },
        ]} />
    </Card>
  );
}

/** SYS-platform-beta/privacy-wording-wider-circle (owner s568): the test-server note, shown first on the privacy notice. */
function TestServerNote() {
  const [st, setSt] = useState<Privacy>();
  const [err, setErr] = useState<string>();
  const [note, setNote] = useState("");
  const paint = useCallback((s: Privacy) => { setSt(s); setNote(s.testNote || ""); setErr(undefined); }, []);
  const load = useCallback(async () => { try { paint(await cliAs(isPrivacy, "privacy")); } catch (e) { setErr(errText(e)); } }, [paint]);
  useEffect(() => { void load(); }, [load]);
  const save = async () => {
    const t = note.trim();
    try { paint(await cliAs(isPrivacy, "privacy", "test-note", t || "clear")); toast(t ? "Note saved." : "Note removed."); } catch (e) { toast(errText(e), true); void load(); }
  };
  return (
    <Card loading={!st && !err} title="Test Server Note" help={help.testNote} about="test server note" id="pv-note-card"
      hint="For a test server. The privacy notice shows it first. Say what happens to players' data when the test ends. Players are not asked to accept again.">
      <ErrorLine text={err} />
      <Field label="Note" htmlFor="pv-note" hint="Empty means none.">
        <TextArea id="pv-note" rows={3} maxLength={500} /* cap: input privacy note length */ value={note} placeholder="This is a test server. Everything on it is deleted when the game opens to the public." onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="actions"><Button onClick={() => void save()}>Save Note</Button></div>
    </Card>
  );
}

/** Sign-up's tabs; the slug is the route under /server/settings/sign-up. */
export const SIGN_UP_TABS: TabDef[] = [
  { slug: "privacy", title: "Privacy Notice" },
  { slug: "invites", title: "Invites" },
  { slug: "test-server", title: "Test Server" },
];

export default function SignUp({ sub }: { sub?: string }) {
  return (
    <>
      <SettingsTop />
      <PageTabs base="/server/settings/sign-up" tabs={SIGN_UP_TABS} sub={sub} label="Sign-Up">
        {(tab) => tab === "invites" ? <Invites /> : tab === "test-server" ? <TestServerNote /> : <PrivacyNotice />}
      </PageTabs>
    </>
  );
}

/** Server › Settings › Security Check: the keys first (the check cannot run without them), then the check. */
export function SecurityCheckPage() {
  return (
    <>
      <SettingsTop />
      <SettingsGroup id="spam" title="Security Check" help={help.spam} about="security check" testNeeds="TURNSTILE_SECRET"
        hint="Turnstile is Cloudflare's free check that a visitor is a person, not a script. The security check needs its two keys. Make them in Cloudflare with the mode Managed, which lets Cloudflare decide when to show a check." />
      <SecurityCheck />
    </>
  );
}
