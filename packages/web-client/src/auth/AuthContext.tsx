import {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  useEffect,
  type ReactNode,
} from "react";
import { clearSession, removeLegacyPassword, saveSession } from "./session.js";
import { markVisitChecked, parseTurnstileInfo, rememberTurnstileInfo, type TurnstileResult } from "./turnstile.js";
import { exchangeKept, hasKeptHint } from "./keptSignIn.js";
import { saveDeviceKey } from "./deviceKey.js";
import { EMBEDDED } from "../embedded/embedded.js";

export type AuthMode = "create" | "login";

/** What the first `auth` send needs. Held in memory only, and dropped once the server issues a session token. */
export interface PendingCredentials {
  password: string;
  invite: string;
  /** Email pack (signupInfo.emailRequired): the address and the news opt-in sent with a create. */
  email?: SignupEmail;
  /** SYS-platform-beta/turnstile-option: the check's token (or "widget could not load") sent with the first `auth`. */
  turnstile?: TurnstileResult;
  /** SYS-platform-beta/privacy-story: the notice version the sign-up box was ticked for. */
  privacyVersion?: number;
}

/** A create with email Required and a blank address is refused here; Optional lets a blank through (email-mode-choice). */
export function signupEmailRefusal(mode: AuthMode, email: SignupEmail | undefined): string | null {
  if (mode === "create" && email && email.required !== false && email.address.trim().length === 0) return "Enter an email address.";
  return null;
}

export interface SignupEmail {
  /** SYS-platform-beta/email-mode-choice: false when email is optional, so a blank address is allowed. Default true. */
  required?: boolean;
  address: string;
  notices: boolean;
}

interface AuthContextValue {
  /** account-stay-signed-in: the first load is still asking whether this device is kept signed in. */
  restoring: boolean;
  username: string | null;
  authMode: AuthMode | null;
  /** `invite` undefined: the server's invite gate is off (signupInfo), so none is asked for. */
  login: (username: string, password: string, mode: AuthMode, invite?: string, email?: SignupEmail, turnstile?: TurnstileResult | null, privacyVersion?: number) => string | null;
  /** `notice` is shown once on the login page (e.g. why the session ended). */
  logout: (notice?: string) => void;
  /** Returns the pending login-page notice and clears it. */
  takeNotice: () => string;
  /** The name and mode of the sign-in a notice is about (a refused sign-in keeps them for the form), then cleared. */
  takeLastAttempt: () => { name: string; mode: AuthMode } | null;
  /** The in-memory password (and invite code), or null once a session token has replaced it. */
  getCredentials: () => PendingCredentials | null;
  clearCredentials: () => void;
  /**
   * A right email code already signed this tab in (its session token is stored): start the lobby connection as a resumed
   * sign-in. `recoveryCode` is a new account's, shown once by the picker (SYS-platform-beta/email-code-signup).
   */
  adoptSession: (username: string, recoveryCode?: string) => void;
  /** The new account's recovery code `adoptSession` was given, until the picker has shown it. */
  getRecoveryCode: () => string | null;
  clearRecoveryCode: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [username, setUsername] = useState<string | null>(() => {
    removeLegacyPassword();
    return sessionStorage.getItem("username");
  });
  const [authMode, setAuthMode] = useState<AuthMode | null>(
    () => sessionStorage.getItem("authMode") as AuthMode | null,
  );
  // A ref, not state or storage: the password must not outlive the first sign-in, and clearing it must not re-run the connection.
  const credentialsRef = useRef<PendingCredentials | null>(null);
  const noticeRef = useRef("");
  const recoveryRef = useRef<string | null>(null);
  const lastAttemptRef = useRef<{ name: string; mode: AuthMode } | null>(null);

  const login = useCallback((name: string, pw: string, mode: AuthMode, invite?: string, email?: SignupEmail, turnstile?: TurnstileResult | null, privacyVersion?: number): string | null => {
    const trimmed = name.trim();
    if (trimmed.length === 0) return "Enter your account name.";
    if (trimmed.length > 20) return "Account name: 20 characters at most.";
    if (pw.length === 0) return "Enter your password.";
    if (mode === "create" && invite !== undefined && invite.trim().length === 0) return "Enter an invite code.";
    const emailRefusal = signupEmailRefusal(mode, email);
    if (emailRefusal) return emailRefusal;
    // A token from an earlier sign-in must not pre-empt this password.
    clearSession();
    sessionStorage.setItem("username", trimmed);
    sessionStorage.setItem("authMode", mode);
    credentialsRef.current = {
      password: pw, invite: (invite ?? "").trim(),
      ...(mode === "create" && email ? { email: { address: email.address.trim(), notices: email.notices } } : {}),
      ...(turnstile ? { turnstile } : {}),
      ...(mode === "create" && privacyVersion !== undefined ? { privacyVersion } : {}),
    };
    if (turnstile && "token" in turnstile) markVisitChecked(); // this page load has had its check; resumes need none
    setUsername(trimmed);
    setAuthMode(mode);
    return null;
  }, []);

  const logout = useCallback((notice = "") => {
    noticeRef.current = notice;
    // Only with a notice: a plain sign-out on a shared screen leaves the form empty.
    const name = sessionStorage.getItem("username");
    const mode = sessionStorage.getItem("authMode");
    lastAttemptRef.current = notice && name ? { name, mode: mode === "create" ? "create" : "login" } : null;
    sessionStorage.removeItem("username");
    sessionStorage.removeItem("authMode");
    clearSession();
    credentialsRef.current = null;
    setUsername(null);
    setAuthMode(null);
  }, []);

  const takeLastAttempt = useCallback(() => {
    const a = lastAttemptRef.current;
    lastAttemptRef.current = null;
    return a;
  }, []);
  const takeNotice = useCallback(() => {
    const n = noticeRef.current;
    noticeRef.current = "";
    return n;
  }, []);
  const adoptSession = useCallback((name: string, recoveryCode?: string) => {
    sessionStorage.setItem("username", name);
    sessionStorage.setItem("authMode", "login");
    credentialsRef.current = null;
    recoveryRef.current = recoveryCode ?? null;
    setUsername(name);
    setAuthMode("login");
  }, []);
  // SYS-platform-beta/account-stay-signed-in: a page with no tab token trades this device's kept sign-in for one. Until that
  // answers (first load only), the protected page waits instead of flashing the sign-in form.
  // web-client-embedded-play: the sandbox play page signs in with its ticket only; it never trades a kept sign-in.
  const [restoring, setRestoring] = useState(() => !username && !EMBEDDED && hasKeptHint());
  useEffect(() => {
    if (username || EMBEDDED) return;
    let live = true;
    void exchangeKept().then((k) => {
      if (!live) return;
      if (k) {
        saveSession({ token: k.token, expiresAt: k.expiresAt });
        saveDeviceKey(k.name, k.deviceKey);
        rememberTurnstileInfo(parseTurnstileInfo(k.turnstile));
        adoptSession(k.name);
      }
      setRestoring(false);
    });
    return () => {
      live = false;
      setRestoring(false);
    };
  }, [username, adoptSession]);

  const getRecoveryCode = useCallback(() => recoveryRef.current, []);
  const clearRecoveryCode = useCallback(() => {
    recoveryRef.current = null;
  }, []);
  const getCredentials = useCallback(() => credentialsRef.current, []);
  const clearCredentials = useCallback(() => {
    credentialsRef.current = null;
  }, []);

  return (
    <AuthContext.Provider value={{ username, restoring, authMode, login, logout, takeNotice, takeLastAttempt, getCredentials, clearCredentials, adoptSession, getRecoveryCode, clearRecoveryCode }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
