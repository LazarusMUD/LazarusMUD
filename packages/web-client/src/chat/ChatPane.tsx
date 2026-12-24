import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { lineCount } from "./lineLimit.js";
import { LineCounter } from "./LineCounter.js";
import { Icon } from "../components/Icon.js";
import {
  CHANNEL_CHIP, isPersonTab, lineTime, lineTimeSeconds, linesOf, personName, showsTime, splitWho, sendBlocked, sendCommandFor, sendHint, sendPlaceholder, sendPrefix, tabLabel, type ChatLine,
} from "./chatLog.js";
import { clampGeo, shownGeo, type ChatGeo } from "./chatWindow.js";
import { latestLift } from "../stream/backscroll.js";
import type { ChatApi } from "./useChat.js";
import { isIgnored, type IgnoreApi } from "./useIgnore.js";
import { chatText, downloadText, saveFileName } from "../interface/saveText.js";
import "./chat.css";

/**
 * SYS-platform-beta/client-chat-pane (mmud/docs/ideas/client-chat-pane.md, owner s431): the Chat pane. A second view of the
 * game's chat lines, never a filter: the terminal keeps every line. Desktop: a floating window (candidate C) the player moves,
 * resizes and hides. Phone: a drawer the Chat button opens over the bottom of the screen (at most about 38% of its height).
 * Each send is the vanilla command the player could type, sent through the same path as the command line.
 */

export interface ChatBodyProps {
  chat: ChatApi;
  /** Sends one command as if typed (the view's `playerSend` path). */
  send: (command: string) => void;
  /** The game is connected and accepts input. */
  canSend: boolean;
  /** Report one line to the sysop (Message Sysop, Report a player). */
  onReport: (line: ChatLine) => void;
  /** The account's ignore list (chat-ignore-player): Ignore beside Report, on every line with a speaker. */
  ignore: IgnoreApi;
  /** The phone drawer: bigger touch targets, and the input never under 16px. */
  phone?: boolean;
}

/** "You: text" / "You → Name: text" for your own line whose game text hides your words (the tag's `said`); null otherwise. */
export function ownWords(line: ChatLine): string | null {
  if (!line.mine || !line.said) return null;
  return line.who ? `You → ${line.who}: ${line.said}` : `You: ${line.said}`;
}

const clock = lineTimeSeconds;

function Tabs({ chat }: { chat: ChatApi }) {
  const { state, tabs } = chat;
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [state.tab]);
  // One line that scrolls sideways (owner s434, chat-pane-tab-wrap): an arrow at each end with more tabs past it, with a dot
  // when a tab out of sight there has new lines.
  const [more, setMore] = useState<StripMore>(NO_MORE);
  const [asking, setAsking] = useState(false);
  const measure = useCallback(() => {
    const el = strip.current;
    if (el) setMore((was) => sameMore(was, stripMore(el)) ? was : stripMore(el));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const el = strip.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  const page = (dir: -1 | 1) => {
    const el = strip.current;
    if (el) el.scrollBy({ left: dir * Math.max(60, el.clientWidth * 0.7), behavior: "smooth" });
  };
  return (
    <>
    <div className="chat-tabbar">
    {more.left && <MoreArrow side="left" unread={more.leftNew} onPage={() => page(-1)} />}
    <div
      ref={strip}
      className="chat-tabs"
      role="tablist"
      aria-label="Chat Tabs"
      onScroll={measure}
      onWheel={(e) => {
        // A mouse wheel turns the strip sideways; a trackpad's own sideways swipe is left alone.
        if (e.deltaY !== 0 && Math.abs(e.deltaX) < Math.abs(e.deltaY)) e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      {tabs.map((t, i) => {
        const n = state.unread[t] ?? 0;
        const sel = t === state.tab;
        const muted = state.muted.includes(t);
        const label = tabLabel(state, t);
        const person = isPersonTab(t);
        const first = person && !isPersonTab(tabs[i - 1] ?? "all");
        return (
          <span key={t} className="chat-tabwrap" data-first-person={first ? "" : undefined}>
            <button
              role="tab"
              type="button"
              className="chat-tab"
              aria-selected={sel}
              data-muted={muted ? "" : undefined}
              title={muted ? `${label}: muted` : undefined}
              onClick={() => chat.select(t)}
            >
              {person && <span className="at" aria-hidden="true">@</span>}
              {label}
              {n > 0 && !sel && <span className="n" aria-label={`${n} new`}>{n > 99 ? "99+" : n}</span>}
            </button>
            {person && (
              <button type="button" className="chat-tabx" aria-label={`Close ${label}`} title={`Close ${label}`} onClick={() => chat.close(t)}>
                <Icon name="x" size={16} />
              </button>
            )}
          </span>
        );
      })}
    </div>
    {more.right && <MoreArrow side="right" unread={more.rightNew} onPage={() => page(1)} />}
    <button
      type="button"
      className="chat-tabadd"
      aria-label="Telepath Someone"
      title="Telepath Someone"
      aria-expanded={asking}
      onClick={() => setAsking((a) => !a)}
    >
      <Icon name="plus" size={16} />
    </button>
    </div>
    {asking && <PersonAsk chat={chat} onDone={() => setAsking(false)} />}
    </>
  );
}

/**
 * The tab strip's + (owner s641, chat-fixed-channel-tabs): asks for one name and opens that person's tab, where the send box
 * telepaths them (`/Name text`). Who is on is the game's answer to the telepath, never the client's guess.
 */
function PersonAsk({ chat, onDone }: { chat: ChatApi; onDone: () => void }) {
  const [name, setName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const ok = personName(name) !== null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    chat.openPerson(name);
    onDone();
  };
  return (
    <form className="chat-ask" onSubmit={submit}>
      <label htmlFor="chat-ask-name">Telepath who?</label>
      <input
        id="chat-ask-name"
        ref={input}
        value={name}
        // cap: source packages/engine/src/net/creation.ts:63 a full name is given 10 + space + family 18 = 29 (DLL)
        maxLength={29}
        autoComplete="off"
        autoCapitalize="words"
        enterKeyHint="go"
        placeholder="Name"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onDone();
        }}
      />
      <button type="button" className="chat-btn" onClick={onDone}>Cancel</button>
      <button type="submit" className="chat-btn" data-primary="" disabled={!ok}>Open</button>
    </form>
  );
}

interface StripMore {
  left: boolean;
  right: boolean;
  /** A tab out of sight on that side has a count. */
  leftNew: boolean;
  rightNew: boolean;
}
const NO_MORE: StripMore = { left: false, right: false, leftNew: false, rightNew: false };
const sameMore = (a: StripMore, b: StripMore) => a.left === b.left && a.right === b.right && a.leftNew === b.leftNew && a.rightNew === b.rightNew;

/** Which ends of the strip have tabs past them, and whether one of those has new lines. */
export function stripMore(el: HTMLElement): StripMore {
  const max = el.scrollWidth - el.clientWidth;
  if (max <= 1) return NO_MORE;
  const r = el.getBoundingClientRect();
  let leftNew = false;
  let rightNew = false;
  el.querySelectorAll<HTMLElement>(".chat-tabwrap").forEach((w) => {
    if (!w.querySelector(".n")) return;
    const t = w.getBoundingClientRect();
    if (t.left < r.left + 1) leftNew = true;
    if (t.right > r.right - 1) rightNew = true;
  });
  return { left: el.scrollLeft > 1, right: el.scrollLeft < max - 1, leftNew, rightNew };
}

/** An end of the tab strip with more tabs past it: a fade, an arrow, and a dot for new lines. Press it to scroll that way. */
function MoreArrow({ side, unread, onPage }: { side: "left" | "right"; unread: boolean; onPage: () => void }) {
  const label = `More tabs to the ${side}${unread ? ", with new lines" : ""}`;
  return (
    <button type="button" tabIndex={-1} className="chat-tabmore" data-side={side} aria-label={label} title={label} onClick={onPage}>
      <Icon name="chev" size={16} className={side === "left" ? "flip" : undefined} />
      {unread && <span className="dot" aria-hidden="true" />}
    </button>
  );
}

/** Ignore, or Stop Ignoring once the name is on the list: the same button undoes a slip. The line stays picked, so it shows. */
function IgnoreButton({ who, ignore }: { who: string; ignore: IgnoreApi }) {
  const on = isIgnored(ignore, who);
  return (
    <button
      type="button"
      className="chat-report"
      aria-label={on ? `Stop ignoring ${who}` : `Ignore ${who}`}
      disabled={!ignore.ready}
      onClick={(e) => {
        e.stopPropagation();
        if (on) ignore.remove(who);
        else ignore.add(who);
      }}
    >
      {on ? "Stop Ignoring" : "Ignore"}
    </button>
  );
}

function Log({ chat, onReport, ignore }: Pick<ChatBodyProps, "chat" | "onReport" | "ignore">) {
  const { state } = chat;
  const tab = state.tab;
  const lines = linesOf(state, tab);
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [picked, setPicked] = useState<number | null>(null);
  // A new tab starts at its latest line; new lines follow unless the player scrolled up to read.
  useLayoutEffect(() => {
    stuck.current = true;
    setPicked(null);
  }, [tab]);
  const last = lines.length ? lines[lines.length - 1]!.seq : 0;
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [last, tab]);
  // The log's own size changes too (the on-screen keyboard, the book's divider): the newest line stays in sight.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { if (stuck.current) el.scrollTop = el.scrollHeight; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const label = tabLabel(state, tab);
  return (
    <div
      ref={ref}
      className="chat-log"
      role="log"
      aria-label={`${label} lines`}
      onScroll={(e) => {
        const el = e.currentTarget;
        stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {lines.length === 0 && <p className="chat-empty">{tab === "all" || tab === "room" ? "Nothing said yet." : "Nothing here yet."}</p>}
      {lines.map((l, i) => {
        const words = ownWords(l);
        const parts = splitWho(l);
        const stamp = showsTime(lines, i);
        return (
          <div
            key={l.seq}
            className="chat-line"
            data-ch={l.ch}
            data-mine={l.mine ? "" : undefined}
            data-picked={picked === l.seq ? "" : undefined}
            title={words ? `${l.text} (${clock(l.at)})` : clock(l.at)}
            onClick={() => setPicked((p) => (p === l.seq ? null : l.seq))}
          >
            <span className="ts" data-blank={stamp ? undefined : ""}>{stamp ? lineTime(l.at) : ""}</span>
            <span className="cl-body">
            {tab === "all" && <span className="chip">{CHANNEL_CHIP[l.ch]}</span>}
            <span className="tx">{parts ? <>{parts[0]}<span className="who">{parts[1]}</span>{parts[2]}</> : (words ?? l.text)}</span>
            {!l.mine && (
              <span className="chat-acts">
              {/* a Discord poster has a name but no account to ignore */}
              {l.who && personName(l.who) && <IgnoreButton who={l.who} ignore={ignore} />}
              <button
                type="button"
                className="chat-report"
                aria-label="Report this line to the sysop"
                onClick={(e) => {
                  e.stopPropagation();
                  setPicked(null);
                  onReport(l);
                }}
              >
                Report
              </button>
              </span>
            )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function SendRow({ chat, send, canSend, phone }: Omit<ChatBodyProps, "onReport" | "ignore">) {
  const { state } = chat;
  const tab = state.tab;
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const count = lineCount(text.trim().length);
  // A tab where the player can't speak has no box (owner s803): Broadcast keeps its plain hint line, Sysop shows nothing.
  if (sendBlocked(state, tab)) return <SendHint chat={chat} />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const command = sendCommandFor(state, tab, text);
    if (!command || !canSend || count.over) return;
    send(command);
    setText("");
    input.current?.focus();
  };
  return (
    <form className="chat-send" onSubmit={submit}>
      <span className="pre" aria-hidden="true">{sendPrefix(state, tab)}</span>
      <input
        ref={input}
        aria-label={`Send to ${tabLabel(state, tab)}`}
        placeholder={canSend ? sendPlaceholder(state, tab) : "Not connected"}
        value={text}
        disabled={!canSend}
        autoComplete="off"
        enterKeyHint="send"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <LineCounter count={count} />
      {!phone && <span className="go" aria-hidden="true">Enter</span>}
      {phone && <button type="submit" className="tbtn chat-go" disabled={!canSend || !text.trim() || count.over}>Send</button>}
    </form>
  );
}

/** The mute switch for the tab on screen (All has none). */
function MuteButton({ chat }: { chat: ChatApi }) {
  const tab = chat.state.tab;
  if (tab === "all") return null;
  const muted = chat.state.muted.includes(tab);
  return (
    <button type="button" className="chat-btn" aria-pressed={muted} title={muted ? "Counts new lines, shows them in All" : "Stops counting, leaves All"} onClick={() => chat.toggleMute(tab)}>
      {muted ? "Unmute" : "Mute"}
    </button>
  );
}

/** Clear: empties the pane for this character (lines, counts, person tabs); mutes stay. The game text keeps every line. */
function ClearButton({ chat }: { chat: ChatApi }) {
  return (
    <button type="button" className="chat-btn" title="Clears chat, not the game text" onClick={() => chat.clear()}>
      Clear
    </button>
  );
}

/** Save: the tab on screen as a text file, each line with its time (mudplay-save-text-to-file). */
function SaveButton({ chat }: { chat: ChatApi }) {
  const lines = linesOf(chat.state, chat.state.tab);
  return (
    <button type="button" className="chat-btn" title="Saves this tab as text" disabled={lines.length === 0}
      onClick={() => downloadText(saveFileName(`chat ${tabLabel(chat.state, chat.state.tab)}`, new Date()), chatText(lines))}>
      Save
    </button>
  );
}

/** The tab's hint where its box would be (Broadcast before a channel is joined): a plain line, not a field. */
function SendHint({ chat }: { chat: ChatApi }) {
  const hint = sendHint(chat.state, chat.state.tab);
  return hint ? <p className="chat-hint" role="note">{hint}</p> : null;
}

function Body(p: ChatBodyProps & { noSend?: boolean }) {
  return (
    <>
      <Tabs chat={p.chat} />
      <Log chat={p.chat} onReport={p.onReport} ignore={p.ignore} />
      {p.ignore.error && <p className="chat-hint" role="alert">{p.ignore.error}</p>}
      {/* the phone book's leaf sends from the command line, but its hint still shows under the lines */}
      {p.noSend ? <SendHint chat={p.chat} /> : <SendRow chat={p.chat} send={p.send} canSend={p.canSend} phone={p.phone} />}
    </>
  );
}

/**
 * SYS-platform-beta/vellum-phone-layout (V's phone drawing `a-kb-chat`): on the phone book the Chat leaf has no send row of its own;
 * while it is open this takes the one command line's place: the tab's prefix (`gos`), the words, Send. On a tab where the player
 * can't speak (`sendBlocked`) it gives back `otherwise`, the page's command line (owner s803), so that never disappears.
 */
export function ChatCommandLine({ chat, send, canSend, otherwise }: Omit<ChatBodyProps, "onReport" | "ignore" | "phone"> & { otherwise?: ReactNode }) {
  if (sendBlocked(chat.state, chat.state.tab)) return <>{otherwise}</>;
  return <SendRow chat={chat} send={send} canSend={canSend} phone />;
}

/** Tells the store which tab is on screen while `visible` (no count for it, and showing it clears its count). */
function useViewing(chat: ChatApi, visible: boolean) {
  const { setViewing } = chat;
  const tab = chat.state.tab;
  useEffect(() => {
    setViewing(visible ? tab : null);
  }, [setViewing, visible, tab]);
  useEffect(() => () => setViewing(null), [setViewing]);
}

export interface ChatWindowProps extends ChatBodyProps {
  geo: ChatGeo | null;
  /** A new place or size; `save` once a move or resize ends. */
  onGeo: (geo: ChatGeo, save: boolean) => void;
  /** This character's view is on screen. */
  active: boolean;
}

/** The desktop window: drag the title bar to move it, the corner to resize it, Hide to put it away. */
export function ChatWindow({ geo, onGeo, active, ...body }: ChatWindowProps) {
  const ref = useRef<HTMLElement>(null);
  const hidden = geo?.hidden ?? false;
  useViewing(body.chat, active && !hidden && geo !== null);
  // The first time: the default place (`auto`), the terminal's lower right corner, at most a quarter of the screen.
  // It follows the browser and the terminal until the player moves or resizes it (chat-pane-default-place, s434).
  useLayoutEffect(() => {
    if (geo) return;
    onGeo({ x: 0, y: 0, w: 0, h: 0, hidden: false, auto: true }, false);
  }, [geo, onGeo]);
  // A smaller window pulls it back on screen: the view is clamped, the place (`geo`) is never rewritten, so the player's own
  // place returns when the window grows again (`shownGeo`).
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [box, setBox] = useState<{ right: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    const term = ref.current?.closest(".term") ?? null;
    // The default place's corner is the game text's. P28g: the status line is under the command line, outside the terminal
    // frame, so the frame's own box is the corner (the P28 strips inside it are gone).
    const fit = () => {
      setVp({ w: window.innerWidth, h: window.innerHeight });
      const r = term?.getBoundingClientRect();
      setBox(r ? { right: r.right, bottom: r.bottom } : null);
    };
    fit();
    const ro = term && typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    window.addEventListener("resize", fit);
    if (term) ro?.observe(term);
    return () => {
      window.removeEventListener("resize", fit);
      ro?.disconnect();
    };
  }, [hidden]);
  const shown = geo ? shownGeo(geo, vp.w, vp.h, box) : null;

  const drag = (kind: "move" | "size") => (e: ReactPointerEvent<HTMLElement>) => {
    if (!shown || e.button !== 0 || (kind === "move" && (e.target as Element).closest("button"))) return;
    e.preventDefault();
    // A move or resize starts from where the window shows; where it ends is the player's new place.
    const start = { px: e.clientX, py: e.clientY, ...shown };
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let now = shown;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.px;
      const dy = ev.clientY - start.py;
      const next = kind === "move" ? { ...shown, x: start.x + dx, y: start.y + dy } : { ...shown, w: start.w + dx, h: start.h + dy };
      now = clampGeo(next, window.innerWidth, window.innerHeight);
      onGeo(now, false);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      onGeo(now, true);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  if (hidden) return null;
  return (
    <section
      ref={ref}
      className="chat-win"
      aria-label="Chat"
      style={shown ? { left: shown.x, top: shown.y, width: shown.w, height: shown.h } : { visibility: "hidden" }}
    >
      <div className="chat-title" onPointerDown={drag("move")}>
        <span className="t">Chat</span>
        <MuteButton chat={body.chat} />
        <SaveButton chat={body.chat} />
        <ClearButton chat={body.chat} />
        <button type="button" className="chat-btn" onClick={() => geo && onGeo({ ...geo, hidden: true }, true)}>Hide</button>
      </div>
      <Body {...body} />
      <span className="chat-grip" aria-hidden="true" onPointerDown={drag("size")} />
    </section>
  );
}

/**
 * SYS-platform-beta/vellum-place-leaf: Chat on the Vellum book's Place leaf, in the page itself (no window to move or hide).
 * The same tabs, log and send row as the window; `end` holds the leaf's own control (Enlarge Chat / Show Picture).
 */
export function ChatDock({ active, end, noSend, ...body }: ChatBodyProps & { active: boolean; end?: ReactNode; noSend?: boolean }) {
  useViewing(body.chat, active);
  return (
    <section className="chat-dock" aria-label="Chat">
      <div className="chat-dhead">
        <span className="t">Chat</span>
        <MuteButton chat={body.chat} />
        <SaveButton chat={body.chat} />
        <ClearButton chat={body.chat} />
        {end}
      </div>
      <Body {...body} noSend={noSend} />
    </section>
  );
}

/** The phone drawer, opened and closed by the Chat button. */
export function ChatDrawer({ onClose, active, ...body }: ChatBodyProps & { onClose: () => void; active: boolean }) {
  useViewing(body.chat, active);
  const ref = useRef<HTMLElement>(null);
  useLiftLatest(ref);
  return (
    <section ref={ref} className="chat-drawer" aria-label="Chat">
      <div className="chat-dhead">
        <span className="t">Chat</span>
        <MuteButton chat={body.chat} />
        <SaveButton chat={body.chat} />
        <ClearButton chat={body.chat} />
        <button type="button" className="chat-btn" onClick={onClose}>Close</button>
      </div>
      <Body {...body} phone />
    </section>
  );
}

/**
 * SYS-platform-beta/client-backscroll-indicator (owner s679, "Sit above Chat"): while the drawer is open, the terminal's
 * Scroll to Bottom chevron rises to just above the drawer's top. Measured from the drawer's real box (no fixed number), and
 * re-measured when the drawer, the terminal or the screen resizes; the lift goes as `--latest-lift` on `.term`.
 */
function useLiftLatest(ref: { readonly current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const sheet = ref.current;
    const term = sheet?.closest<HTMLElement>(".term") ?? null;
    if (!sheet || !term) return;
    const fit = () => term.style.setProperty("--latest-lift", `${latestLift(term.getBoundingClientRect(), sheet.getBoundingClientRect())}px`);
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(sheet);
    ro?.observe(term);
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
      term.style.removeProperty("--latest-lift");
    };
  }, [ref]);
}

/**
 * The small Chat button over the game text's corner, with the unread count: on a phone it opens the drawer; on a desktop it
 * stands in for the hidden window and shows it again (owner s437: one control on both layouts, no top-bar button).
 */
export function ChatChip({ total, open, onToggle }: { total: number; open: boolean; onToggle: () => void }) {
  if (open) return null;
  return (
    <button type="button" className="chat-chip" aria-expanded={false} onClick={onToggle} aria-label={total ? `Chat, ${total} new` : "Chat"}>
      Chat{total > 0 && <span className="n" aria-hidden="true">{total > 99 ? "99+" : total}</span>}
    </button>
  );
}
