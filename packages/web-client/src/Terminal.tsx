import { useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { ViewShownContext } from "./components/escapeLayer.js";
import { plainGameText } from "./interface/saveText.js";
import type { ServerMessage } from "@lazarus/protocol/messages";
import { isServerMessage, type MessageTypes } from "@lazarus/protocol/serverMessage";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import type { Skin } from "./skins/types.js";
import { HOST_COLS, wrapNarrative, type TableFit } from "./stream/wrap.js";
import { readSmallTypeRow, TABLE_OSC } from "./stream/tableSqueeze.js";
import { drawTableLine, tableTypeSize } from "./stream/tableType.js";
import { drawnScrollBar, fontEm, MIN_DESKTOP_FONT, MIN_TABLE_FONT } from "./terminalFit.js";
import { applyTerminalLook, lookFontChanged, type TerminalLook } from "./terminalSkin.js";
import { watchExitTaps, type ExitTaps } from "./stream/tapExits.js";
import { replayStart, SCROLLBACK, TerminalFeed } from "./stream/terminalFeed.js";
import { WriteLog, type Render } from "./stream/writeLog.js";
import { sendLine } from "./stream/lines.js";
import { onRunnerEcho } from "./stream/runnerEcho.js";
import { hidesQuietStat } from "./stream/quietReply.js";
import { quietExpFrame, releaseQuietExp } from "./stream/quietExp.js";
import { framedAnnouncement } from "./announcements/announcements.js";
import { layoutSize } from "./layout/layoutSize.js";
import { isPhoneLandscape, isPhoneViewport } from "./layout/phone.js";
import { followThroughRewrite, keepFollowing, scrollIntent, watchBackscroll, type BackscrollWatch, type ScrollIntent } from "./stream/backscroll.js";
import { useVerbRing } from "./interface/VerbRing.js";
import { findPrintedNames } from "./interface/printedNames.js";
import type { RingTarget } from "./interface/ringVerbs.js";
import { useInterface } from "./interface/mode.js";
import "./interface/heldScrollback.css";
import { countNewLines, newLinesLabel, type NewLineCounter } from "./interface/heldScrollback.js";
import { FIND_OPEN_EVENT, FindBar } from "./interface/FindBar.js";
import { centreRow, findMatches, matchLabel, startMatch, stepMatch, type BufferRow, type FindMatch } from "./interface/scrollbackSearch.js";

interface TerminalProps {
  /** mudplay-save-text-to-file: filled with a reader of everything logged, as plain text at the host's width (Save Game Text). */
  textOut?: MutableRefObject<(() => string) | null>;
  /** The live socket, or null while disconnected/reconnecting. The terminal (and its
   *  scrollback) outlives sockets, so a reconnect continues in the same window. */
  ws: WebSocket | null;
  flushMessageBuffer?: () => MessageEvent[];
  onClickCapture?: () => void;
  rawMode?: boolean;
  /** The active skin's terminal theme and font (client-ui-spec §5.4). */
  skin: Pick<Skin, "xtermTheme" | "xtermFont" | "icons"> & {
    /** Rewrites what is written before xterm reads it (vellum-shell: the game's black background as the page, `blackAsGround`). */
    paint?: (text: string) => string;
  };
  /** v15-clickable-names: who is here now (interface/printedNames.ts `hereTargets`). Under Lazarus their printed names open the
   *  verb ring; without a ring (Original) they stay plain text. */
  names?: readonly RingTarget[];
  /** Drawn beside the host once the terminal exists (vellum-shell: the book's margin column reads the visible rows). */
  aside?: (term: XTerm) => ReactNode;
  /** vellum-gap-phone-move-pad (owner s810): the room's exits as the client knows them, and the player's send. The latest
   *  exits line in the terminal with these ways takes a tap per way (stream/tapExits.ts); without it no line does. */
  exits?: { list: readonly string[]; send: (command: string) => void };
}

/**
 * The server messages the terminal does not write (SYS-platform-beta/server-message-unchecked-cast): socket and account bookkeeping, and the
 * panel frames the stream core and the sheets read. Only game text reaches the terminal; a type added to `ServerMessage`
 * fails the typecheck in the message switch until it is written there or named here.
 */
type TerminalIgnores = MessageTypes<
  | "session" | "link" | "beat" | "stream" | "closing" | "offline" | "push" | "settings" | "menuText" | "characters"
  | "accountAck" | "accountInfo" | "emailStatus" | "codeSent" | "codeAck" | "recoveryCode" | "playerRequests" | "ignoreList"
  | "requestAnswered" | "requestsSeen" | "bugReportAck" | "serverFacts" | "signupInfo" | "accountExport" | "nameCheckResult" | "capabilities"
  | "serverOptions" | "originals" | "clearInput" | "graceEnded" | "moved" | "done" | "exp" | "self" | "purse" | "room" | "visited"
  | "occupants" | "lookAt" | "online" | "party" | "partySignal" | "pack" | "packNumbers" | "statSheet" | "itemDesc" | "shop" | "bankBook"
  | "appraise" | "shopSaid" | "spellBook" | "deaths" | "drops" | "roomRead" | "woundRead"
>;
const unpainted = (text: string): string => text;

const BBS_COLS = HOST_COLS;
/** The smallest font the sideways-phone fit shrinks to (it never has on the parity phones). */
// cap: internal sideways-phone fit floor, 6 px, so text stays legible; the fit has never reached it on the parity phones
const MIN_FONT = 6;

/**
 * Makes xterm measure its cell again. It measures once per font option change, so a webfont that finishes loading
 * afterwards (VT323) would otherwise keep the fallback's wider cells (s320: ansi showed 53-69 columns, spaced out).
 */
function remeasureCell(term: XTerm): void {
  (term as unknown as { _core?: { _charSizeService?: { measure?: () => void } } })._core?._charSizeService?.measure?.();
}

/**
 * xterm's scrollbar gutter, set to the width the scrollbar really takes (SYS-platform-beta/phone-terminal-phantom-scrollbar):
 * xterm 5.5 reserves 15 px when a phone's overlay scrollbar measures 0, and the fit addon reads this field.
 */
function syncScrollBar(term: XTerm): number {
  const viewport = (term as unknown as { _core?: { viewport?: { scrollBarWidth?: number } } })._core?.viewport;
  const width = drawnScrollBar(term.element?.querySelector<HTMLElement>(".xterm-viewport"));
  if (viewport) viewport.scrollBarWidth = width;
  return width;
}

/** The largest font, in half pixels, between `floor` and `base` that fits 80 columns of `family` in `width` px. */
function fitFontSize(width: number, family: string, base: number, floor: number): number {
  const em = fontEm(family);
  if (!(em > 0)) return base;
  return Math.max(floor, Math.min(base, Math.floor(((width - 1) / (BBS_COLS * em)) * 2) / 2));
}

export function Terminal({ ws, flushMessageBuffer, onClickCapture, rawMode, skin, names, aside, textOut, exits }: TerminalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // vellum-gap-phone-move-pad (owner s810): the latest exits line takes taps (stream/tapExits.ts).
  const exitsRef = useRef(exits);
  exitsRef.current = exits;
  const exitTapsRef = useRef<ExitTaps | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const [asideTerm, setAsideTerm] = useState<XTerm | null>(null);
  const rawRef = useRef(rawMode);
  rawRef.current = rawMode;
  const fitRef = useRef<() => void>(() => {});
  const skinRef = useRef(skin);
  skinRef.current = skin;
  const paint = skin.paint ?? unpainted;
  const paintRef = useRef(paint);
  paintRef.current = paint;
  // v15-clickable-names: read at hover time, so a name links only while its owner is here.
  const ring = useVerbRing();
  const namesRef = useRef<{ ring: typeof ring; names: readonly RingTarget[] }>({ ring, names: names ?? [] });
  namesRef.current = { ring, names: names ?? [] };
  useEffect(() => {
    if (!textOut) return;
    textOut.current = () => plainGameText(logRef.current.text(BBS_COLS));
    return () => { textOut.current = null; };
  }, [textOut]);
  // Output waits until the grid has its real width (opened, fitted, fonts loaded), since the wrap uses it.
  const feedRef = useRef<TerminalFeed | null>(null);
  // Every write as a function of the width, so a width change can write them again (rewrap-on-widen, stream/writeLog.ts).
  const logRef = useRef(new WriteLog());
  // SYS-platform-beta/client-backscroll-indicator: the Scroll to Bottom chevron shows only while scrolled back (owner s679:
  // look A; the terminal keeps no visible scrollbar, so it is the only cue).
  const [scrolledBack, setScrolledBack] = useState(false);
  const backscrollRef = useRef<BackscrollWatch | null>(null);
  const intentRef = useRef<ScrollIntent | null>(null);
  // SYS-platform-beta/v15-held-scrollback: under Lazarus, how many lines arrived below while scrolled back (the chip).
  const lazarus = useInterface() === "lazarus";
  const [newLines, setNewLines] = useState(0);
  const counterRef = useRef<NewLineCounter | null>(null);
  // SYS-platform-beta/v15-scrollback-search: under Lazarus, the find bar (Ctrl/Cmd+F, the Menu's Find in Terminal; owner s724: b + d).
  const [find, setFind] = useState<{ query: string; matches: FindMatch[]; at: number } | null>(null);

  // The terminal: created once per mount.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new XTerm({
      cursorBlink: false,
      cursorStyle: "bar",
      cursorWidth: 1,
      disableStdin: true,
      fontSize: skinRef.current.xtermFont.size,
      fontFamily: skinRef.current.xtermFont.family,
      theme: skinRef.current.xtermTheme,
      scrollback: SCROLLBACK,
      // registerDecoration is "proposed" in xterm 5.5: the exits line's tap targets (stream/tapExits.ts) use it.
      allowProposedApi: true,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(new WebLinksAddon());
    // v15-clickable-names: a printed name of someone here opens the verb ring at the click (no one-tap attack from the text).
    const nameLinks = term.registerLinkProvider({
      provideLinks(y, callback) {
        const { ring: opener, names: here } = namesRef.current;
        if (!opener || here.length === 0) return callback(undefined);
        const row = term.buffer.active.getLine(y - 1);
        const text = row?.translateToString(true) ?? "";
        // A table line in smaller type (stream/tableType.ts): its row's text is hidden and drawn elsewhere along the row.
        const lead = text.search(/\S/);
        if (lead >= 0 && row?.getCell(lead)?.isInvisible()) return callback(undefined);
        const found = findPrintedNames(text, here);
        if (found.length === 0) return callback(undefined);
        callback(found.map((n) => ({
          range: { start: { x: n.start + 1, y }, end: { x: n.end, y } },
          text: text.slice(n.start, n.end),
          decorations: { pointerCursor: true, underline: true },
          activate(event: MouseEvent) {
            namesRef.current.ring?.open(n.target, { x: event.clientX, y: event.clientY });
          },
        })));
      },
    });
    // Owner pick s812 (stream/tableSqueeze.ts): a table line squeezing could not fit is drawn over its hidden row in smaller
    // type, sized at each draw from the terminal's own size and width.
    const tableOsc = term.parser.registerOscHandler(TABLE_OSC, (data) => {
      const row = readSmallTypeRow(data);
      const marker = row && term.registerMarker(0);
      if (!row || !marker) return true;
      const decoration = term.registerDecoration({ marker, width: term.cols, layer: "top" });
      decoration?.onRender((el) => {
        const size = tableTypeSize(term.options.fontSize ?? MIN_TABLE_FONT, term.cols, row.width);
        drawTableLine(el, row.line, size, term.options.fontFamily ?? "monospace", term.options.theme ?? {});
      });
      return true;
    });
    termRef.current = term;
    const feed = new TerminalFeed();
    feedRef.current = feed;
    setAsideTerm(term);
    const counter = countNewLines(term, setNewLines);
    counterRef.current = counter;
    // client-gecko-terminal-follow: only the player's own scroll leaves the latest line; a stray one is undone and counted
    // (`data-stray-scrolls`, read by the live probe twoCharFollow).
    let strays = 0;
    const intent = scrollIntent(container, window, undefined, () => { container.dataset.strayScrolls = String(++strays); });
    intentRef.current = intent;
    const backscroll = watchBackscroll(term, (back) => {
      counter.setBack(back);
      setScrolledBack(back);
    }, intent);
    backscrollRef.current = backscroll;
    // A wheel or touch scroll moves xterm's viewport element; re-read on its DOM scroll too, not only on xterm's event.
    const onViewportScroll = () => backscroll.refresh();

    // The text is 80 columns at the skin's font, or the font shrinks until 80 fit: on the desktop down to
    // MIN_DESKTOP_FONT (owner s320, client-layout-terminal-fit), on a phone held sideways down to MIN_FONT (or the skin's own
    // floor: the book's 12 px, below which it re-wraps). A phone held
    // upright keeps the skin's font, and narrower text re-wraps (client-ui-spec §7.4.1 item 2).
    const fit = () => {
      if (!term.element || container.clientWidth === 0 || container.clientHeight === 0) return;
      const { size: base, family } = skinRef.current.xtermFont;
      const layout = layoutSize();
      const phone = isPhoneViewport(layout.width, layout.height);
      const floor = !phone ? MIN_DESKTOP_FONT : isPhoneLandscape(layout.width, layout.height) ? Math.max(MIN_FONT, skinRef.current.xtermFont.floor ?? MIN_FONT) : base;
      // The size comes from the font's own width, not xterm's cell size, which is stale right after a font change
      // (s320: a resize read the old cell and left ansi at 53 columns).
      const size = floor < base ? fitFontSize(container.clientWidth - syncScrollBar(term), family, base, floor) : base;
      const apply = () => {
        if (!live || !term.element) return; // `live`: declared below, read only after mount
        // A view at the latest line stays there through the refit (client-terminal-follow-after-refit).
        keepFollowing(term, () => {
          if (term.options.fontSize !== size) term.options.fontSize = size;
          remeasureCell(term);
          syncScrollBar(term);
          fitAddon.fit();
          if (term.cols > BBS_COLS) term.resize(BBS_COLS, term.rows);
        });
      };
      apply();
      requestAnimationFrame(apply); // again once xterm has re-measured the cell
    };
    fitRef.current = fit;
    // The wrap puts real line ends in the text, which xterm cannot reflow: a new width rewrites the log at that width.
    // One replay per frame: a window drag changes the width a column at a time.
    let replayFrame = 0;
    const resizeSub = term.onResize(() => {
      cancelAnimationFrame(replayFrame);
      replayFrame = requestAnimationFrame(() => {
        const replayed = logRef.current.replay(term.cols);
        if (replayed === null) return;
        const again = paintRef.current(replayed);
        // A rewrap rewrites old lines: they are not new (v15-held-scrollback). A view at the latest line stays there
        // (client-terminal-follow-after-refit).
        counter.pause(true);
        followThroughRewrite(term, again, () => counter.pause(false));
      });
    });

    // Exit taps: looked for again once per frame after output (a burst of combat lines is one look).
    const exitTaps = watchExitTaps(term, () => exitsRef.current?.list ?? [], (command) => exitsRef.current?.send(command));
    exitTapsRef.current = exitTaps;
    let exitFrame = 0;
    const writtenSub = term.onWriteParsed(() => {
      cancelAnimationFrame(exitFrame);
      exitFrame = requestAnimationFrame(() => exitTaps.refresh());
    });

    // `open()` is deferred a frame, so React StrictMode's mount → unmount → mount never opens the first terminal
    // (its dispose is then immediate). Writes made before open() are buffered by xterm.
    let fitFrame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(fitFrame);
      fitFrame = requestAnimationFrame(fit);
    });
    let live = true;
    // A webfont that loads after the first fit (a skin switch, a slow network) refits the grid (remeasureCell).
    const onFontsLoaded = () => {
      cancelAnimationFrame(fitFrame);
      fitFrame = requestAnimationFrame(fit);
    };
    document.fonts?.addEventListener?.("loadingdone", onFontsLoaded);
    // SYS-platform-beta/client-xterm-syncscroll-error: open() also queues a syncScrollArea timer that xterm 5.5 never
    // cancels, and it reads the renderer, which dispose() drops. A view swapped out right after open (the lobby's
    // creation wizard replacing the game view) threw the same 'dimensions' TypeError. So dispose waits for a timer
    // queued just after open(): timers of equal delay run in order, so xterm's has run by then.
    let opened: Promise<void> | null = null;
    const openFrame = requestAnimationFrame(() => {
      term.open(container);
      opened = new Promise((resolve) => setTimeout(resolve));
      if (!rawRef.current) term.textarea?.setAttribute("inputmode", "none"); // see the rawMode effect below
      term.element?.querySelector(".xterm-viewport")?.addEventListener("scroll", onViewportScroll, { passive: true });
      fit();
      observer.observe(container);
      (document.fonts?.ready ?? Promise.resolve()).then(() => {
        if (!live) return;
        fit();
        feed.open();
      });
    });

    return () => {
      live = false;
      feed.dispose();
      cancelAnimationFrame(openFrame);
      cancelAnimationFrame(fitFrame);
      observer.disconnect();
      document.fonts?.removeEventListener?.("loadingdone", onFontsLoaded);
      termRef.current = null;
      setAsideTerm(null);
      term.element?.querySelector(".xterm-viewport")?.removeEventListener("scroll", onViewportScroll);
      backscroll.dispose();
      backscrollRef.current = null;
      intent.dispose();
      intentRef.current = null;
      counter.dispose();
      counterRef.current = null;
      setNewLines(0);
      setScrolledBack(false);
      fitRef.current = () => {};
      cancelAnimationFrame(replayFrame);
      resizeSub.dispose();
      cancelAnimationFrame(exitFrame);
      writtenSub.dispose();
      exitTaps.dispose();
      exitTapsRef.current = null;
      nameLinks.dispose();
      tableOsc.dispose();
      if (opened) void opened.then(() => term.dispose());
      else term.dispose();
    };
  }, []);

  // The skin: theme and font apply live; the grid refits once the font has loaded (§5.1). Only a real change touches xterm
  // (terminalSkin.ts, vellum-terminal-font-flip): a new skin object with the same look is a no-op, and the fit picks the size.
  const lookRef = useRef<TerminalLook | null>(null);
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    const prev = lookRef.current;
    const container = containerRef.current;
    const fontChanged = lookFontChanged(prev, skin);
    // The exits line's dotted marks take the terminal's own text colour, so they read in every skin and Slate and Dark.
    if (prev?.xtermTheme.foreground !== skin.xtermTheme.foreground) container?.style.setProperty("--term-fg", skin.xtermTheme.foreground);
    const canFit = !!term.element && !!container && container.clientWidth > 0 && container.clientHeight > 0;
    lookRef.current = applyTerminalLook(term.options, prev, skin, canFit, () => fitRef.current());
    if (!fontChanged) return;
    let live = true;
    document.fonts?.ready.then(() => {
      if (live) fitRef.current();
    });
    return () => {
      live = false;
    };
  }, [skin]);

  // The room changed after its exits line was written (the parser runs after the write): look for the line again.
  const exitList = exits?.list;
  useEffect(() => { exitTapsRef.current?.refresh(); }, [exitList]);

  // A new paint (the book opened or closed) writes the log again under it: lines already written keep the old one otherwise.
  const paintedRef = useRef(paint);
  useEffect(() => {
    const term = termRef.current;
    if (!term || paintedRef.current === paint) return;
    paintedRef.current = paint;
    followThroughRewrite(term, paint(logRef.current.redraw(term.cols)), () => {});
  }, [paint]);

  // The socket: attached per connection.
  useEffect(() => {
    const term = termRef.current;
    if (!term || !ws) return;

    const decoder = new TextDecoder();
    const emit = (render: Render) => term.write(paintRef.current(logRef.current.add(render, term.cols)));
    // Owner pick s812: a table squeezing cannot fit is drawn smaller, down to MIN_TABLE_FONT (stream/tableSqueeze.ts).
    const tableFit = (): TableFit => ({ minScale: MIN_TABLE_FONT / (term.options.fontSize ?? MIN_TABLE_FONT) });
    const emitNarrative = (text: string) => emit((cols) => "\x1b[79D\x1b[K" + wrapNarrative(text, cols, tableFit()).replace(/\n/g, "\r\n") + "\r\n");
    const onMessage = (event: MessageEvent, at: number) => {
      let raw: string;
      if (typeof event.data === "string") {
        raw = event.data;
      } else if (event.data instanceof ArrayBuffer) {
        raw = decoder.decode(event.data);
      } else {
        return;
      }

      // Text that is not JSON is the terminal's own; JSON that is not a message is dropped (SYS-platform-beta/server-message-unchecked-cast).
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        emit(() => raw);
        return;
      }
      if (!isServerMessage(parsed)) return;
      const msg = parsed;
      try {
        if (msg.type !== "narrative") {
          const held = releaseQuietExp(ws);
          if (held !== null) emitNarrative(held);
        }
        switch (msg.type) {
          case "narrative":
            // `partial` continues the current line (the quit dots): no line erase, no line end.
            // The stat screen Travel asked for on its own (stream/quietReply.ts) is kept off the terminal: that one reply.
            if (typeof msg.text === "string" && hidesQuietStat(ws, msg.text, at)) break;
            // The time-to-level card's own `? exp` (stream/quietExp.ts): its topic line and table are kept off the terminal.
            if (typeof msg.text === "string" && !msg.partial && typeof msg.announce !== "number") {
              const step = quietExpFrame(ws, msg.text, at);
              for (const held of step.before) emitNarrative(held);
              if (!step.pass) break;
            }
            if (msg.partial) emit(() => msg.text.replace(/\n/g, "\r\n"));
            // An operator broadcast (SYS-platform-beta/admin-announcements): vanilla's bare line, framed by the client.
            else if (typeof msg.announce === "number") emit((cols) => "\x1b[79D\x1b[K" + framedAnnouncement(wrapNarrative(msg.text, Math.min(cols, 60)), cols));
            else emit((cols) => "\x1b[79D\x1b[K" + wrapNarrative(msg.text, cols, tableFit()).replace(/\n/g, "\r\n") + "\r\n");
            break;
          case "prompt":
            emit(() => "\x1b[79D\x1b[K" + msg.text);
            break;
          case "error":
            emit((cols) => "\x1b[31m" + wrapNarrative(msg.text, cols).replace(/\n/g, "\r\n") + "\x1b[0m\r\n");
            break;
          case "statEditor":
            break;
          case "creationStart":
          case "characterLost":
            break;
          default: {
            // The terminal writes game text only; every other type is named in TerminalIgnores, so a new one fails here.
            const ignored: TerminalIgnores = msg.type;
            void ignored;
          }
        }
      } catch (err) {
        console.error("terminal: a server frame's handler failed", msg.type, err);
      }
    };

    // An `error` event is always followed by `close`, so one marker covers both.
    const onClose = () => {
      inOrder(() => emit(() => "\r\n\x1b[31m--- Connection closed ---\x1b[0m\r\n"));
    };
    // Every write goes through the terminal's feed, so a live line lands behind a replay still being written.
    const inOrder = (job: () => void) => feedRef.current?.run(job);
    // The quiet replies' few seconds (quietReply.ts) count from the frame's arrival, not from its turn to be written.
    const onLive = (event: MessageEvent) => {
      const at = Date.now();
      inOrder(() => onMessage(event, at));
    };

    ws.addEventListener("message", onLive);
    ws.addEventListener("close", onClose);
    // The runner's moves (runner-move-echo): written here, never over the socket, so no parser reads one as server output.
    const offEcho = onRunnerEcho(ws, (render) => inOrder(() => emit(render)));

    if (flushMessageBuffer) {
      const frames = flushMessageBuffer();
      for (let i = replayStart(frames); i < frames.length; i++) onLive(frames[i]); // only what the scrollback can still show
    }

    return () => {
      ws.removeEventListener("message", onLive);
      ws.removeEventListener("close", onClose);
      offEcho();
    };
  }, [ws, flushMessageBuffer]);

  // xterm focuses its hidden textarea on a tap, and a phone then opens its keyboard for input the terminal
  // ignores (§7.4.1 item 4). `inputmode="none"` keeps the keyboard down; raw mode, which types into it, lifts it.
  useEffect(() => {
    const area = termRef.current?.textarea;
    if (!area) return;
    if (rawMode) area.removeAttribute("inputmode");
    else area.setAttribute("inputmode", "none");
  }, [rawMode, ws]);

  useEffect(() => {
    const term = termRef.current;
    if (!term || !ws || !rawMode) return;
    term.options.disableStdin = false;
    term.options.cursorBlink = true;
    const disposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        const mapped = data === "\x7f" ? "\x08" : data;
        sendLine(ws, mapped);
      }
    });
    term.focus();
    return () => {
      disposable.dispose();
      term.options.disableStdin = true;
      term.options.cursorBlink = false;
    };
  }, [rawMode, ws]);

  // v15-scrollback-search: open on Ctrl/Cmd+F (Lazarus only; the browser's own find can't read the terminal's scrollback)
  // or on openFind(); a reopen keeps the last words.
  // Only in the character on screen: every open character's terminal is mounted, and a hidden one's bar opened with it
  // (SYS-platform-beta/wrong-character-sweep).
  const shown = useContext(ViewShownContext);
  useEffect(() => {
    if (!lazarus || !shown) return;
    const open = () => setFind((f) => f ?? { query: "", matches: [], at: -1 });
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") { e.preventDefault(); open(); }
    };
    window.addEventListener("keydown", onKey, true); // capture: xterm cancels the keys it takes
    window.addEventListener(FIND_OPEN_EVENT, open);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener(FIND_OPEN_EVENT, open); };
  }, [lazarus, shown]);
  useEffect(() => { if (!lazarus) setFind(null); }, [lazarus]);

  const bufferRows = (term: XTerm): BufferRow[] => {
    const buf = term.buffer.active;
    const rows: BufferRow[] = [];
    for (let i = 0; i < buf.length; i++) {
      const line = buf.getLine(i);
      rows.push({ text: line?.translateToString(true) ?? "", wrapped: line?.isWrapped ?? false });
    }
    return rows;
  };
  const reveal = (m: FindMatch | undefined) => {
    const term = termRef.current;
    if (!term || !m) { term?.clearSelection(); return; }
    term.select(m.col, m.row, m.length);
    intentRef.current?.mark(); // Find's jump is the player's scroll
    term.scrollToLine(centreRow(m, term.rows));
  };
  const search = (query: string) => {
    const term = termRef.current;
    if (!term) return;
    const matches = findMatches(bufferRows(term), term.cols, query);
    const at = startMatch(matches, term.buffer.active.viewportY + term.rows - 1);
    setFind({ query, matches, at });
    reveal(matches[at]);
  };
  const step = (dir: 1 | -1) => {
    const term = termRef.current;
    if (!term || !find) return;
    // New lines may have come in: search again, keep the place by row.
    const matches = findMatches(bufferRows(term), term.cols, find.query);
    const was = find.matches[find.at];
    const here = was ? matches.findIndex((m) => m.row === was.row && m.col === was.col) : -1;
    const at = stepMatch(here, matches.length, dir);
    setFind({ ...find, matches, at });
    reveal(matches[at]);
  };
  const closeFind = () => {
    termRef.current?.clearSelection();
    setFind(null);
  };

  // The chevron sits beside the host, in the terminal zone (`.term`, position: relative), so xterm's DOM never holds it.
  return (
    <>
      <div
        ref={containerRef}
        className="terminal-host"
        onClick={onClickCapture}
      />
      {aside && asideTerm && aside(asideTerm)}
      {lazarus && find && (
        <FindBar query={find.query} label={matchLabel(find.at, find.matches.length, find.query)}
          none={!!find.query && find.matches.length === 0} onQuery={search} onStep={step} onClose={closeFind} />
      )}
      {scrolledBack && lazarus && newLines > 0 ? (
        <button
          type="button"
          className="lz-held-chip"
          aria-label={`${newLinesLabel(newLines)}, Scroll to Bottom`}
          title="Scroll to Bottom"
          onClick={() => backscrollRef.current?.jump()}
        >
          {skin.icons.latest}
          <span>{newLinesLabel(newLines)}</span>
        </button>
      ) : scrolledBack && (
        <button
          type="button"
          className="term-latest"
          aria-label="Scroll to Bottom"
          title="Scroll to Bottom"
          onClick={() => backscrollRef.current?.jump()}
        >
          {skin.icons.latest}
        </button>
      )}
    </>
  );
}
