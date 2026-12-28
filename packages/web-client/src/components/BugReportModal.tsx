import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useEscapeLayer } from "./escapeLayer.js";
import { parseServerMessage } from "@lazarus/protocol/serverMessage";
import { BUILD_ID } from "../config.js";
import { useSkin } from "../skins/index.js";
import { ackIsFor, bugReportFrame, enqueueBugReport, newBugRef } from "../hooks/bugOutbox.js";
import { BugSlip } from "../interface/vellum/VellumDialogs.js";
import type { BugReportAutomation } from "./bugReportAutomation.js";

/** Told to the player when a report could not go out at once. */
export const SAVED_TEXT = "Saved. It will be sent when the game reconnects.";
export const NOT_SAVED_TEXT = "Not saved. Press Send again when the game reconnects.";

// cap: source packages/engine/src/platform/bugReports.ts:15 BUG_TEXT_MAX 4000, what the server keeps of a report's text
export const BUG_REPORT_MAX = 4000;
/** How many of the terminal's latest plain-text lines ride along with a report. */
export const RECENT_LINES = 100;

interface BugReportModalProps {
  /** The live socket; null while disconnected (the report is then saved and sent on reconnect). */
  ws: WebSocket | null;
  /** The signed-in account: the saved-report list is kept per account. */
  account: string;
  /** The lines the terminal showed, already stripped of ANSI (the stream tap's buffer). */
  lines: string[];
  /** What the page's drivers were doing (SYS-platform-beta/bug-report-automation-state); read once, at Send. */
  automation?: () => BugReportAutomation;
  onClose: () => void;
}

/**
 * Tester intake (SYS-platform-beta/tester-intake): sends a `bugReport` with what only the browser
 * knows, shows the server's `bugReportAck`, then closes. It is platform chrome, not a game
 * command, and it sits in the terminal's overlay so the command line never sees its keystrokes.
 */
export function BugReportModal({ ws, account, lines, automation, onClose }: BugReportModalProps) {
  const skin = useSkin();
  const [text, setText] = useState("");
  const [status, setStatus] = useState<{ kind: "idle" | "sending" } | { kind: "done"; ok: boolean; text: string }>({ kind: "idle" });
  // What was sent and is waiting for its ack: if the socket drops first, it is saved instead of lost.
  const pending = useRef<{ ref: string; text: string; client: Record<string, unknown>; writtenAt: string } | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();

  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!ws) return;
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== "string" || !event.data.includes('"bugReportAck"')) return;
      try {
        const msg = parseServerMessage(event.data);
        if (msg?.type !== "bugReportAck") return;
        // Only our own send's answer: a saved report flushing on reconnect gets its ack on this socket too.
        if (!pending.current || !ackIsFor(msg, pending.current.ref)) return;
        pending.current = null;
        setStatus({ kind: "done", ok: !!msg.ok, text: String(msg.text ?? "") });
      } catch { /* not for us */ }
    };
    const onDrop = () => {
      const p = pending.current;
      if (!p) return;
      pending.current = null;
      const kept = enqueueBugReport(account, p);
      setStatus({ kind: "done", ok: kept, text: kept ? SAVED_TEXT : NOT_SAVED_TEXT });
    };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("close", onDrop);
    return () => {
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("close", onDrop);
    };
  }, [ws, account]);

  // A failed send leaves the form open so the text isn't lost; a filed report closes after the ack is read.
  useEffect(() => {
    if (status.kind !== "done" || !status.ok) return;
    const t = setTimeout(onClose, 2500);
    return () => clearTimeout(t);
  }, [status, onClose]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (body.length === 0) return;
    // Captured now, so the lines before a drop are in the report whenever it is sent.
    const client = {
      skin: skin.id,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      userAgent: navigator.userAgent,
      build: BUILD_ID,
      recentLines: lines.slice(-RECENT_LINES),
      ...(automation ? { automation: automation() } : {}),
    };
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      const kept = enqueueBugReport(account, { text: body, client, writtenAt: new Date().toISOString() });
      setStatus({ kind: "done", ok: kept, text: kept ? SAVED_TEXT : NOT_SAVED_TEXT });
      return;
    }
    const ref = newBugRef();
    pending.current = { ref, text: body, client, writtenAt: new Date().toISOString() };
    ws.send(bugReportFrame(body, client, ref));
    setStatus({ kind: "sending" });
  };

  const done = status.kind === "done" ? status : null;
  const escRef = useRef<HTMLDivElement>(null);
  useEscapeLayer(onClose, { ref: escRef }); // Esc closes it wherever focus is (escapeLayer.ts)
  return (
    <div
      className="term-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={escRef}
    >
      {skin.id === "vellum" ? (
        // the book draws its own slip (vellum-small-dialogs)
        <BugSlip titleId={titleId} text={text} setText={setText} max={BUG_REPORT_MAX} sending={status.kind === "sending"} done={done} offline={!ws}
          areaRef={areaRef} onSubmit={submit} onClose={onClose} />
      ) : <form className="card bugreport" onSubmit={submit}>
        <p id={titleId}>Report a Bug</p>
        {done ? (
          <p className={done.ok ? "" : "error"} role="status">{done.text}</p>
        ) : (
          <textarea
            ref={areaRef}
            aria-labelledby={titleId}
            placeholder="What happened? What did you expect?"
            value={text}
            maxLength={BUG_REPORT_MAX}
            onChange={(e) => setText(e.target.value)}
            disabled={status.kind === "sending"}
          />
        )}
        {!ws && !done && <p className="hint">Not connected: your report will be sent when the game reconnects.</p>}
        <div className="card-btns">
          {!(done?.ok) && (
            <button
              type="submit"
              className="tbtn primary"
              disabled={text.trim().length === 0 || status.kind === "sending"}
            >
              Send Bug Report
            </button>
          )}
          <button type="button" className="tbtn" onClick={onClose}>
            {done?.ok ? "Close" : "Cancel"}
          </button>
        </div>
      </form>}
    </div>
  );
}
