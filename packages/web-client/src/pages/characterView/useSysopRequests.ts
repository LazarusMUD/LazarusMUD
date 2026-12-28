import { useCallback, useEffect, useState } from "react";
import { parseServerMessage } from "@lazarus/protocol/serverMessage";
import { fetchLiveRequests, fetchRequestsShortSocket, sendLiveRequest, sendRequestsSeen, sendRequestShortSocket } from "../../hooks/accountApi.js";
import { loadSession } from "../../auth/session.js";
import { notices } from "../../announcements/announcements.js";
import { takeRequestFrame } from "../../announcements/requestNotice.js";
import type { PlayerRequestItem, RequestKind } from "../../hooks/useGameConnection.js";
import { reportText, type ChatLine } from "../../chat/chatLog.js";
import { REQUEST_TEXT_MAX, fmtDate } from "../../hooks/accountFormat.js";

/**
 * Message Sysop from the game (SYS-platform-beta/player-request-replies): the window's open state, the player's requests,
 * the unread-replies badge and the answered notices. Split out of CharacterView (audit CA-4).
 */
export function useSysopRequests(activeWs: WebSocket | null, username: string | null, focusInput: () => void) {
  const [contacting, setContacting] = useState(false);
  // Closed requests the player has not viewed (badge on "Message Sysop"), and the list.
  const [unreadReplies, setUnreadReplies] = useState(0);
  const [myRequests, setMyRequests] = useState<PlayerRequestItem[] | null>(null);
  // The sysop answered a request: a badge, and an entry under Notices (never the game's text stream).
  useEffect(() => {
    if (!activeWs) return;
    const tellSeen = (marks: string[]) => sendRequestsSeen(activeWs, marks);
    const onAnswered = (event: MessageEvent) => {
      if (typeof event.data !== "string" || !/"request(Answered|sSeen)"/.test(event.data)) return;
      try {
        const unread = takeRequestFrame(parseServerMessage(event.data), tellSeen);
        if (unread !== null) setUnreadReplies(unread);
      } catch { /* not for us */ }
    };
    activeWs.addEventListener("message", onAnswered);
    const stopTelling = notices.onAnswersCleared(tellSeen);
    return () => { stopTelling(); activeWs.removeEventListener("message", onAnswered); };
  }, [activeWs]);
  useEffect(() => {
    if (!contacting) return;
    let live = true;
    const asked = activeWs ? fetchLiveRequests(activeWs) : fetchRequestsShortSocket(username ?? "", loadSession()?.token ?? null);
    void asked.then((items) => {
      if (!live) return;
      setMyRequests(items ?? []);
      setUnreadReplies(0); // the server marks them seen when it sends the list
      if (items) notices.answersSeen(null); // on a short socket (the game is disconnected) no message comes to say so
    });
    return () => { live = false; };
  }, [contacting, activeWs, username]);
  // A chat line reported from the pane: Message Sysop opens as "Report a player" with the line, its channel and time.
  const [contactPreset, setContactPreset] = useState<{ kind: RequestKind; text: string } | null>(null);
  const reportChatLine = useCallback((line: ChatLine) => {
    setContactPreset({ kind: "player", text: reportText(line, fmtDate(line.at)).slice(0, REQUEST_TEXT_MAX) });
    setContacting(true);
  }, []);
  const closeContact = useCallback(() => {
    setContacting(false);
    setContactPreset(null);
    focusInput();
  }, [focusInput]);
  /** The game socket may be down: the same request then goes on a short socket, and its own error shows if that fails too. */
  const submitRequest = async (kind: RequestKind, text: string, contact: string) => {
    const ack = activeWs ? await sendLiveRequest(activeWs, kind, text, contact)
      : await sendRequestShortSocket(username ?? "", loadSession()?.token ?? null, kind, text, contact);
    if (ack.ok) void (activeWs ? fetchLiveRequests(activeWs) : fetchRequestsShortSocket(username ?? "", loadSession()?.token ?? null)).then((items) => items && setMyRequests(items));
    return ack;
  };
  return { contacting, setContacting, unreadReplies, myRequests, contactPreset, reportChatLine, closeContact, submitRequest };
}
