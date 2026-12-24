import { Wordmark } from "../brand/Wordmark.js";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { EmailLink } from "../auth/emailLinks.js";
import { emailLinkExchange, passwordProblem } from "../hooks/accountApi.js";

interface Props {
  link: EmailLink;
  onDone: () => void;
}

const TITLES = { verify: "Old Email Link", unsubscribe: "Unsubscribe", reset: "Reset Your Password" } as const;

/** A mail link opened the client (`#verify=`, `#unsubscribe=`, `#reset=`): one small screen, then on to sign-in. */
export function EmailLinkPage({ link, onDone }: Props) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sent = useRef(false);

  async function run(newPassword?: string) {
    setBusy(true);
    const r = await emailLinkExchange(link.action, link.token, newPassword);
    setBusy(false);
    setResult({ ok: !r.error && !!r.ack?.ok, text: r.error ?? r.ack?.text ?? "The server didn't respond. Open the link again." });
  }

  // A link token is single-use: the guard keeps a re-run of the effect from spending it twice.
  useEffect(() => {
    if (link.action === "reset" || sent.current) return;
    sent.current = true;
    void run();
  }, [link]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submitReset(e: FormEvent) {
    e.preventDefault();
    setError("");
    const problem = passwordProblem(next, again);
    if (problem) return setError(problem);
    await run(next);
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1><Wordmark width={240} /></h1>
        <h2 className="auth-sub">{TITLES[link.action]}</h2>
        {result ? (
          <p className={result.ok ? "lobby-ok" : "form-error"} role={result.ok ? "status" : "alert"}>{result.text}</p>
        ) : link.action === "reset" ? (
          <form onSubmit={submitReset}>
            <div className="form-field">
              <label htmlFor="reset-new">New Password</label>
              <input id="reset-new" type="password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={12} autoComplete="new-password" autoFocus />
              <p className="form-hint">At least 12 characters · A few words work well</p>
            </div>
            <div className="form-field">
              <label htmlFor="reset-again">Repeat New Password</label>
              <input id="reset-again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} required autoComplete="new-password" />
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="submit" className="btn" disabled={busy}>Set New Password</button>
          </form>
        ) : (
          <p>Checking your link…</p>
        )}
        {(result || link.action !== "reset") && (
          <button type="button" className="btn btn-secondary" onClick={onDone} disabled={!result}>Sign In</button>
        )}
        {!result && link.action === "reset" && (
          <p className="auth-footnote"><button type="button" className="link-btn" onClick={onDone}>Sign In</button></p>
        )}
      </div>
    </div>
  );
}
