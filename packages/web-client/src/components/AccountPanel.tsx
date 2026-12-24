import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { AccountCall } from "../hooks/accountApi.js";
import { fmtDate, fmtMinutes, keptLine, passwordProblem } from "../hooks/accountFormat.js";
import type { AccountInfo, EmailPending } from "../hooks/useGameConnection.js";
import { EmailChangeCode } from "./EmailChangeCode.js";
import { RecoveryCodeNotice } from "./RecoveryCodeNotice.js";

interface AccountPanelProps {
  call: AccountCall;
  /** The account is now scheduled for deletion and every token is gone: sign out locally and show the date. */
  onDeleted: (deletingAt: string) => void;
  onClose: () => void;
  /** Ends the account session on this device (the lobby's only Sign Out; style guide §6). */
  onSignOut: () => void;
  /** An account view already loaded (the layout fixture). */
  preview?: AccountInfo;
  /** Email pack: the address state the panel just loaded, so the picker's prompt follows a change made here. */
  onEmailInfo?: (email: { address: string | null; verified: boolean; notices: boolean; pending: EmailPending | null }) => void;
  /** The password was changed: the picker re-reads the list so a sysop-reset notice clears. */
  onPasswordChanged?: () => void;
  /** The close button's words ("Back to characters" by default). */
  closeLabel?: string;
}

type Note = { ok: boolean; text: string } | null;

function NoteLine({ note }: { note: Note }) {
  if (!note) return null;
  return <p className={note.ok ? "lobby-ok" : "lobby-delete-error"} role={note.ok ? "status" : "alert"}>{note.text}</p>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="account-section" aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** The picker's Account tab: info, password, devices, recovery code, delete (account-settings.md §2, §7). */
export function AccountPanel({ call, onDeleted, onClose, onSignOut, preview, onEmailInfo, onPasswordChanged, closeLabel = "Back to Characters" }: AccountPanelProps) {
  const [info, setInfo] = useState<AccountInfo | null>(preview ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await call({ action: "info" });
    if (r.info) {
      setInfo(r.info);
      setLoadError(null);
    } else setLoadError(r.error ?? r.ack?.text ?? "Could not load your account. Try again.");
  }, [call]);

  useEffect(() => {
    if (!preview) void load();
  }, [load, preview]);

  const em = info?.email;
  useEffect(() => {
    if (em && !preview) onEmailInfo?.({ address: em.address, verified: em.verified, notices: em.notices, pending: em.pending ?? null });
  }, [em?.address, em?.verified, em?.notices, em?.pending?.address]); // eslint-disable-line react-hooks/exhaustive-deps

  // change password
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [pwNote, setPwNote] = useState<Note>(null);
  // devices
  const [devNote, setDevNote] = useState<Note>(null);
  // recovery code
  const [codePw, setCodePw] = useState("");
  const [codeAsking, setCodeAsking] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [codeNote, setCodeNote] = useState<Note>(null);
  // email (pack on only: info.email is null otherwise)
  const [emailChanging, setEmailChanging] = useState(false);
  const [emailRemoving, setEmailRemoving] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [emailPw, setEmailPw] = useState("");
  const [emailNote, setEmailNote] = useState<Note>(null);
  // delete
  const [deleting, setDeleting] = useState(false);
  const [delPw, setDelPw] = useState("");
  const [delName, setDelName] = useState("");
  const [delNote, setDelNote] = useState<Note>(null);
  const [dlPw, setDlPw] = useState("");
  const [dlNote, setDlNote] = useState<Note>(null);

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(next, again);
    if (problem) return setPwNote({ ok: false, text: problem });
    setBusy(true);
    const r = await call({ action: "changePassword", password: cur, newPassword: next });
    setBusy(false);
    const ok = !r.error && !!r.ack?.ok;
    setPwNote({ ok, text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again." });
    if (ok) {
      setCur("");
      setNext("");
      setAgain("");
      void load();
      onPasswordChanged?.();
    }
  }

  async function deviceAction(payload: { action: string; [k: string]: unknown }) {
    setBusy(true);
    const r = await call(payload);
    setBusy(false);
    setDevNote({ ok: !r.error && !!r.ack?.ok, text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again." });
    void load();
  }

  async function newCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await call({ action: "newRecoveryCode", password: codePw });
    setBusy(false);
    if (r.recoveryCode && !r.error) {
      setCode(r.recoveryCode);
      setCodeAsking(false);
      setCodePw("");
      setCodeNote(null);
      void load();
    } else setCodeNote({ ok: false, text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again." });
  }

  async function changeEmail(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await call({ action: "setEmail", email: newEmail.trim(), password: emailPw });
    setBusy(false);
    const ok = !r.error && !!r.ack?.ok;
    setEmailNote({ ok, text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again." });
    if (ok) {
      setEmailChanging(false);
      setNewEmail("");
      setEmailPw("");
      void load();
    }
  }

  async function removeEmail(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await call({ action: "removeEmail", password: emailPw });
    setBusy(false);
    const ok = !r.error && !!r.ack?.ok;
    setEmailNote({ ok, text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again." });
    if (ok) {
      setEmailRemoving(false);
      setEmailPw("");
      void load();
    }
  }

  async function emailAction(payload: { action: string; [k: string]: unknown }) {
    setBusy(true);
    const r = await call(payload);
    setBusy(false);
    setEmailNote({ ok: !r.error && !!r.ack?.ok, text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again." });
    void load();
  }

  async function deleteAccount(e: FormEvent) {
    e.preventDefault();
    if (!info) return;
    setBusy(true);
    const r = await call({ action: "deleteAccount", password: delPw, confirmName: delName.trim() });
    setBusy(false);
    if (!r.error && r.ack?.ok && r.ack.deletingAt) onDeleted(r.ack.deletingAt);
    else setDelNote({ ok: false, text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again." });
  }

  /** SYS-platform-beta/privacy-story: everything the server keeps about the account, saved as a pretty JSON file. */
  async function downloadData(e: FormEvent) {
    e.preventDefault();
    if (!info) return;
    setBusy(true);
    const r = await call({ action: "exportData", password: dlPw });
    setBusy(false);
    setDlPw("");
    if (r.exportData) {
      const day = new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(new Blob([JSON.stringify(r.exportData, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `lazarusmud-${info.name}-${day}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setDlNote({ ok: true, text: "Your data file is downloaded." });
    } else setDlNote({ ok: false, text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again." });
  }

  if (!info) {
    return (
      <section className="lobby-realm" aria-label="Account">
        {loadError ? (
          <>
            <p className="lobby-delete-error" role="alert">{loadError}</p>
            <div className="lobby-slot-actions">
              <button type="button" className="btn btn-secondary" onClick={() => void load()}>Try Again</button>
              <button type="button" className="btn btn-secondary" onClick={onClose}>{closeLabel}</button>
              <button type="button" className="btn btn-secondary" onClick={onSignOut}>Sign Out</button>
            </div>
          </>
        ) : (
          <>
            <p>Loading…</p>
            <div className="lobby-slot-actions">
              <button type="button" className="btn btn-secondary" onClick={onSignOut}>Sign Out</button>
            </div>
          </>
        )}
      </section>
    );
  }

  const nameOk = delName.trim().toLowerCase() === info.name.toLowerCase();
  const others = info.devices.filter((d) => !d.current).length;

  return (
    <section className="lobby-realm account" aria-label="Account">
      {code && <RecoveryCodeNotice code={code} onAck={() => setCode(null)} />}
    <Section title="Account">
      <dl className="account-info">
        <dt>Account Name</dt><dd>{info.name}</dd>
        <dt>Created</dt><dd>{fmtDate(info.createdAt)}</dd>
        <dt>Last Sign-In</dt><dd>{fmtDate(info.lastSignInAt)}</dd>
        <dt>Character Slots</dt><dd>{info.characters.length} of {info.slots} used</dd>
      </dl>
      {info.characters.length > 0 && (
        <ul className="account-chars" aria-label="Characters">
          {info.characters.map((c) => (
            <li key={c.slot}>{c.name}: level {c.level}, played {fmtMinutes(c.minutes)}</li>
          ))}
        </ul>
      )}
      <div className="lobby-slot-actions">
        <button type="button" className="btn btn-secondary" onClick={onSignOut}>Sign Out</button>
      </div>
    </Section>

    {info.email && (
      <Section title="Email">
        <dl className="account-info">
          <dt>Address</dt>
          <dd>
            {info.email.address ?? "None yet"}
            {info.email.address && <> <span className={info.email.verified ? "lobby-ok" : "lobby-slot-note"}>{info.email.verified ? "Confirmed" : "Not confirmed"}</span></>}
          </dd>
        </dl>
        {info.email.pending ? (
          <EmailChangeCode
            pending={info.email.pending}
            hasCurrent={info.email.address !== null}
            call={call}
            onChanged={(text) => { setEmailNote({ ok: true, text }); void load(); }}
            onCancelled={() => { setEmailNote(null); void load(); }}
          />
        ) : (
          <>
        {info.email.address && !info.email.verified && (
          <p className="lobby-slot-note">Not confirmed: no password reset or notices by email</p>
        )}
        {emailRemoving ? (
          <form className="lobby-delete" onSubmit={removeEmail}>
            <p className="lobby-slot-note">No more email from this server, and no password reset by email.</p>
            <label htmlFor="acct-email-rm-pw">Current Password</label>
            <input id="acct-email-rm-pw" type="password" value={emailPw} onChange={(e) => setEmailPw(e.target.value)} autoComplete="current-password" autoFocus required />
            <NoteLine note={emailNote} />
            <div className="lobby-slot-actions">
              <button type="submit" className="btn" disabled={busy || !emailPw}>Remove Email Address</button>
              <button type="button" className="btn btn-secondary" onClick={() => { setEmailRemoving(false); setEmailPw(""); }}>Cancel</button>
            </div>
          </form>
        ) : emailChanging ? (
          <form className="lobby-delete" onSubmit={changeEmail}>
            <label htmlFor="acct-email-new">{info.email.address ? "New Email Address" : "Email Address"}</label>
            {/* cap: source packages/engine/src/net/server/email.ts an address is at most 254 characters (RFC 5321 path limit, an outside standard; the field only stops typing there) */}
            <input id="acct-email-new" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} autoComplete="email" maxLength={254} autoFocus required />
            <label htmlFor="acct-email-pw">Current Password</label>
            <input id="acct-email-pw" type="password" value={emailPw} onChange={(e) => setEmailPw(e.target.value)} autoComplete="current-password" required />
            <p className="lobby-slot-note">We will send a 6-digit code to this address.</p>
            <NoteLine note={emailNote} />
            <div className="lobby-slot-actions">
              <button type="submit" className="btn" disabled={busy || !newEmail || !emailPw}>Send Code</button>
              <button type="button" className="btn btn-secondary" onClick={() => setEmailChanging(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <>
            <NoteLine note={emailNote} />
            <div className="lobby-slot-actions">
              <button type="button" className="btn btn-secondary" onClick={() => { setEmailChanging(true); setEmailNote(null); }}>
                {info.email.address ? "Change Email Address…" : "Add Email Address…"}
              </button>
              {info.email.address && !info.email.verified && (
                <button type="button" className="btn btn-secondary" onClick={() => { setNewEmail(info.email?.address ?? ""); setEmailChanging(true); setEmailNote(null); }}>
                  Confirm This Address…
                </button>
              )}
              {info.email.address && !info.email.required && (
                <button type="button" className="btn btn-secondary" onClick={() => { setEmailRemoving(true); setEmailNote(null); setEmailPw(""); }}>
                  Remove Email Address…
                </button>
              )}
            </div>
          </>
        )}
          </>
        )}
        <div className="form-field form-check">
          <label htmlFor="acct-email-notices">
            <input
              id="acct-email-notices"
              type="checkbox"
              checked={info.email.notices}
              disabled={busy || !info.email.verified}
              onChange={(e) => void emailAction({ action: "setNotices", on: e.target.checked })}
            />{" "}
            Email Me Server Notices
          </label>
          {!info.email.verified && <p className="lobby-slot-note">Confirm your email address to get server notices.</p>}
        </div>
      </Section>
    )}

      <Section title="Change Password">
        <form className="lobby-delete" onSubmit={changePassword}>
          <label htmlFor="acct-cur">Current Password</label>
          <input id="acct-cur" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required />
          <label htmlFor="acct-new">New Password</label>
          <input id="acct-new" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={12} required />
          <p className="form-hint">At least 12 characters · A few words work well</p>
          <label htmlFor="acct-again">Repeat New Password</label>
          <input id="acct-again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
          <NoteLine note={pwNote} />
          <div className="lobby-slot-actions">
            <button type="submit" className="btn" disabled={busy || !cur || !next || !again}>Change Password</button>
          </div>
        </form>
      </Section>

      <Section title="Signed-In Devices">
        <ul className="lobby-slots" aria-label="Devices">
          {info.devices.map((d) => (
            <li key={d.id} className="lobby-slot">
              <div className="lobby-slot-info">
                <strong>{d.label}</strong>
                {d.current && <span className="lobby-slot-detail">This device</span>}
                <span className="lobby-slot-detail">First seen {fmtDate(d.createdAt)}</span>
                <span className="lobby-slot-detail">Last used {fmtDate(d.lastUsedAt)}</span>
                {keptLine(d.keptUntil) && <span className="lobby-slot-detail">{keptLine(d.keptUntil)}</span>}
              </div>
              {!d.current && (
                <div className="lobby-slot-actions">
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void deviceAction({ action: "revokeDevice", device: d.id })} aria-label={`Sign Out ${d.label}`}>
                    Sign Out
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <NoteLine note={devNote} />
        {others > 0 && (
          <div className="lobby-slot-actions">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void deviceAction({ action: "signOutOthers" })}>
              Sign Out Everywhere Else
            </button>
          </div>
        )}
      </Section>

      <Section title="Recovery Code">
        <p className="lobby-slot-note">
          {info.hasRecoveryCode ? "You have a recovery code. A new one replaces it." : "You have no recovery code."}
        </p>
        {codeAsking ? (
          <form className="lobby-delete" onSubmit={newCode}>
            <label htmlFor="acct-code-pw">Current Password</label>
            <input id="acct-code-pw" type="password" value={codePw} onChange={(e) => setCodePw(e.target.value)} autoComplete="current-password" autoFocus required />
            <NoteLine note={codeNote} />
            <div className="lobby-slot-actions">
              <button type="submit" className="btn" disabled={busy || !codePw}>Replace Recovery Code</button>
              <button type="button" className="btn btn-secondary" onClick={() => setCodeAsking(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <div className="lobby-slot-actions">
            <button type="button" className="btn btn-secondary" onClick={() => { setCodeAsking(true); setCodeNote(null); }}>Replace Recovery Code…</button>
          </div>
        )}
      </Section>

      <Section title="Download My Data">
        <p className="lobby-slot-note">One file of your account data, such as characters, settings, sign-ins, and requests.</p>
        <form className="lobby-delete" onSubmit={downloadData}>
          <label htmlFor="acct-dl-pw">Current Password</label>
          <input id="acct-dl-pw" type="password" value={dlPw} onChange={(e) => setDlPw(e.target.value)} autoComplete="current-password" required />
          <NoteLine note={dlNote} />
          <div className="lobby-slot-actions">
            <button type="submit" className="btn btn-secondary" disabled={busy || !dlPw}>Download My Data</button>
          </div>
        </form>
        <p className="lobby-slot-note"><a href="/privacy" target="_blank" rel="noreferrer">Privacy Notice</a></p>
      </Section>

      <Section title="Delete Account">
        <p className="lobby-slot-note">
          After 7 days, erases your account, its characters, and your bug reports and requests for good. To keep it, sign in
          before then and press <b>Cancel Deletion</b>. Forwarded bug reports: ask the sysop to delete those.
        </p>
        {deleting ? (
          <form className="lobby-delete" onSubmit={deleteAccount}>
            <label htmlFor="acct-del-pw">Current Password</label>
            <input id="acct-del-pw" type="password" value={delPw} onChange={(e) => setDelPw(e.target.value)} autoComplete="current-password" autoFocus required />
            <label htmlFor="acct-del-name">Type {info.name} to confirm</label>
            <input id="acct-del-name" value={delName} onChange={(e) => setDelName(e.target.value)} autoComplete="off" required />
            <NoteLine note={delNote} />
            <div className="lobby-slot-actions">
              <button type="submit" className="btn" disabled={busy || !delPw || !nameOk}>Delete My Account</button>
              <button type="button" className="btn btn-secondary" onClick={() => setDeleting(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <div className="lobby-slot-actions">
            <button type="button" className="btn btn-secondary" onClick={() => { setDeleting(true); setDelNote(null); }}>Delete Account…</button>
          </div>
        )}
      </Section>

      <button type="button" className="btn btn-secondary" onClick={onClose}>{closeLabel}</button>
    </section>
  );
}
