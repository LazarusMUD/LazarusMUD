import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CHAT_SEEN_EVERY, EMPTY_CHAT, addLine, channelFromLine, clearChat, closePerson, freshChat, openPerson, loadSeen, linesAfter, loadSession, mergePending, saveSeen, sessionOver, saveChat, setChannel, toggleMute, totalUnread,
  viewTab, visibleTabs, type ChatState, type TabId,
} from "./chatLog.js";
import type { ChatFeed } from "./feed.js";
import { chatShownKey, loadChatShown, loadGeo, saveChatShown, saveGeo, type ChatGeo } from "./chatWindow.js";
import { shareSave, subscribeSaves } from "../storage/storeSync.js";
import { useForgotten } from "../storage/worldReset.js";

/** The pane's store and actions for one character view. */
export interface ChatApi {
  state: ChatState;
  tabs: TabId[];
  /** Every shown, unmuted tab's unread (the Chat buttons' count). */
  total: number;
  select(tab: TabId): void;
  toggleMute(tab: TabId): void;
  close(tab: TabId): void;
  /** The tab strip's +: opens (or reopens) a person's tab by the name typed and shows it (chat-fixed-channel-tabs). */
  openPerson(name: string): void;
  /** The tab on screen in a visible pane, or null: lines for it do not light it, and showing it clears its count. */
  setViewing(tab: TabId | null): void;
  /** Forgets this character's chat (a new character took the name). */
  reset(): void;
  /** The pane's Clear: no lines, counts or person tabs (mutes stay). */
  clear(): void;
}

/** How long after a change the chat is written to browser storage (a burst of lines is one write). */
const SAVE_DELAY = 800;

/**
 * SYS-platform-beta/client-chat-pane: the Chat pane's lines, tabs, unread counts and mutes for one character, fed by the stream
 * tap's `ChatFeed`. Kept per account and character in this browser, so a reload or a reconnect keeps them. Lines that arrive
 * before the character's name is known are kept and added to its stored chat once it is.
 *
 * A new play session starts empty (owner s433): while `connected`, the time is noted every few seconds and when the page
 * goes; a load or a reconnect more than 30 minutes after it clears the lines, counts and person tabs (`CHAT_SESSION_GAP`).
 */
export function useChat(account: string | null, character: string, feed: ChatFeed, connected: boolean, now: () => number = Date.now, inGang = false): ChatApi {
  const [held, setHeld] = useState(() => ({ character, state: loadSession(account, character, now()) }));
  let state = held.state;
  // The last state written to browser storage (a burst of changes is one write, below).
  const saved = useRef<ChatState | null>(null);
  // Who the pane last rendered for, and with what (the hand-over below writes to the account that held it).
  const latest = useRef({ account, character, state });
  /** The last line that came from storage: the ones after it are this connection's. */
  const loadedSeq = useRef(state.seq);
  if (held.character !== character) {
    // Another character (or none, as a socket starts over) takes the pane. The one leaving is written now, with every change
    // it had, even one that came in the same batch as the hand-over (a reconnect's session clear does) and so never reached
    // the timed write.
    if (held.character && held.state !== saved.current && held.state !== EMPTY_CHAT) {
      saved.current = held.state;
      saveChat(latest.current.account, held.character, held.state);
    }
    const stored = loadSession(account, character, now());
    loadedSeq.current = stored.seq;
    state = held.character === "" ? mergePending(stored, held.state) : stored;
    setHeld({ character, state });
  }
  const viewing = useRef<TabId | null>(null);
  const update = useCallback((fn: (s: ChatState) => ChatState) => setHeld((h) => {
    const next = fn(h.state);
    return next === h.state ? h : { ...h, state: next };
  }), []);
  // reset-world: the lines kept for an earlier character of this name go; what this connection said so far stays.
  useForgotten(() => update((s) => linesAfter(s, loadedSeq.current)));

  const clock = useRef(now);
  clock.current = now;
  useEffect(() => feed.subscribe((e) => {
    if (e.kind === "chat") update((s) => addLine(s, e.tag, e.text, clock.current(), viewing.current, e.announce));
    else {
      const n = channelFromLine(e.text);
      if (n !== null) update((s) => setChannel(s, n));
    }
  }), [feed, update]);

  // Written a moment after a change, and at once when the page goes.
  latest.current = { account, character, state };
  useEffect(() => {
    if (!character || state === EMPTY_CHAT || state === saved.current) return;
    const t = setTimeout(() => {
      saved.current = state;
      saveChat(account, character, state);
    }, SAVE_DELAY);
    return () => clearTimeout(t);
  }, [account, character, state]);
  useEffect(() => {
    const flush = () => {
      const { account: a, character: c, state: s } = latest.current;
      if (!c || s === EMPTY_CHAT || s === saved.current) return;
      saved.current = s;
      saveChat(a, c, s);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const select = useCallback((tab: TabId) => {
    update((s) => (viewing.current !== null ? viewTab(s, tab) : s.tab === tab ? s : { ...s, tab }));
    if (viewing.current !== null) viewing.current = tab;
  }, [update]);
  const setViewing = useCallback((tab: TabId | null) => {
    viewing.current = tab;
    if (tab !== null) update((s) => viewTab(s, tab));
  }, [update]);
  const mute = useCallback((tab: TabId) => update((s) => toggleMute(s, tab)), [update]);
  const close = useCallback((tab: TabId) => update((s) => closePerson(s, tab)), [update]);
  const open = useCallback((name: string) => update((s) => openPerson(s, name)), [update]);
  const clear = useCallback(() => update(freshChat), [update]);

  // The session clock. The first connection for a character was checked when its chat was loaded; a later one (a
  // reconnect) checks the time noted before the drop. Then the time is noted while connected.
  const checked = useRef<string | null>(null);
  useEffect(() => {
    if (!connected || !account || !character) return;
    const key = `${account}\n${character.toLowerCase()}`;
    if (checked.current === key && sessionOver(loadSeen(account, character), clock.current())) update(freshChat);
    checked.current = key;
    const note = () => saveSeen(account, character, clock.current());
    note();
    const timer = setInterval(note, CHAT_SEEN_EVERY);
    window.addEventListener("pagehide", note);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", note);
    };
  }, [connected, account, character, update]);
  const reset = useCallback(() => {
    clearChat(latest.current.account, latest.current.character);
    saved.current = EMPTY_CHAT;
    update(() => EMPTY_CHAT);
  }, [update]);

  return useMemo(() => {
    // Gang shows only while the character is in a gang; a stored pick of a tab not shown falls back to All.
    const tabs = visibleTabs(state, inGang);
    return {
      state: tabs.includes(state.tab) ? state : { ...state, tab: "all" as const },
      tabs,
      total: totalUnread(state, inGang),
      select,
      toggleMute: mute,
      close,
      openPerson: open,
      setViewing,
      reset,
      clear,
    };
  }, [state, inGang, select, mute, close, open, setViewing, reset, clear]);
}

/**
 * Settings → Show Chat for the signed-in account, in this browser. Every mounted character view follows a change at once
 * (storage/storeSync.ts).
 */
export function useChatShown(account: string | null): [boolean, (shown: boolean) => void] {
  const [held, setHeld] = useState(() => ({ account, shown: loadChatShown(account) }));
  const shown = held.account === account ? held.shown : loadChatShown(account);
  if (held.account !== account) setHeld({ account, shown });
  const [origin] = useState(() => ({}));
  useEffect(() => {
    if (!account) return;
    return subscribeSaves(chatShownKey(account), origin, (v) => setHeld({ account, shown: v !== false }));
  }, [account, origin]);
  const set = useCallback((next: boolean) => {
    saveChatShown(account, next);
    setHeld({ account, shown: next });
    if (account) shareSave(chatShownKey(account), next, origin);
  }, [account, origin]);
  return [shown, set];
}

/** The desktop window's place, size and Hide state for the account (saved once a move, resize or Hide ends). */
export function useChatGeo(account: string | null): [ChatGeo | null, (geo: ChatGeo, save: boolean) => void] {
  const [geo, setGeo] = useState(() => loadGeo(account));
  const onGeo = useCallback((next: ChatGeo, save: boolean) => {
    setGeo(next);
    if (save) saveGeo(account, next);
  }, [account]);
  return [geo, onGeo];
}
