import { useState } from "react";
import type { AccountCall } from "../hooks/accountApi.js";
import type { EmailPending } from "../hooks/useGameConnection.js";
import { CodeInput } from "./CodeInput.js";

interface Props {
  pending: EmailPending;
  /** The account has an address now: it stays in use until the code is entered. */
  hasCurrent: boolean;
  call: AccountCall;
  /** The right code: the address changed (`text` is the server's line). */
  onChanged: (text: string) => void;
  onCancelled: () => void;
}

type Outcome = { ok: boolean; text: string };
const outcome = (r: Awaited<ReturnType<AccountCall>>): Outcome => ({
  ok: !r.error && !!r.ack?.ok,
  text: r.error ?? r.ack?.text ?? "The server didn't respond. Try again.",
});
/** The three `account` requests of a pending change, each answered by an `accountAck`. */
export const confirmEmailCode = async (call: AccountCall, code: string) => outcome(await call({ action: "confirmEmail", code }));
export const resendEmailCode = async (call: AccountCall) => outcome(await call({ action: "resendEmailCode" }));
export const cancelEmailChange = async (call: AccountCall) => outcome(await call({ action: "cancelEmailChange" }));

/**
 * An address change (or the first address) waits for its 6-digit code: the Account panel and the picker's prompt both show this
 * (`confirmEmail`, `resendEmailCode`, `cancelEmailChange`; each answered with an `accountAck`).
 */
export function EmailChangeCode({ pending, hasCurrent, call, onChanged, onCancelled }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reset, setReset] = useState(0);

  async function confirm(code: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const r = await confirmEmailCode(call, code);
    setBusy(false);
    if (r.ok) return onChanged(r.text);
    setError(r.text);
    setReset((k) => k + 1);
  }

  async function resend() {
    setBusy(true);
    setError(null);
    const r = await resendEmailCode(call);
    setBusy(false);
    if (r.ok) setNotice("We sent a new code.");
    else setError(r.text);
    setReset((k) => k + 1);
  }

  async function cancel() {
    setBusy(true);
    const r = await cancelEmailChange(call);
    setBusy(false);
    if (r.ok) onCancelled();
    else setError(r.text);
  }

  return (
    <div className="email-change-code">
      <p>We sent a 6-digit code to <b>{pending.address}</b>.{hasCurrent ? " Until then, your current address stays." : ""}</p>
      <CodeInput id="acct-email-code" error={error} disabled={busy} resetKey={reset} expiresAt={pending.expiresAt} onComplete={(c) => void confirm(c)} />
      {notice && !error && <p className="lobby-ok" role="status">{notice}</p>}
      <div className="lobby-slot-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void resend()}>Resend Code</button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void cancel()}>Cancel</button>
      </div>
    </div>
  );
}
