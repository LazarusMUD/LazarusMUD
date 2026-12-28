import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { useEscapeLayer } from "./escapeLayer.js";
import { useSkin } from "../skins/index.js";
import { Stamp, VellumSlip } from "../interface/vellum/VellumDialogs.js";
import { namesList, whoColor, type LeaveRow } from "../companions/companions.js";

/** The question before a leave (companions.md §8 "Leaving"). */
export type LeaveAsk =
  | { kind: "signout"; names: string[] }
  | { kind: "leave"; current: string; names: string[] };

interface AskProps {
  ask: LeaveAsk;
  /** Leave with every character in the window (and sign out after, for `signout`). */
  onAll: () => void;
  /** Leave the Realm with the one on screen only. */
  onThis: () => void;
  onCancel: () => void;
}

/**
 * Sign out with characters online (SYS-platform-beta/companions-signout-guard): "Leave all and sign out" / Cancel, so
 * they quit as the game's own exit instead of standing in reconnect grace. Leave the Realm with alts online
 * (SYS-platform-beta/companions-leave-all): this one / all / Cancel.
 */
export function LeaveAsk({ ask, onAll, onThis, onCancel }: AskProps) {
  useEscape(onCancel);
  const names = namesList(ask.names);
  const several = ask.names.length > 1;
  return (
    <div className="term-overlay controls-overlay" role="dialog" aria-label="Leave the Realm" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      {ask.kind === "signout" ? (
        <LeaveCard title="Sign Out" buttons={<><LeaveButton main onClick={onAll}>Leave All and Sign Out</LeaveButton><LeaveButton onClick={onCancel}>Cancel</LeaveButton></>}>
          <p>
            {names} {several ? "are" : "is"} still in the Realm. Signing out alone leaves {several ? "them" : "it"} there
            for 30 seconds by default, open to attack.
          </p>
        </LeaveCard>
      ) : (
        <LeaveCard title="Leave the Realm" buttons={<><LeaveButton onClick={onThis}>Leave With {ask.current}</LeaveButton><LeaveButton main onClick={onAll}>Leave With All {ask.names.length + 1}</LeaveButton><LeaveButton onClick={onCancel}>Cancel</LeaveButton></>}>
          <p>{names} {several ? "are" : "is"} also in the Realm.</p>
        </LeaveCard>
      )}
    </div>
  );
}

interface ProgressProps {
  rows: LeaveRow[];
  signOut: boolean;
  onRetry: (key: number) => void;
  onSwitch: (key: number) => void;
  /** Sign out now: the characters still here stay for the reconnect grace, as a dropped connection does. */
  onSignOutNow: () => void;
  onClose: () => void;
}

/** Each quit's progress: the game's countdown (its dots), and an attack's interrupt or the mortal-wound refusal. */
export function LeaveProgress({ rows, signOut, onRetry, onSwitch, onSignOutNow, onClose }: ProgressProps) {
  useEscape(onClose);
  const stopped = rows.some((r) => r.state === "interrupted" || r.state === "refused" || r.state === "offline");
  return (
    <div className="term-overlay controls-overlay" role="dialog" aria-label="Leaving the Realm">
      <LeaveCard title={signOut ? "Leaving and Signing Out" : "Leaving the Realm"} buttons={<>
        {signOut && stopped && <LeaveButton onClick={onSignOutNow}>Sign Out Anyway</LeaveButton>}
        <LeaveButton onClick={onClose}>{signOut ? "Cancel Sign Out" : "Close"}</LeaveButton>
      </>}>
        <ul className="characters-list" aria-live="polite">
          {rows.map((r) => (
            <li key={r.key} className="characters-row" data-leave={r.state} style={{ borderColor: whoColor(r.slot) }}>
              <div className="characters-info">
                <span className="characters-name">{r.name}</span>
                <span className={r.state === "interrupted" || r.state === "refused" ? "characters-note" : "characters-status"}>{r.text}</span>
              </div>
              {(r.state === "interrupted" || r.state === "refused") && (
                <div className="characters-actions">
                  <button type="button" className="tbtn" onClick={() => onRetry(r.key)}>Try Again</button>
                  <button type="button" className="tbtn" onClick={() => onSwitch(r.key)}>Switch to {r.name}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </LeaveCard>
    </div>
  );
}

/** A leave dialog's button: Original's `.tbtn` (`main` = filled), or the book's stamp while the book is open. */
export function LeaveButton({ main, onClick, children }: { main?: boolean; onClick: () => void; children: ReactNode }) {
  if (useSkin().id === "vellum") return <Stamp main={main} onClick={onClick}>{children}</Stamp>;
  return <button type="button" className={main ? "tbtn primary" : "tbtn"} onClick={onClick}>{children}</button>;
}

/**
 * A leave dialog's card: Original's `.card` (buttons in the order given), or, while the book is open, the book's paper slip
 * (SYS-platform-beta/vellum-characters-panel; VellumDialogs.tsx), same words, its main stamp last (the slip's right edge, as
 * every book dialog).
 */
export function LeaveCard({ title, buttons, children }: { title: string; buttons: ReactNode; children: ReactNode }) {
  if (useSkin().id === "vellum") {
    const all = Children.toArray(buttons).flatMap((b) => (isValidElement<{ children?: ReactNode }>(b) && b.type === Fragment ? Children.toArray(b.props.children) : [b]));
    const isMain = (b: ReactNode) => isValidElement<{ main?: boolean }>(b) && b.props.main === true;
    return <VellumSlip kind="leave" title={title} foot={[...all.filter((b) => !isMain(b)), ...all.filter(isMain)]}>{children}</VellumSlip>;
  }
  return (
    <div className="card leave-card">
      <h3>{title}</h3>
      {children}
      <div className="card-btns">{buttons}</div>
    </div>
  );
}

/** Esc closes the dialog when it is the topmost layer (escapeLayer.ts). */
function useEscape(on: () => void) {
  useEscapeLayer(on);
}

/**
 * Leave the Realm with a run going and autopilot available (owner s477): hand the run to autopilot, or stop it and leave as
 * the game's own exit. "Autopilot" opens the autopilot sheet.
 */
export function RunLeaveAsk({ name, onAutopilot, onLeave, onCancel }: { name: string; onAutopilot: () => void; onLeave: () => void; onCancel: () => void }) {
  useEscape(onCancel);
  return (
    <div className="term-overlay controls-overlay" role="dialog" aria-label="Leave the Realm" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <LeaveCard title="Leave the Realm" buttons={<><LeaveButton main onClick={onAutopilot}>Autopilot</LeaveButton><LeaveButton onClick={onLeave}>Stop and Leave</LeaveButton><LeaveButton onClick={onCancel}>Cancel</LeaveButton></>}>
        <p>{name} is on a run. <b>Autopilot</b> can keep it going.</p>
      </LeaveCard>
    </div>
  );
}
