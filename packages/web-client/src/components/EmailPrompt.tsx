import { useState, type FormEvent } from "react";
import type { AccountCall } from "../hooks/accountApi.js";
import type { EmailPending, EmailStatus } from "../hooks/useGameConnection.js";
import { EmailChangeCode } from "./EmailChangeCode.js";

interface Props {
  status: EmailStatus;
  call: AccountCall;
  /** Hide the prompt until the next sign-in. */
  onDismiss: () => void;
  /** Called with the new status after a successful change, so a remount does not start from stale state. */
  onStatus?: (status: EmailStatus) => void;
}

/** A code stays good for 15 minutes (the server's answer carries no time to this prompt). */
// cap: internal the server's sign-in code lifetime
const CODE_MS = 15 * 60 * 1000;

/**
 * Email pack, in the picker: ask for an address when the account has none, then take the 6-digit code mailed to it
 * (SYS-platform-beta/email-code-signup). Optional mode only: never a gate on play. On a Required server an account has
 * confirmed its address at sign-up or sign-in, so this never shows there.
 */
export function EmailPrompt({ status, call, onDismiss, onStatus }: Props) {
  const [address, setAddress] = useState(status.address);
  const [verified, setVerified] = useState(status.verified);
  const [pending, setPending] = useState<EmailPending | null>(status.pending ?? null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await call({ action: "setEmail", email: email.trim(), password });
    setBusy(false);
    const ok = !r.error && !!r.ack?.ok;
    setNote({ ok, text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again." });
    if (ok) {
      const next = { address: email.trim().toLowerCase(), expiresAt: Date.now() + CODE_MS };
      setPending(next);
      onStatus?.({ address, verified, notices: status.notices, pending: next });
      setPassword("");
    }
  }

  if (address !== null && verified && !pending) return null;

  if (pending) {
    return (
      <div className="lobby-delete email-prompt">
        <EmailChangeCode
          pending={pending}
          hasCurrent={address !== null}
          call={call}
          onChanged={(text) => {
            setAddress(pending.address);
            setVerified(true);
            setPending(null);
            setNote({ ok: true, text });
            onStatus?.({ address: pending.address, verified: true, notices: status.notices, pending: null });
          }}
          onCancelled={() => {
            setPending(null);
            setNote(null);
            onStatus?.({ address, verified, notices: status.notices, pending: null });
          }}
        />
      </div>
    );
  }

  if (address === null) {
    return (
      <form className="lobby-delete email-prompt" onSubmit={save} aria-label="Add an Email Address">
        <p>Add an email address: we will send a 6-digit code. {status.required ? "Required at your next sign-in." : "Optional."}</p>
        {note?.ok && <p className="lobby-ok" role="status">{note.text}</p>}
        <label htmlFor="ep-email">Email Address</label>
        {/* cap: source packages/engine/src/net/server/email.ts an address is at most 254 characters (RFC 5321 path limit, an outside standard; the field only stops typing there) */}
        <input id="ep-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={254} required />
        <label htmlFor="ep-pw">Current Password</label>
        <input id="ep-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        {note && !note.ok && <p className="lobby-delete-error" role="alert">{note.text}</p>}
        <div className="lobby-slot-actions">
          <button type="submit" className="btn" disabled={busy || !email || !password}>Send Code</button>
          <button type="button" className="btn btn-secondary" onClick={onDismiss}>Not Now</button>
        </div>
      </form>
    );
  }

  return (
    <div className="lobby-slot-note email-prompt" role="status">
      <span>{address} is not confirmed: open <b>Account</b>, then <b>Confirm This Address…</b></span>
      {note?.ok && <span className="lobby-ok"> {note.text}</span>}
    </div>
  );
}
