import { useEffect, useRef, useState, useCallback } from "react";
import { GameState, createInitialState } from "@lazarus/automation/model/stream/game-state";
import { loadRoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { RoomTracker } from "./room-tracker.js";
import type { FormMode, FormFieldValues } from "./form-detector.js";
import type { StatEditorData } from "../components/StatEditor.js";
import type { CreationStartData, NameCheckResult } from "../components/CharacterCreationWizard.js";
import { notices } from "../announcements/announcements.js";
import { loadBuffTables } from "../partyBuffs.js";
import { useGameDataVersion } from "../gameData.js";
import { StreamCore } from "./streamCore.js";
import { sendQuery } from "./query.js";
import { linesSentOn, startLinesAt } from "./lines.js";
import { ChatFeed } from "../chat/feed.js";

// cap: internal 200 lines of recent output kept for the stream tap
const MAX_LINES = 200;

/**
 * The browser's view of the stream: React state over the shared `StreamCore` (stream/streamCore.ts), the same decoder the
 * headless runner uses (ADR-0027). The terminal lines, forms and sheets are the tab's own.
 */
export function useStreamTap(ws: WebSocket | null, flushMessageBuffer?: () => MessageEvent[], onFirstPrompt?: () => void, resumed = false, onDetach?: (ws: WebSocket) => void, onRespawnLook?: () => void, onGraceEnded?: () => void, onMoved?: () => void, onLookAgain?: () => void) {
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const onDetachRef = useRef(onDetach);
  onDetachRef.current = onDetach;
  const onFirstPromptRef = useRef(onFirstPrompt);
  onFirstPromptRef.current = onFirstPrompt;
  const onLookAgainRef = useRef(onLookAgain);
  onLookAgainRef.current = onLookAgain;
  const onRespawnLookRef = useRef(onRespawnLook);
  onRespawnLookRef.current = onRespawnLook;
  const onGraceEndedRef = useRef(onGraceEnded);
  onGraceEndedRef.current = onGraceEnded;
  const onMovedRef = useRef(onMoved);
  onMovedRef.current = onMoved;
  const [lines, setLines] = useState<string[]>([]);
  const [gameState, setGameState] = useState<GameState>(createInitialState);
  const [formState, setFormState] = useState<{ mode: FormMode; values: FormFieldValues } | null>(null);
  const [statEditorData, setStatEditorData] = useState<StatEditorData | null>(null);
  const [creationData, setCreationData] = useState<CreationStartData | null>(null);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [nameCheck, setNameCheck] = useState<NameCheckResult | null>(null);
  // A `characterLost` (the character died with no lives left, rerolled or deleted itself, client-ui-spec §10): the socket stays open, the round's
  // remaining text still arrives and is shown as a transcript; the sheet's "Back to characters" ends it (the page closes the socket).
  const [transcriptHold, setTranscriptHold] = useState(false);

  // The Chat pane's copy of the chat lines (SYS-platform-beta/client-chat-pane), and every plain line for its channel parse.
  const [chatFeed] = useState(() => new ChatFeed());
  const coreRef = useRef<StreamCore | null>(null);
  if (!coreRef.current) {
    coreRef.current = new StreamCore({
      state: setGameState,
      line: (stripped) => {
        chatFeed.emit({ kind: "line", text: stripped });
        setLines((prev) => {
          const next = [...prev, stripped];
          return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
        });
      },
      firstPrompt: () => onFirstPromptRef.current?.(),
      respawnLook: () => onRespawnLookRef.current?.(),
      graceEnded: () => onGraceEndedRef.current?.(),
      moved: () => onMovedRef.current?.(),
      lookAgain: () => onLookAgainRef.current?.(),
      askPack: () => sendQuery(wsRef.current, "pack"),
      form: setFormState,
      statEditor: setStatEditorData,
      creationStart: (data) => {
        setCreationData(data);
        setCreationError(null);
      },
      creationEnd: () => {
        setCreationData(null);
        setCreationError(null);
      },
      creationError: setCreationError,
      nameCheck: setNameCheck,
      characterLost: () => setTranscriptHold(true),
      announce: (id, text) => notices.add({ id, text, at: Date.now() }),
      chat: (tag, text, announce) => chatFeed.emit({ kind: "chat", tag, text, ...(announce !== undefined ? { announce } : {}) }),
    });
  }
  const core = coreRef.current;
  /** The tracker, as a ref (the travel and map hooks read `roomTracker.current`). */
  const roomTrackerRef = useRef<RoomTracker | null>(null);
  roomTrackerRef.current = core.roomTracker;

  // client-map-refetch-after-publish: a live publish that changed the map files loads them again (the version moves).
  const dataVersion = useGameDataVersion();
  useEffect(() => {
    void loadRoomGraph().then((graph) => {
      core.setGraph(graph);
      roomTrackerRef.current = core.roomTracker;
    });
  }, [core, dataVersion]);
  // party-buff-names-from-casts: the cast table the stream learns buff spells from (nav/buffSources.ts).
  useEffect(() => {
    void loadBuffTables().then((t) => {
      if (t.casts.length) core.setBuffCasts(t.casts);
      core.setQuestDetectors(t.quest);
      core.setQuestLandings(t.landings);
      core.setLightOuts(t.lightOuts);
      core.setItemCures(t.itemCures);
      core.setLights(t.lights);
    });
  }, [core, dataVersion]);

  const clearLines = useCallback(() => setLines([]), []);
  const resetSession = useCallback(() => core.resetSession(), [core]);
  const sendCommand = useCallback((command: string, line?: number) => core.sendCommand(command, line), [core]);

  // The last game socket this view had (SYS-platform-beta/ws-resume-keeps-automation: a resume numbers its lines on from it).
  const lastWsRef = useRef<WebSocket | null>(null);
  const resumedRef = useRef(resumed);
  resumedRef.current = resumed; // read with its socket (the two change together), never a reason to begin again
  useEffect(() => {
    if (!ws) return;
    const last = lastWsRef.current;
    lastWsRef.current = ws;
    if (resumedRef.current && last) {
      // a resume on the same socket (C3, the engine restarted behind the edge) already numbers on from its own lines
      const lineBase = linesSentOn(last);
      if (last !== ws) startLinesAt(ws, lineBase);
      core.beginSocket({ lineBase });
    } else {
      core.beginSocket();
    }
    setStatEditorData(null);
    setCreationData(null);
    setCreationError(null);
    setTranscriptHold(false);

    const onMessage = (event: MessageEvent) => core.handle(event.data);
    ws.addEventListener("message", onMessage);
    if (flushMessageBuffer) {
      for (const event of flushMessageBuffer()) onMessage(event);
    }
    return () => {
      ws.removeEventListener("message", onMessage);
      core.endSocket();
      onDetachRef.current?.(ws); // C3.1: the connection hook drops buffered frames this tap already read (tapDetached)
    };
  }, [ws, core]);

  const dismissForm = useCallback(() => setFormState(null), []);
  const dismissStatEditor = useCallback(() => setStatEditorData(null), []);
  const endTranscript = useCallback(() => {
    core.endTranscript();
    setTranscriptHold(false);
  }, [core]);
  const dismissCreation = useCallback(() => {
    setCreationData(null);
    setCreationError(null);
    core.dismissCreation();
  }, [core]);

  return { lines, chatFeed, clearLines, gameState, sendCommand, resetSession, roomTracker: roomTrackerRef, partyDrops: core.partyDrops, inactiveAlert: core.inactiveAlert, noEffect: core.noEffect, checkPack: core.checkPack, keyDoor: core.keyDoor, exitFollow: core.exitFollow, formState, dismissForm, statEditorData, dismissStatEditor, creationData, creationError, dismissCreation, nameCheck, transcriptHold, endTranscript };
}
