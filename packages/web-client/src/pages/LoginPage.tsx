import { SysopBanner } from "../brand/SysopBanner.js";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth, type AuthMode } from "../auth/AuthContext.js";
import { RecoveryCodeNotice } from "../components/RecoveryCodeNotice.js";
import { LiveServerRates } from "../components/ServerRates.js";
import { fetchSignupInfo, forgotPasswordByEmail, recoverAccount } from "../hooks/accountApi.js";
import { passwordProblem } from "../hooks/accountFormat.js";
import { PrivacyTick } from "../components/PrivacyCard.js";
import { CodeStepCard } from "../components/CodeStepCard.js";
import { clearCodeStep, loadCodeStep, saveCodeStep, type CodeStepData } from "../auth/codeStep.js";
import { confirmCode, resendCode, sendCodeAddress, startSignup, type CodeReply } from "../hooks/codeApi.js";
import { TurnstileWidget } from "../components/TurnstileWidget.js";
import { challengeNeeded } from "../auth/deviceKey.js";
import { keepWanted, setKeepWanted } from "../auth/keptSignIn.js";
import {
  markVisitChecked, rememberTurnstileInfo, turnstileCovers, turnstileFailsOpen, type TurnstileAction, type TurnstileInfo, type TurnstileResult,
} from "../auth/turnstile.js";

/** The widget for `action` when the server's level covers it, with the token it hands back. `ready` = the form may be sent. */
/** `forced`: the server asked this sign-in for the check, whatever the level covers (A2, auth/deviceKey.ts); never fails open. */
function useCheck(info: TurnstileInfo | null | undefined, action: TurnstileAction, forced = false) {
  const [result, setResult] = useState<TurnstileResult | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const covered = !!info && (forced || turnstileCovers(info.when, action));
  return {
    covered, result, ready: !covered || result !== null,
    /** A used token is spent: ask the widget for a fresh one. */
    spent: () => setResetKey((k) => k + 1),
    widget: covered && info ? (
      <TurnstileWidget siteKey={info.siteKey} failOpen={!forced && turnstileFailsOpen(action)} onResult={setResult} resetKey={resetKey} />
    ) : null,
  };
}

interface ForgotProps {
  name: string;
  onName: (name: string) => void;
  /** Back to sign-in; `note` is shown there. */
  onDone: (note: string) => void;
  /** Fixture: open on the fresh-code step. */
  previewCode?: string;
  /** Email on (signupInfo.emailOffered): also offer "Email me a reset link". */
  emailPack?: boolean;
  /** SYS-platform-beta/turnstile-option: the server's check (signupInfo.turnstile), when it is on. */
  turnstile?: TurnstileInfo | null;
}

/** "Forgot password?": account name + recovery code + new password. The server answers with a fresh code, shown once. */
export function ForgotPassword({ name, onName, onDone, previewCode, emailPack, turnstile }: ForgotProps) {
  const [code, setCode] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<string | null>(previewCode ?? null);
  // Email pack: the reset-link route sits beside the recovery-code one (codes keep working, email-pack.md §3).
  const [route, setRoute] = useState<"code" | "email">("code");
  const [address, setAddress] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const mailCheck = useCheck(turnstile, "forgot");
  const codeCheck = useCheck(turnstile, "recover");

  async function submitEmail(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const r = await forgotPasswordByEmail(address.trim(), mailCheck.result);
    setBusy(false);
    if (mailCheck.covered) mailCheck.spent();
    if (r.error) return setError(r.error);
    setSent(r.ack?.text ?? "If that address is confirmed on an account, a reset link is on its way.");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const problem = passwordProblem(next, again);
    if (problem) return setError(problem);
    setBusy(true);
    const r = await recoverAccount(name.trim(), code.trim(), next, codeCheck.result);
    setBusy(false);
    if (codeCheck.covered) codeCheck.spent();
    if (r.error || !r.ack?.ok) return setError(r.error ?? r.ack?.text ?? "The server didn't respond. Try again.");
    if (r.recoveryCode) setFresh(r.recoveryCode);
    else onDone("Sign in with your new password.");
  }

  // The password is changed: only the new code is left to show (account-ui-residuals: the form no longer lingers under it).
  if (fresh) {
    return (
      <div className="auth-card">
        <SysopBanner />
        <h2 className="auth-sub">Password Changed</h2>
        <RecoveryCodeNotice
          code={fresh}
          ackLabel="I Have Written It Down"
          onAck={() => onDone("Sign in with your new password. Your old recovery code no longer works.")}
        />
      </div>
    );
  }

  if (emailPack && route === "email") {
    return (
      <form className="auth-card" onSubmit={submitEmail}>
        <SysopBanner />
        <h2 className="auth-sub">Forgot Your Password?</h2>
        {sent ? (
          <p className="lobby-ok" role="status">{sent}</p>
        ) : (
          <>
            <p className="lobby-slot-note">Use the email address on your account</p>
            <div className="form-field">
              <label htmlFor="rec-email">Email Address</label>
              {/* cap: source packages/engine/src/net/server/email.ts an address is at most 254 characters (RFC 5321 path limit, an outside standard; the field only stops typing there) */}
              <input id="rec-email" type="email" value={address} onChange={(e) => setAddress(e.target.value)} required maxLength={254} autoComplete="email" autoFocus />
            </div>
            {mailCheck.widget}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="submit" className="btn" disabled={busy || !mailCheck.ready}>Send Reset Link</button>
          </>
        )}
        <p className="auth-footnote">
          {!sent && <><button type="button" className="link-btn" onClick={() => { setRoute("code"); setError(""); }}>Use Recovery Code</button>{" "}</>}
          <button type="button" className="link-btn" onClick={() => onDone("")}>Sign In</button>
        </p>
      </form>
    );
  }

  return (
    <form className="auth-card" onSubmit={submit}>
      <SysopBanner />
      <h2 className="auth-sub">Forgot Your Password?</h2>
      <div className="form-field">
        <label htmlFor="rec-name">Account Name</label>
        {/* cap: source packages/engine/src/net/server/account.ts:283 the server cuts an account name at 20 characters (slice(0, 20)) */}
        <input id="rec-name" value={name} onChange={(e) => onName(e.target.value)} required maxLength={20} autoComplete="username" autoFocus />
      </div>
      <div className="form-field">
        <label htmlFor="rec-code">Recovery Code</label>
        <input id="rec-code" value={code} onChange={(e) => setCode(e.target.value)} required autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
      </div>
      <div className="form-field">
        <label htmlFor="rec-new">New Password</label>
        <input id="rec-new" type="password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={12} autoComplete="new-password" />
        <p className="form-hint">At least 12 characters · A few words work well</p>
      </div>
      <div className="form-field">
        <label htmlFor="rec-again">Repeat New Password</label>
        <input id="rec-again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} required autoComplete="new-password" />
      </div>
      {codeCheck.widget}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="btn" disabled={busy || !codeCheck.ready}>Set New Password</button>
      <p className="auth-footnote">
        No code? Ask the sysop for a reset.{" "}
        <button type="button" className="link-btn" onClick={() => onDone("")}>Sign In</button>
        {emailPack && <><br /><button type="button" className="link-btn" onClick={() => { setRoute("email"); setError(""); }}>Reset by Email</button></>}
      </p>
    </form>
  );
}

interface SignupEmailProps {
  email: string;
  notices: boolean;
  onEmail: (v: string) => void;
  onNotices: (v: boolean) => void;
  /** SYS-platform-beta/email-mode-choice: false when email is optional. */
  required?: boolean;
}

/** Email pack on: the sign-up form asks for an address and offers (unticked) the server-news opt-in. */
export function SignupEmailFields({ email, notices, onEmail, onNotices, required = true }: SignupEmailProps) {
  return (
    <>
      <div className="form-field">
        <label htmlFor="email">{required ? "Email Address" : "Email Address (Optional)"}</label>
        {/* cap: source packages/engine/src/net/server/email.ts an address is at most 254 characters (RFC 5321 path limit, an outside standard; the field only stops typing there) */}
        <input id="email" type="email" value={email} onChange={(e) => onEmail(e.target.value)} required={required} maxLength={254} autoComplete="email" />
      </div>
      <div className="form-field form-check">
        <label htmlFor="notices">
          <input id="notices" type="checkbox" checked={notices} onChange={(e) => onNotices(e.target.checked)} /> Email Me Server Notices
        </label>
      </div>
    </>
  );
}

export function LoginPage() {
  const auth = useAuth();
  // A refused sign-in comes back here with its name and mode kept (account-ui-residuals).
  const [last] = useState(() => auth.takeLastAttempt());
  // SYS-platform-beta/email-code-signup: a reload keeps the code step (the ticket, not the password).
  const [step, setStep] = useState<CodeStepData | null>(() => loadCodeStep());
  const [username, setUsername] = useState(last?.name ?? (step?.purpose === "signup" ? step.name : ""));
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<AuthMode>(last?.mode ?? (step?.purpose === "signup" ? "create" : "login"));
  const [invite, setInvite] = useState("");
  // The server's invite gate (signupInfo); until it answers, the field is shown.
  const [inviteRequired, setInviteRequired] = useState(true);
  // Email (signupInfo.emailOffered / emailRequired): until the server says so, no email field and no reset-link route.
  const [emailOffered, setEmailOffered] = useState(false);
  const [emailRequired, setEmailRequired] = useState(false);
  // SYS-platform-beta/turnstile-option: the server's check, when on; null until signupInfo answers.
  const [turnstile, setTurnstile] = useState<TurnstileInfo | null>(null);
  const check = useCheck(turnstile, mode === "create" ? "create" : "login", mode === "login" && challengeNeeded(username));
  const [email, setEmail] = useState("");
  const [notices, setNotices] = useState(false);
  // SYS-platform-beta/privacy-story: the notice version the server states, and the sign-up tick.
  const [privacyVersion, setPrivacyVersion] = useState<number | undefined>(undefined);
  const [privacyTicked, setPrivacyTicked] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [note, setNote] = useState("");
  const [stepBusy, setStepBusy] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);
  const [stepNotice, setStepNotice] = useState<string | null>(null);
  const [stepReset, setStepReset] = useState(0);
  // The ticket of this browser's earlier pending sign-up (Wrong address?): the next create tells the server to drop it.
  const [replaces, setReplaces] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // SYS-platform-beta/account-stay-signed-in (owner s521: ticked by default); remembered per browser
  const [keep, setKeep] = useState(() => keepWanted());
  // Why the game page sent us back (e.g. "Session expired. Please sign in again.").
  const [error, setError] = useState(() => auth.takeNotice());
  const navigate = useNavigate();
  // account-stay-signed-in: this device was signed back in on its own while the form was up
  useEffect(() => {
    if (auth.username) navigate("/", { replace: true });
  }, [auth.username, navigate]);

  // Asked once, on arrival: the sign-in form too needs it now (the Turnstile level can cover a password sign-in).
  useEffect(() => {
    let live = true;
    void fetchSignupInfo().then((v) => {
      if (!live || v === null) return;
      setInviteRequired(v.inviteRequired);
      setEmailOffered(v.emailOffered);
      setEmailRequired(v.emailRequired);
      setTurnstile(v.turnstile ?? null);
      setPrivacyVersion(v.privacy?.version);
      rememberTurnstileInfo(v.turnstile ?? null);
    });
    return () => {
      live = false;
    };
  }, []);

  function leaveStep() {
    clearCodeStep();
    setStep(null);
    setStepError(null);
    setStepNotice(null);
    setStepBusy(false);
  }

  /** A right code, or a sign-up that needed none: the session is stored; the lobby connection takes over. */
  function signedIn(name: string, r: Extract<CodeReply, { kind: "session" }>) {
    clearCodeStep();
    setReplaces(null);
    auth.adoptSession(name, r.recoveryCode);
    navigate("/", { replace: true });
  }

  /** The answer to a code-step request (`confirm`, `resend`, `address`). */
  function onStepReply(r: CodeReply, current: CodeStepData, sent: boolean) {
    setStepBusy(false);
    if (r.kind === "session") return signedIn(current.name, r);
    if (r.kind === "sent") {
      const next: CodeStepData = { purpose: r.sent.purpose, ticket: r.sent.ticket, email: r.sent.email, expiresAt: r.sent.expiresAt, name: current.name };
      saveCodeStep(next);
      setStep(next);
      setStepError(null);
      // a resend to the same address; a first or changed address is named by the card itself (s410 local pass)
      setStepNotice(sent && next.email && next.email === current.email ? "We sent a new code." : null);
      setStepReset((k) => k + 1);
      return;
    }
    if (r.kind === "nack" && r.dead) {
      // The ticket is gone: back to the form (sign-up) or to sign-in, with the server's words.
      leaveStep();
      setMode(current.purpose === "signup" ? "create" : "login");
      setError(r.text);
      return;
    }
    setStepError(r.text);
    setStepReset((k) => k + 1);
  }

  function submitCode(code: string) {
    if (!step || stepBusy) return;
    setStepBusy(true);
    setStepError(null);
    setStepNotice(null);
    const current = step;
    void confirmCode(current.ticket, code).then((r) => onStepReply(r, current, false));
  }

  function newCode() {
    if (!step || stepBusy) return;
    setStepBusy(true);
    setStepError(null);
    const current = step;
    void resendCode(current.ticket).then((r) => onStepReply(r, current, true));
  }

  function sendAddress(addr: string) {
    if (!step || stepBusy) return;
    setStepBusy(true);
    setStepError(null);
    const current = step;
    void sendCodeAddress(current.ticket, addr).then((r) => onStepReply(r, current, true));
  }

  /** Wrong address?: back to the form with every field kept; the next create replaces this sign-up. */
  function wrongAddress() {
    if (!step) return;
    setReplaces(step.ticket);
    leaveStep();
    setMode("create");
    setError("");
  }

  /** The form's create with an address: the server mails a code and the step opens here (no account exists yet). */
  async function createWithCode(addr: string, skip?: CodeStepData) {
    const ticket = skip?.ticket ?? replaces ?? undefined;
    if (skip) {
      if (!username.trim() || !password) {
        // A reload kept the step, not the password.
        setReplaces(skip.ticket);
        leaveStep();
        setMode("create");
        setError("Type your password again, then press Create Account without an address.");
        return;
      }
      setStepBusy(true);
    } else setCreating(true);
    const r = await startSignup({
      name: username.trim(), password, ...(inviteRequired ? { invite: invite.trim() } : {}), email: addr, notices: skip ? false : notices,
      ...(privacyVersion !== undefined ? { privacyVersion } : {}), turnstile: check.result, ...(ticket ? { replaces: ticket } : {}),
    });
    setCreating(false);
    setStepBusy(false);
    if (check.covered) check.spent();
    if (check.result && "token" in check.result) markVisitChecked();
    if (r.kind === "sent") {
      setReplaces(null);
      const next: CodeStepData = { purpose: "signup", ticket: r.sent.ticket, email: r.sent.email, expiresAt: r.sent.expiresAt, name: username.trim() };
      saveCodeStep(next);
      setStep(next);
      setStepError(null);
      setStepNotice(null);
      return;
    }
    if (r.kind === "session") return signedIn(username.trim(), r);
    if (skip) {
      setReplaces(skip.ticket);
      leaveStep();
    }
    setError(r.text);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNote("");
    if (mode === "create" && !privacyTicked) {
      setError("Read the privacy notice and tick the box to create an account.");
      return;
    }
    if (mode === "create" && emailOffered && email.trim()) {
      void createWithCode(email.trim());
      return;
    }
    const err = auth.login(
      username, password, mode, inviteRequired ? invite : undefined, mode === "create" && emailOffered ? { address: email, notices, required: emailRequired } : undefined,
      check.result, mode === "create" ? privacyVersion : undefined,
    );
    if (err) {
      setError(err);
    } else {
      navigate("/", { replace: true });
    }
  }

  if (step) {
    return (
      <div className="auth-page">
        <CodeStepCard
          purpose={step.purpose}
          email={step.email}
          busy={stepBusy}
          error={stepError}
          notice={stepNotice}
          resetKey={stepReset}
          expiresAt={step.expiresAt}
          optional={!emailRequired}
          onCode={submitCode}
          onResend={newCode}
          onWrongAddress={wrongAddress}
          onSkip={() => void createWithCode("", step)}
          onAddress={sendAddress}
          onBack={() => { leaveStep(); setMode("login"); }}
        />
      </div>
    );
  }

  if (forgot) {
    return (
      <div className="auth-page">
        <ForgotPassword
          name={username}
          onName={setUsername}
          emailPack={emailOffered}
          turnstile={turnstile}
          onDone={(n) => {
            setForgot(false);
            setNote(n);
          }}
        />
      </div>
    );
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <SysopBanner />
        <p className="auth-tagline">A multiplayer text RPG in your browser</p>
        <LiveServerRates />
        <div className="auth-mode-toggle">
          <button
            type="button"
            className={`auth-mode-btn ${mode === "login" ? "active" : ""}`}
            onClick={() => { setMode("login"); setError(""); }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`auth-mode-btn ${mode === "create" ? "active" : ""}`}
            onClick={() => { setMode("create"); setError(""); }}
          >
            Create Account
          </button>
        </div>
        <div className="form-field">
          <label htmlFor="username">Account Name</label>
          <input
            id="username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoFocus
            required
            // cap: source packages/engine/src/net/server/account.ts:283 the server cuts an account name at 20 characters (slice(0, 20))
            maxLength={20}
            autoComplete="username"
          />
        </div>
        <div className="form-field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            // cap: source packages/engine/src/net/accountSettings.ts PASSWORD_MIN, the server's floor for a new password (12)
            minLength={mode === "create" ? 12 : undefined}
            autoComplete={mode === "create" ? "new-password" : "current-password"}
          />
          {mode === "create" && <p className="form-hint">At least 12 characters · A few words work well</p>}
        </div>
        {mode === "create" && inviteRequired && (
          <div className="form-field">
            <label htmlFor="invite">Invite Code</label>
            <input
              id="invite"
              type="text"
              value={invite}
              onChange={(e) => setInvite(e.target.value)}
              required
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
            />
          </div>
        )}
        {mode === "create" && emailOffered && <SignupEmailFields email={email} notices={notices} onEmail={setEmail} onNotices={setNotices} required={emailRequired} />}
        {mode === "create" && <PrivacyTick checked={privacyTicked} onChange={setPrivacyTicked} />}
        <div className="form-field form-check">
          <label htmlFor="keep">
            <input id="keep" type="checkbox" checked={keep} onChange={(e) => { setKeep(e.target.checked); setKeepWanted(e.target.checked); }} /> Keep Me Signed In on This Device
          </label>
        </div>
        {/* a fresh box per mode: a token is single use */}
        <div key={mode}>{check.widget}</div>
        {note && !error && <p className="lobby-ok" role="status">{note}</p>}
        {error && <p className="form-error">{error}</p>}
        <button type="submit" className="btn" disabled={creating || !check.ready || (mode === "create" && (!privacyTicked || (emailOffered && emailRequired && !email.trim())))}>
          {mode === "create" ? "Create Account" : "Sign In"}
        </button>
        {mode === "login" && (
          <p className="auth-footnote">
            <button type="button" className="link-btn" onClick={() => { setForgot(true); setError(""); }}>Forgot Password?</button>
          </p>
        )}
        {/* audit gap 7 + account-stay-signed-in: the engine's KEEP_IDLE_MS (30 d from the last sign-in, renewed by each one on its own: net/server/auth.ts rotateDeviceLogin) and KEEP_CAP_MS (90 d) in
            platform/deviceLogin.ts; without the box, the tab token (SESSION_TTL_MS, sessionStorage) ends with the tab */}
        <p className="auth-footnote form-hint">
          <b>Keep Me Signed In</b> lasts 30 days from your last sign-in. Shared computer: untick it, leave the Realm, and sign out.
        </p>
        <p className="auth-footnote">
          <Link to="/privacy">Privacy Notice</Link>
          {" · "}
          <Link to="/about">About</Link>
        </p>
      </form>
    </div>
  );
}
