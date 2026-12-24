// Toasts: a short message at the bottom of the screen for results that have no button to sit under.
import { useSyncExternalStore } from "react";
import { withLogsLink } from "./LogsLink";

type Toast = { id: number; text: string; err: boolean };
let toasts: Toast[] = [];
let next = 1;
const subs = new Set<() => void>();
const emit = () => { for (const f of subs) f(); };

export function toast(text: string, err = false): void {
  const id = next++;
  toasts = [...toasts, { id, text, err }];
  emit();
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); emit(); }, err ? 12000 : 6000);
}

export function Toasts() {
  const list = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => <div key={t.id} className={`toast${t.err ? " err" : ""}`}>{withLogsLink(t.text)}</div>)}
    </div>
  );
}
