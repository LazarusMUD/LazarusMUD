import { useRef, useState, type FormEvent } from "react";
import { useEscapeLayer } from "./escapeLayer.js";
import { REQUEST_CONTACT_MAX, REQUEST_KINDS, REQUEST_TEXT_MAX, fmtDay, kindLabel } from "../hooks/accountFormat.js";
import { useSkin } from "../skins/index.js";
import { SysopSlip } from "../interface/vellum/VellumDialogs.js";
import type { AccountAck, PlayerRequestItem, RequestKind } from "../hooks/useGameConnection.js";

interface ContactSysopProps {
  /** Send one request; resolves to the server's `accountAck`. */
  onSubmit: (kind: RequestKind, text: string, contact: string) => Promise<AccountAck>;
  /** The player's own requests, with the sysop's replies. Loaded by the parent. */
  requests?: PlayerRequestItem[] | null;
  requestsError?: string | null;
  onClose: () => void;
  /** Wrapper style: the picker card or the in-game overlay card. */
  variant: "picker" | "game";
  /** A request started elsewhere (the Chat pane's Report: "Report a player" with the line). */
  initialKind?: RequestKind;
  initialText?: string;
}

const firstLine = (text: string): string => {
  const l = text.split("\n")[0].trim();
  return l.length > 80 ? `${l.slice(0, 79)}…` : l;
};

/** "Message Sysop": kind, text, optional way to reach the player. */
export function ContactSysop({ onSubmit, requests, requestsError, onClose, variant, initialKind, initialText }: ContactSysopProps) {
  const [kind, setKind] = useState<RequestKind>(initialKind ?? "account");
  const [text, setText] = useState(initialText ?? "");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AccountAck | null>(null);
  const picker = variant === "picker";
  const book = useSkin().id === "vellum" && !picker; // the book draws its own slip (vellum-small-dialogs); the lobby's card is not this one

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    const ack = await onSubmit(kind, body, contact.trim());
    setBusy(false);
    setResult(ack);
    if (ack.ok) setText("");
  }

  // Open first, then Closed folded away (owner s370: one flat list read as if everything were still open).
  const row = (r: PlayerRequestItem) => (
    <li key={`${r.kind}-${r.id}`} className="lobby-slot">
      <div className="lobby-slot-info">
        <strong>#{r.id} {kindLabel(r.kind)}</strong>
        <span className="lobby-slot-detail">{fmtDay(r.createdAt)}</span>
        <span className="lobby-slot-detail">{firstLine(r.text)}</span>
        {r.status === "closed" && (
          <span className="lobby-slot-detail">
            {r.reply ? `Sysop: ${r.reply}` : r.kind === "bug" ? "Closed. Thank you for reporting it." : "Closed without a reply."}
          </span>
        )}
      </div>
    </li>
  );
  const open = requests?.filter((r) => r.status === "open") ?? [];
  const closed = requests?.filter((r) => r.status !== "open") ?? [];
  const myRequests = (
    <>
      <h2>My Requests</h2>
      {requestsError ? (
        <p className="lobby-delete-error" role="alert">{requestsError}</p>
      ) : requests === null || requests === undefined ? (
        <p>Loading…</p>
      ) : requests.length === 0 ? (
        <p className="lobby-slot-note">No requests yet.</p>
      ) : (
        <>
          <h3 className="requests-head">Open ({open.length})</h3>
          {open.length === 0 ? (
            <p className="lobby-slot-note">Nothing open.</p>
          ) : (
            <ul className="lobby-slots" aria-label="Open Requests">{open.map(row)}</ul>
          )}
          {closed.length > 0 && (
            <details className="requests-closed">
              <summary className="requests-head">Closed ({closed.length})</summary>
              <ul className="lobby-slots" aria-label="Closed Requests">{closed.map(row)}</ul>
            </details>
          )}
        </>
      )}
    </>
  );

  const form = (
    <form className={picker ? "lobby-delete" : "card bugreport"} style={picker ? undefined : { maxHeight: "calc(100dvh - 48px)", overflowY: "auto" }} data-scroll={picker ? undefined : ""} onSubmit={submit} aria-label="Message Sysop">
      {picker ? <h2>Message Sysop</h2> : <p>Message Sysop</p>}
      <label htmlFor="req-kind">What Is It About?</label>
      <select id="req-kind" value={kind} onChange={(e) => setKind(e.target.value as RequestKind)} disabled={busy}>
        {REQUEST_KINDS.map((k) => (
          <option key={k.kind} value={k.kind}>{k.label}</option>
        ))}
      </select>
      <label htmlFor="req-text">Message</label>
      <textarea id="req-text" value={text} maxLength={REQUEST_TEXT_MAX} onChange={(e) => setText(e.target.value)} disabled={busy} autoFocus rows={5}
        onFocus={(e) => { if (initialText) e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length); }} />
      <label htmlFor="req-contact">How to Reach You</label>
      <input id="req-contact" value={contact} maxLength={REQUEST_CONTACT_MAX} onChange={(e) => setContact(e.target.value)} autoComplete="off" disabled={busy} />
      <p className="lobby-slot-note">Optional. Only the sysop sees this.</p>
      {result && (
        <p className={result.ok ? "lobby-ok" : "lobby-delete-error"} role={result.ok ? "status" : "alert"}>{result.text}</p>
      )}
      <div className={picker ? "lobby-slot-actions" : "card-btns"}>
        <button type="submit" className={picker ? "btn" : "tbtn primary"} disabled={busy || text.trim().length === 0}>
          Send
        </button>
        <button type="button" className={picker ? "btn btn-secondary" : "tbtn"} onClick={onClose}>
          {result?.ok ? "Close" : "Cancel"}
        </button>
      </div>
      {!picker && requests !== undefined && myRequests}
    </form>
  );

  const escRef = useRef<HTMLDivElement>(null);
  useEscapeLayer(onClose, { ref: escRef, open: !picker }); // Esc closes it wherever focus is (escapeLayer.ts)
  if (!picker) {
    return (
      <div ref={escRef} className="term-overlay" role="dialog" aria-modal="true" aria-label="Message Sysop">
        {book ? (
          <SysopSlip kind={kind} setKind={setKind} text={text} setText={setText} contact={contact} setContact={setContact} busy={busy} result={result}
            requests={requests} requestsError={requestsError} cursorToEnd={!!initialText} onSubmit={submit} onClose={onClose} />
        ) : form}
      </div>
    );
  }
  return (
    <section className="lobby-realm" aria-label="Message Sysop">
      {form}
      {myRequests}
    </section>
  );
}
