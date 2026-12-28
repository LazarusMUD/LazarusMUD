import { useState, type FormEvent } from "react";
import { SysopBanner } from "../brand/SysopBanner.js";
import type { CodePurpose } from "../auth/codeStep.js";
import { CodeInput } from "./CodeInput.js";

interface Props {
  purpose: CodePurpose;
  /** Where the code went; null = the account has no address yet (sign-in): ask for one first. */
  email: string | null;
  busy?: boolean;
  /** The wrong-code (or other) text under the box. */
  error?: string | null;
  /** A short good-news line ("A new code is on its way."). */
  notice?: string | null;
  resetKey?: number;
  /** When the code stops working (ms since epoch), if known. */
  expiresAt?: number | null;
  /** Optional email mode (sign-up): offer to go on without an address. */
  optional?: boolean;
  onCode: (code: string) => void;
  onResend: () => void;
  /** Sign-up: back to the form with every field kept. */
  onWrongAddress: () => void;
  /** Sign-up in Optional mode: make the account with no address. */
  onSkip?: () => void;
  /** Sign-in: the address to send the code to, first or changed. */
  onAddress: (email: string) => void;
  /** Sign-in: back to the sign-in form. */
  onBack: () => void;
}

/** The email-code step of the login page, for a sign-up and for a sign-in of an account whose address is not confirmed. */
export function CodeStepCard({ purpose, email, busy = false, error = null, notice = null, resetKey = 0, expiresAt = null, optional = false, onCode, onResend, onWrongAddress, onSkip, onAddress, onBack }: Props) {
  const [changing, setChanging] = useState(false);
  const [address, setAddress] = useState("");
  const asking = email === null || changing;

  function sendAddress(e: FormEvent) {
    e.preventDefault();
    onAddress(address.trim());
    setChanging(false);
    setAddress("");
  }

  return (
    <div className="auth-card code-step">
      <SysopBanner />
      <h2 className="auth-sub">{purpose === "signup" ? "Check Your Email" : "Confirm Your Email Address"}</h2>
      {purpose === "signin" && <p className="lobby-slot-note">Needed before you can play</p>}
      {asking ? (
        <form onSubmit={sendAddress}>
          <p className="code-note">We will send a 6-digit code.</p>
          <div className="form-field">
            <label htmlFor="code-email">Email Address</label>
            {/* cap: source packages/engine/src/net/server/email.ts an address is at most 254 characters (RFC 5321 path limit, an outside standard; the field only stops typing there) */}
            <input id="code-email" type="email" value={address} onChange={(e) => setAddress(e.target.value)} required maxLength={254} autoComplete="email" autoFocus />
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button type="submit" className="btn" disabled={busy || !address.trim()}>Send Code</button>
          {email !== null && <p className="auth-footnote"><button type="button" className="link-btn" onClick={() => setChanging(false)}>Cancel</button></p>}
        </form>
      ) : (
        <>
          <p className="code-note">We sent a 6-digit code to <b>{email}</b>.</p>
          <CodeInput id="code-digits" error={error} disabled={busy} resetKey={resetKey} expiresAt={expiresAt} onComplete={onCode} />
          {notice && !error && <p className="lobby-ok" role="status">{notice}</p>}
          <p className="lobby-slot-note">No email? Check your spam folder.</p>
          <div className="lobby-slot-actions">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={onResend}>Resend Code</button>
            {purpose === "signup" && optional && onSkip && (
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={onSkip}>Sign Up Without Email</button>
            )}
          </div>
          <p className="auth-footnote">
            {purpose === "signup" ? (
              <button type="button" className="link-btn" disabled={busy} onClick={onWrongAddress}>Edit Email Address…</button>
            ) : (
              <>
                <button type="button" className="link-btn" disabled={busy} onClick={() => setChanging(true)}>Edit Email Address…</button>
                {" · "}
                <button type="button" className="link-btn" disabled={busy} onClick={onBack}>Sign In</button>
              </>
            )}
          </p>
        </>
      )}
      {asking && purpose === "signin" && <p className="auth-footnote"><button type="button" className="link-btn" onClick={onBack}>Sign In</button></p>}
    </div>
  );
}
