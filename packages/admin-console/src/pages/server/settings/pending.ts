// The saved-but-not-in-use state, shared by every Server › Settings sub-page (owner s405: one Apply for every card).
// One read of GET /api/settings, kept here so a Save on one sub-page shows its waiting settings on all of them, and
// re-read when the game server restarts (what is now in use changed).
import { useEffect, useSyncExternalStore } from "react";
import { api, errText } from "../../../lib/api";
import { onEngineRestart } from "../../../lib/store";
import { isSettingsData, type SettingsData } from "../../../lib/server-settings";
import { toast } from "../../../kit";

let data: SettingsData | null = null;
let loaded = false;
/** Why the first read failed (null once read): the cards say it instead of grey bars (SYS-platform-beta/console-skeleton-failed-first-read). */
let error: string | null = null;
const subs = new Set<() => void>();
const emit = () => { for (const f of subs) f(); };

/** The settings as last read (null until read), for readers outside React (the console search). */
export const settingsNow = (): SettingsData | null => data;

export const setSettingsData = (d: SettingsData) => { data = d; loaded = true; error = null; emit(); };

export async function loadSettings(): Promise<void> {
  try {
    setSettingsData(await api(isSettingsData, "/api/settings"));
  } catch (e) {
    if (data) toast(`Settings: ${errText(e)}`, true);
    else { error = errText(e); emit(); }
  }
}

onEngineRestart(() => { if (loaded) void loadSettings(); });

/** The settings (null until read), whether the server has them (`configured`), and why the first read failed (`error`);
 *  reads them when a sub-page opens. */
export function useSettings(): { data: SettingsData | null; configured: boolean; error: string | null } {
  const sub = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
  const d = useSyncExternalStore(sub, () => data);
  const err = useSyncExternalStore(sub, () => error);
  useEffect(() => { void loadSettings(); }, []);
  return { data: d, configured: !!d?.configured, error: err };
}
