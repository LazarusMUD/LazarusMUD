// Load something when a page opens, with a reload for after an action. Pages keep their own data; only what several
// pages and the top bar share lives in lib/store.ts.
import { useCallback, useEffect, useRef, useState } from "react";
import { errText } from "../lib/api";
import { useDoneSeq } from "../lib/store";

export interface Loaded<T> { data: T | undefined; error: string | undefined; loading: boolean; reload: () => Promise<void>; first: boolean }

/**
 * `fresh` (default true, SYS-platform-beta/console-instant-reads): re-read when an admin row finishes or the game server's
 * channel comes back (store `doneSeq`), keeping the last data on screen meanwhile. Off for a costly read no write changes.
 * `loading` is true on every read; a card shows its skeleton only while there is no data yet (`first`).
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = [], every?: number, fresh = true): Loaded<T> {
  const doneSeq = useDoneSeq();
  const seq = fresh ? doneSeq : 0;
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const d = await load();
      if (alive.current) { setData(d); setError(undefined); }
    } catch (e) {
      if (alive.current) setError(errText(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [...deps, seq]);
  useEffect(() => {
    alive.current = true;
    void reload();
    const t = every ? setInterval(() => { if (!document.hidden) void reload(); }, every) : undefined;
    return () => { alive.current = false; clearInterval(t); };
  }, [reload, every]);
  return { data, error, loading, reload, first: loading && data === undefined && error === undefined };
}
