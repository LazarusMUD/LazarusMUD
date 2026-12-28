import type { ButtonHTMLAttributes, CSSProperties, FormEvent, ReactNode, Ref } from "react";
import { REQUEST_CONTACT_MAX, REQUEST_KINDS, REQUEST_TEXT_MAX, fmtDay, kindLabel } from "../../hooks/accountFormat.js";
import type { AccountAck, PlayerRequestItem, RequestKind } from "../../hooks/useGameConnection.js";
import { ManualLink } from "../../components/ManualLink.js";
import "../../skins/vellum/dialogs.css";

/**
 * The book's small dialogs (SYS-platform-beta/vellum-small-dialogs, owner s806: Lazarus in its own look, nothing only recoloured).
 * Each Original dialog keeps its state and its words (DeathSheet, BugReportModal, ContactSysop, Onboarding) and, while the book
 * is open (`useSkin().id === "vellum"`), draws through one of the views here instead of its `.card`: a paper slip with a rubric
 * head, the body in the book's text face and stamps in the foot. The `.term-overlay` wrapper stays: it only places the dialog
 * (over the game text on a computer, over the screen on a phone) and carries the roles. Colours are the root tokens of
 * skins/vellum/surfaces.css, so Slate and Dark need no rules of its own.
 */

/** A stamp: the book's button. `main` is the filled one. */
export function Stamp({ main, className, ...rest }: { main?: boolean; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...rest} className={`vls-stamp${main ? " vls-main" : ""}${className ? ` ${className}` : ""}`} />;
}

interface SlipProps {
  /** The rubric head; none on the death slip. */
  title?: ReactNode;
  titleId?: string;
  /** The stamps, main one last (it sits at the right edge). */
  foot?: ReactNode;
  /** Left of the stamps (the tour's count). */
  footNote?: ReactNode;
  kind?: string;
  children?: ReactNode;
  onSubmit?: (e: FormEvent) => void;
  label?: string;
  slipRef?: Ref<HTMLDivElement>;
  style?: CSSProperties;
}

/** The paper slip every small dialog is written on. A form when it has `onSubmit`. */
export function VellumSlip({ title, titleId, foot, footNote, kind, children, onSubmit, label, slipRef, style }: SlipProps) {
  const inner = (
    <>
      {title !== undefined && <h2 id={titleId} className="vls-head">{title}</h2>}
      <div className="vls-body" data-scroll="">{children}</div>
      {(foot || footNote) && (
        <div className="vls-foot">
          {footNote && <span className="vls-footnote">{footNote}</span>}
          <span className="vls-stamps">{foot}</span>
        </div>
      )}
    </>
  );
  const cls = `vls${kind ? ` vls-${kind}` : ""}`;
  if (onSubmit) return <form className={cls} onSubmit={onSubmit} aria-label={label} style={style}>{inner}</form>;
  return <div className={cls} ref={slipRef} style={style}>{inner}</div>;
}

/** The permadeath slip: at the foot of the game text, no scrim, so the death text stays readable. */
export function DeathSlip({ onBack }: { onBack: () => void }) {
  return (
    <VellumSlip kind="death" foot={<Stamp main autoFocus onClick={onBack}>Back to Characters</Stamp>}>
      <p className="vls-lead">Your character is gone.</p>
    </VellumSlip>
  );
}

export interface BugSlipProps {
  titleId: string;
  text: string;
  setText: (v: string) => void;
  max: number;
  sending: boolean;
  done: { ok: boolean; text: string } | null;
  offline: boolean;
  areaRef: Ref<HTMLTextAreaElement>;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

export function BugSlip(p: BugSlipProps) {
  return (
    <VellumSlip
      kind="bug"
      title="Report a Bug"
      titleId={p.titleId}
      onSubmit={p.onSubmit}
      foot={
        <>
          <Stamp onClick={p.onClose}>{p.done?.ok ? "Close" : "Cancel"}</Stamp>
          {!p.done?.ok && <Stamp main type="submit" disabled={p.text.trim().length === 0 || p.sending}>Send Bug Report</Stamp>}
        </>
      }
    >
      {p.done ? (
        <p className={p.done.ok ? "vls-said" : "vls-said vls-bad"} role="status">{p.done.text}</p>
      ) : (
        <textarea
          ref={p.areaRef}
          className="vls-ruled"
          aria-labelledby={p.titleId}
          placeholder="What happened? What did you expect?"
          value={p.text}
          maxLength={p.max}
          onChange={(e) => p.setText(e.target.value)}
          disabled={p.sending}
        />
      )}
      {p.offline && !p.done && <p className="vls-note">Not connected: your report will be sent when the game reconnects.</p>}
    </VellumSlip>
  );
}

export interface SysopSlipProps {
  kind: RequestKind;
  setKind: (k: RequestKind) => void;
  text: string;
  setText: (v: string) => void;
  contact: string;
  setContact: (v: string) => void;
  busy: boolean;
  result: AccountAck | null;
  requests?: PlayerRequestItem[] | null;
  requestsError?: string | null;
  /** The cursor goes to the end of a text started elsewhere (Chat's Report). */
  cursorToEnd: boolean;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

const firstLine = (text: string): string => {
  const l = text.split("\n")[0].trim();
  return l.length > 80 ? `${l.slice(0, 79)}…` : l;
};

function RequestRow({ r }: { r: PlayerRequestItem }) {
  return (
    <li className="vls-req">
      <span className="vls-req-top"><strong>#{r.id} {kindLabel(r.kind)}</strong><time>{fmtDay(r.createdAt)}</time></span>
      <span className="vls-req-text">{firstLine(r.text)}</span>
      {r.status === "closed" && (
        <span className="vls-req-reply">
          {r.reply ? `Sysop: ${r.reply}` : r.kind === "bug" ? "Closed. Thank you for reporting it." : "Closed without a reply."}
        </span>
      )}
    </li>
  );
}

/** Message Sysop from the game, with My Requests under it (Open first, Closed folded away: owner s370). */
export function SysopSlip(p: SysopSlipProps) {
  const open = p.requests?.filter((r) => r.status === "open") ?? [];
  const closed = p.requests?.filter((r) => r.status !== "open") ?? [];
  return (
    <VellumSlip
      kind="sysop"
      title="Message Sysop"
      label="Message Sysop"
      onSubmit={p.onSubmit}
    >
      <label htmlFor="req-kind">What Is It About?</label>
      <select id="req-kind" value={p.kind} onChange={(e) => p.setKind(e.target.value as RequestKind)} disabled={p.busy}>
        {REQUEST_KINDS.map((k) => (
          <option key={k.kind} value={k.kind}>{k.label}</option>
        ))}
      </select>
      <label htmlFor="req-text">Message</label>
      <textarea id="req-text" className="vls-ruled" value={p.text} maxLength={REQUEST_TEXT_MAX} onChange={(e) => p.setText(e.target.value)} disabled={p.busy} autoFocus rows={5}
        onFocus={(e) => { if (p.cursorToEnd) e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length); }} />
      <label htmlFor="req-contact">How to Reach You</label>
      <input id="req-contact" value={p.contact} maxLength={REQUEST_CONTACT_MAX} onChange={(e) => p.setContact(e.target.value)} autoComplete="off" disabled={p.busy} />
      <p className="vls-note">Optional. Only the sysop sees this.</p>
      {p.result && (
        <p className={p.result.ok ? "vls-said vls-good" : "vls-said vls-bad"} role={p.result.ok ? "status" : "alert"}>{p.result.text}</p>
      )}
      <div className="vls-foot vls-foot-in">
        <span className="vls-stamps">
          <Stamp onClick={p.onClose}>{p.result?.ok ? "Close" : "Cancel"}</Stamp>
          <Stamp main type="submit" disabled={p.busy || p.text.trim().length === 0}>Send</Stamp>
        </span>
      </div>
      {p.requests !== undefined && (
        <section className="vls-reqs" aria-label="My Requests">
          <h3 className="vls-rub">My Requests</h3>
          {p.requestsError ? (
            <p className="vls-said vls-bad" role="alert">{p.requestsError}</p>
          ) : p.requests === null ? (
            <p className="vls-note">Loading…</p>
          ) : p.requests.length === 0 ? (
            <p className="vls-note">No requests yet.</p>
          ) : (
            <>
              <h4 className="vls-sub">Open ({open.length})</h4>
              {open.length === 0 ? (
                <p className="vls-note">Nothing open.</p>
              ) : (
                <ul className="vls-reqlist" aria-label="Open Requests">{open.map((r) => <RequestRow key={`${r.kind}-${r.id}`} r={r} />)}</ul>
              )}
              {closed.length > 0 && (
                <details className="vls-closed">
                  <summary className="vls-sub">Closed ({closed.length})</summary>
                  <ul className="vls-reqlist" aria-label="Closed Requests">{closed.map((r) => <RequestRow key={`${r.kind}-${r.id}`} r={r} />)}</ul>
                </details>
              )}
            </>
          )}
        </section>
      )}
    </VellumSlip>
  );
}

/** The first-entry slip. */
export function WelcomeSlip({ titleId, tourRef, onTour, onLater }: { titleId: string; tourRef: Ref<HTMLButtonElement>; onTour: () => void; onLater: () => void }) {
  return (
    <VellumSlip
      kind="welcome"
      title="Welcome"
      titleId={titleId}
      foot={
        <>
          <Stamp onClick={onLater}>Not Now</Stamp>
          <Stamp main ref={tourRef} onClick={onTour}>Show Tour</Stamp>
        </>
      }
    >
      <p>The game is a classic MUD (multi-user dungeon). This client adds optional extras.</p>
    </VellumSlip>
  );
}

export interface TourSlipProps {
  titleId: string;
  title: string;
  text: string;
  manual?: string;
  onManual?: (id: string) => void;
  at: number;
  of: number;
  /** The control's box on screen. */
  rect: { left: number; top: number; width: number; height: number };
  style: CSSProperties;
  cardRef: Ref<HTMLDivElement>;
  nextRef: Ref<HTMLButtonElement>;
  onClose: () => void;
  onBack: () => void;
  onNext: () => void;
}

/** One step of the tour: a ring in the book's ink round the control and a slip beside it. */
export function TourSlip(p: TourSlipProps) {
  const last = p.at === p.of - 1;
  return (
    <>
      <div className="tour-shield" />
      <div className="vls-ring" style={{ left: p.rect.left - 4, top: p.rect.top - 4, width: p.rect.width + 8, height: p.rect.height + 8 }} aria-hidden="true" />
      <VellumSlip
        kind="tour"
        title={p.title}
        titleId={p.titleId}
        slipRef={p.cardRef}
        style={p.style}
        footNote={<>{p.at + 1} of {p.of}</>}
        foot={
          <>
            <Stamp onClick={p.onClose}>Not Now</Stamp>
            <Stamp disabled={p.at === 0} onClick={p.onBack}>Back</Stamp>
            <Stamp main ref={p.nextRef} onClick={p.onNext}>{last ? "Done" : "Next"}</Stamp>
          </>
        }
      >
        <p>{p.text}</p>
        {p.manual && <ManualLink id={p.manual} onOpen={p.onManual} />}
      </VellumSlip>
    </>
  );
}
