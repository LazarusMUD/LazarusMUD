/**
 * SYS-platform-beta/web-client-embedded-play: the screens the sandbox play page shows in place of the account ones.
 * No sign-in form, no character list, no Account or Sign Out: the page's ticket signs it in, and a fresh page brings a fresh ticket.
 */
import { useEffect, useRef } from "react";
import { useAuth } from "../auth/AuthContext.js";
import { EMBEDDED, playReload } from "./embedded.js";

/**
 * Play Ended: the page's sign-in has ended (its ticket was spent or ran out, or the sandbox stopped: a 4401/4404 close). Reload asks
 * the editor for a fresh page (`playReload`).
 */
export function EmbeddedEnded({ reload = () => playReload(window) }: { reload?: () => void }) {
  const { takeNotice } = useAuth();
  const notice = useRef<string | null>(null);
  if (notice.current === null) notice.current = takeNotice();
  return (
    <div className="auth-page">
      <div className="auth-card">
        <h2>Play Ended</h2>
        {notice.current && <p className="form-error">{notice.current}</p>}
        <p>Press Reload to play again.</p>
        <button type="button" className="btn" onClick={reload}>
          Reload
        </button>
      </div>
    </div>
  );
}

/**
 * In place of the character list: on arrival the page enters its one character at once; after the character leaves (`quit`,
 * a death's return, an idle hang-up) it offers the way back in.
 */
export function EmbeddedLobby({ left, onEnter }: { left: boolean; onEnter: () => void }) {
  const entered = useRef(false);
  useEffect(() => {
    if (left || entered.current) return;
    entered.current = true;
    onEnter();
  }, [left, onEnter]);
  if (!left) {
    return (
      <div className="connection-status">
        <div className="spinner" />
        <p>Entering the Realm…</p>
      </div>
    );
  }
  return (
    <div className="auth-page">
      <div className="auth-card">
        <p>You left the Realm.</p>
        <button type="button" className="btn" onClick={() => onEnter()}>
          Enter the Realm
        </button>
      </div>
    </div>
  );
}

/** The sandbox marker (editor-experience §17.5 item 4, look a pending the owner's pick): a band across the top of the page. */
export function SandboxStrip() {
  if (!EMBEDDED) return null;
  return (
    <div className="sandbox-strip" role="status">
      <span>{EMBEDDED.label ? `Sandbox: ${EMBEDDED.label}` : "Sandbox"}</span>
    </div>
  );
}
