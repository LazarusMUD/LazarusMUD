import { EMBEDDED } from "../../embedded/embedded.js";
import { CONNECTION_CLOSED } from "../../hooks/connectionText.js";
import type { ConnectionState } from "../../hooks/useGameConnection.js";

// The character view's connection screens, split out of CharacterView (audit CA-4).

/** Before the first connection: the game could not be reached. */
export function GameUnreachable({ message, onReconnect, onSignOut }: { message: string; onReconnect: () => void; onSignOut: () => void }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <h2>Game Unreachable</h2>
        <p className="form-error">{message}</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" onClick={onReconnect}>
            Reconnect
          </button>
          {!EMBEDDED && (
            <button className="btn btn-secondary" onClick={onSignOut}>
              Sign Out
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Before the first connection: the full-page spinner. */
export function Connecting({ signingIn }: { signingIn: boolean }) {
  return (
    <div className="connection-status">
      <div className="spinner" />
      <p>
        {signingIn ? "Signing you in…" : "Connecting to the game server…"}
      </p>
    </div>
  );
}

/**
 * After the first connection the game screen stays mounted through drops and reconnects (scrollback kept): this card sits
 * over it while the socket is down.
 */
export function ConnectionCard({ state, held = false, lost = null, active, onReconnect, onLeave }: { state: ConnectionState; /** Open, but nothing comes back (linkWatch.ts). */ held?: boolean; /** What may not have reached the game (linkWatch.ts `lostLinesText`). */ lost?: string | null; active: boolean; onReconnect: () => void; onLeave: () => void }) {
  return (
    <div className="term-overlay" role="alertdialog" aria-label="Connection">
      <div className="card">
        {state.status === "restarting" ? (
          <>
            {/* C3 (edge-restart-without-drop): shown at once; the socket stays open and resumes by itself */}
            <div className="spinner" />
            <p>The world is restarting…</p>
            {state.notSent && <p>Your last command was not sent.</p>}
          </>
        ) : held || state.status === "authenticating" || state.status === "idle" ? (
          <>
            <div className="spinner" />
            <p>Reconnecting…</p>
            {lost && <p>{lost}</p>}
          </>
        ) : (
          <>
            <p>Connection Lost</p>
            {lost && <p>{lost}</p>}
            {state.status === "error" && state.message !== CONNECTION_CLOSED && (
              <p className="error">{state.message}</p>
            )}
            <div className="card-btns">
              <button className="tbtn primary" onClick={onReconnect} autoFocus={active}>
                Reconnect
              </button>
              {/* client-disconnect-card-leave-not-sign-out (owner s687): back to the lobby, the account still signed in; it is not a quit:
                  the server holds the character as for any dropped link (N11, errors-notices-fact-lost-card-leave) */}
              <button className="tbtn" onClick={onLeave}>
                Back to Characters
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
