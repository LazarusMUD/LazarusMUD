import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useEscapeLayer } from "./escapeLayer.js";
import { notices } from "../announcements/announcements.js";
import { Icon } from "./Icon.js";
import { useKeepInViewport } from "./keepInViewport.js";

/**
 * SYS-platform-beta/admin-announcements: the top bar's notices. Shows once a broadcast has arrived; an unread count until
 * opened; the list holds the full text of each (newest first). No modal: play goes on. On the desktop it is a bell with the
 * count (`bell`, P28 owner s689); the list is the same.
 */
export function NoticesButton({ bell = false }: { bell?: boolean } = {}) {
  const s = useSyncExternalStore(notices.subscribe, notices.get, notices.get);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useKeepInViewport(listRef, open);

  useEffect(() => {
    if (!open) return;
    notices.markRead();
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open, s.items.length]);
  useEscapeLayer(() => setOpen(false), { open, ref: rootRef, focus: false }); // the topmost layer closes on Esc (escapeLayer.ts)

  if (!s.items.length) return null;
  return (
    <div ref={rootRef} className="notices">
      <button
        type="button"
        className={`tbtn notices-btn${bell ? " notices-bell" : ""}${s.unread ? " unread" : ""}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={s.unread ? `Notices, ${s.unread} unread` : "Notices"}
        onClick={() => setOpen((o) => !o)}
        title={bell ? "Notices" : undefined}
      >
        <Icon name={bell ? "bell" : "message"} size={16} className="tb-ico" />
        {bell ? null : "Notices"}{s.unread ? <span className="notices-count">{s.unread}</span> : null}
      </button>
      {open && (
        <div ref={listRef} className="settings notices-list" role="dialog" aria-label="Notices">
          <h4>Notices</h4>
          <ul>
            {[...s.items].reverse().map((a) => (
              <li key={`${a.id}:${a.at}`}>
                <time className="muted">{new Date(a.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time> {a.text}
              </li>
            ))}
          </ul>
          <button type="button" className="tbtn" onClick={() => { notices.clear(); setOpen(false); }}>
            Clear Notices
          </button>
        </div>
      )}
    </div>
  );
}
