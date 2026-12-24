/**
 * SYS-platform-beta/mudplay-hidden-tab-alerts (owner pick 6 "adopt", opt-in, s772): while this tab is hidden, a tell or the
 * character's health dropping low can play a chime and/or show the device's own pop-up. Both are off until the player turns
 * them on (Settings > Screen and Keys). Saved for this browser, not the account: it is about this device.
 *
 * What counts (mmud/docs/ideas/client-study-mudplay-s770.md, "Built"):
 * - a tell: a chat line tagged `telepath` that is not your own (chat/chatTag.ts). The game has no page delivery (the engine's
 *   `page` only toggles the Pager setting, commands/prefs.ts), so a tell is the one private message there is;
 * - low health: HP falling below a third (companions.ts `LOW_HP`, the same line the companion alerts use), once per fall: it
 *   re-arms only when HP is back at a third or more.
 * - the inactivity alert (StillThereCard.tsx, long-wait-hung-up-inactive): once each time it comes up, or if it is already up as
 *   the tab is hidden.
 * Nothing fires while the tab is seen; the pop-up says only what the game already said (the tell's line, "Your health is low.") or the client's own alert.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ChatFeed } from "../chat/feed.js";
import type { ChatTag } from "../chat/chatTag.js";
import { LOW_HP } from "../companions/companions.js";

export interface AwayPrefs { chime: boolean; popup: boolean }
const KEY = "lazarusmud.awayAlerts";
const OFF: AwayPrefs = { chime: false, popup: false };
/** One tell alert per this long: a burst of tells is one chime. */
// cap: engineering quiet spell between tell alerts
export const TELL_QUIET_MS = 5000;

export function loadAwayPrefs(store?: Pick<Storage, "getItem">): AwayPrefs {
  try {
    // The localStorage read sits inside the try: a blocked-storage getter throws on read (skins.spec "blocked storage").
    const v = JSON.parse((store ?? globalThis.localStorage)?.getItem(KEY) ?? "null") as Partial<AwayPrefs> | null;
    return { chime: v?.chime === true, popup: v?.popup === true };
  } catch {
    return OFF;
  }
}

let current: AwayPrefs | null = null;
const listeners = new Set<() => void>();
export function saveAwayPrefs(next: AwayPrefs): void {
  current = next;
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(next)); } catch { /* private mode: kept for this page only */ }
  for (const l of listeners) l();
}
const snapshot = () => (current ??= loadAwayPrefs());
export function useAwayPrefs(): AwayPrefs {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, snapshot, snapshot);
}

export interface AwayAlert { kind: "tell" | "lowHp" | "inactive"; title: string; body: string }

/** The decisions, without the browser: what to alert on, given whether the tab is hidden. */
export class AwayWatch {
  private lastTell = -Infinity;
  private low = false;
  private inactiveTold = false;
  onChat(tag: ChatTag, text: string, hidden: boolean, now: number): AwayAlert | null {
    if (tag.ch !== "telepath" || tag.mine || !hidden) return null;
    if (now - this.lastTell < TELL_QUIET_MS) return null;
    this.lastTell = now;
    return { kind: "tell", title: tag.who ? `Tell from ${tag.who}` : "Tell", body: text.trim() };
  }
  onHp(hp: number, maxHp: number, hidden: boolean): AwayAlert | null {
    if (!(maxHp > 0)) return null;
    const low = hp / maxHp < LOW_HP;
    const fell = low && !this.low;
    this.low = low;
    return fell && hidden ? { kind: "lowHp", title: "Low Health", body: "Your health is low." } : null;
  }
  onInactive(up: boolean, hidden: boolean): AwayAlert | null {
    if (!up) this.inactiveTold = false;
    if (!up || !hidden || this.inactiveTold) return null;
    this.inactiveTold = true;
    return { kind: "inactive", title: "Still There?", body: "You will be logged out soon for inactivity." };
  }
}

/** A short two-note chime from Web Audio (no sound file). Browsers allow it once the page has had a click or key. */
let audio: AudioContext | null = null;
export function playChime(): void {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    void ctx.resume();
    const t = ctx.currentTime;
    for (const [i, f] of [880, 1320].entries()) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.2, t + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.18);
      o.stop(t + i * 0.18 + 0.32);
    }
  } catch { /* no audio here: the pop-up (if on) still shows */ }
}

/** Whether this browser can show a pop-up at all, and what the player answered. */
export function popupPermission(): NotificationPermission | "unsupported" {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

/**
 * The pop-up for an alert. `who`: the character's given name when several are open in the page (null with one): the pop-up
 * then says whose it is, and one character's never replaces another's of the same kind (the browser keeps one per tag).
 */
export function popupOf(a: AwayAlert, who: string | null): { title: string; body: string; tag: string } {
  return who ? { title: a.title, body: `${who}: ${a.body}`, tag: `lazarusmud-${a.kind}-${who.toLowerCase()}` }
    : { title: a.title, body: a.body, tag: `lazarusmud-${a.kind}` };
}

/**
 * Shows the pop-up. `show`: brings its character's view on screen (null with one open); a click on the pop-up brings the page
 * forward and then that character, so the player lands on the one the alert was about, not on whichever was shown last.
 */
export function showPopup(a: AwayAlert, who: string | null, show: (() => void) | null = null): void {
  if (popupPermission() !== "granted") return;
  try {
    const p = popupOf(a, who);
    const n = new Notification(p.title, { body: p.body, tag: p.tag });
    n.onclick = () => { window.focus(); show?.(); n.close(); };
  } catch { /* Android Chrome wants a service worker for this; nothing shows */ }
}

/** Mounted once per character view: listens to its chat feed, its HP and its inactivity alert. `who`: see `popupOf`; `show`: see `showPopup`. */
export function useAwayAlerts(feed: ChatFeed, hp: number, maxHp: number, inactive = false, who: string | null = null, show: (() => void) | null = null): void {
  const prefs = useAwayPrefs();
  const showRef = useRef(show);
  showRef.current = show;
  const watch = useRef(new AwayWatch());
  const fire = (a: AwayAlert | null) => {
    if (!a) return;
    if (prefs.chime) playChime();
    if (prefs.popup) showPopup(a, who, () => showRef.current?.());
  };
  const fireRef = useRef(fire);
  fireRef.current = fire;
  const on = prefs.chime || prefs.popup;
  useEffect(() => {
    if (!on) return;
    return feed.subscribe((e) => {
      if (e.kind === "chat") fireRef.current(watch.current.onChat(e.tag, e.text, document.visibilityState === "hidden", Date.now()));
    });
  }, [feed, on]);
  useEffect(() => {
    // Always tracked (so turning alerts on mid-fight doesn't count a health already low as a fall); fires only when on.
    const a = watch.current.onHp(hp, maxHp, document.visibilityState === "hidden");
    if (on) fireRef.current(a);
  }, [hp, maxHp, on]);
  useEffect(() => {
    if (!on || !inactive) return void watch.current.onInactive(false, false);
    const look = () => fireRef.current(watch.current.onInactive(true, document.visibilityState === "hidden"));
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [inactive, on]);
}
