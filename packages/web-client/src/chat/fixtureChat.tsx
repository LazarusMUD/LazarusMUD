import type { IgnoreApi } from "./useIgnore.js";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useViewport } from "../layout/useViewport.js";
import { ChatChip, ChatDock, ChatDrawer, ChatCommandLine, ChatWindow } from "./ChatPane.js";
import type { ChatGeo } from "./chatWindow.js";
import { ChatFeed, type ChatFeedEvent } from "./feed.js";
import { useChat } from "./useChat.js";

/** Invented names; the line shapes of the s431 census (mmud/docs/ideas/client-chat-pane.md). */
export const FIXTURE_CHAT: readonly ChatFeedEvent[] = [
  { kind: "chat", tag: { ch: "gossip", who: "Bob" }, text: "Bob gossips: anyone selling a silvered helm?" },
  { kind: "chat", tag: { ch: "room", mine: true }, text: 'You say "hi all"' },
  { kind: "line", text: "You tune in to channel 7." },
  { kind: "chat", tag: { ch: "broadcast", who: "Tessa", chan: 7 }, text: 'Tessa broadcasts on 7: "need a heal at the bridge"' },
  { kind: "chat", tag: { ch: "telepath", who: "Mira" }, text: "Mira sends a thought: you around?" },
  { kind: "chat", tag: { ch: "telepath", who: "Mira", mine: true, said: "on my way" }, text: "Your thought reaches Mira." },
  { kind: "chat", tag: { ch: "room" }, text: 'A voice calls from the north: "help"' },
  { kind: "chat", tag: { ch: "gang", who: "Kell" }, text: "Kell tells the gang: pulling the troll in 2" },
  { kind: "chat", tag: { ch: "gossip", who: "Dunk" }, text: "Dunk gossips:" },
  { kind: "chat", tag: { ch: "auction", who: "Wren" }, text: "Wren auctions: blue key, 40 gold" },
  { kind: "chat", tag: { ch: "room", who: "Pip" }, text: 'Pip says "that was close"' },
  { kind: "chat", tag: { ch: "telepath", who: "Dunk", mine: true }, text: "Your thought goes nowhere." },
  { kind: "chat", tag: { ch: "telepath", who: "Mira" }, text: "Mira sends a thought: bridge, bring the blue key" },
  { kind: "chat", tag: { ch: "sysop" }, text: "The game closes for maintenance in 10 minutes." },
  { kind: "chat", tag: { ch: "gossip", who: "Tessa" }, text: "Tessa gossips: the cave bear is back" },
];

/**
 * The layout fixture's Chat pane (`?chat=1`, `?chat=open` on a phone): the real window or drawer over sample lines, in
 * memory only (no account, nothing stored).
 */
export function FixtureChat({ open }: { open: boolean }) {
  const chat = useFixtureChat();
  const phone = useViewport().phone;
  const [geo, setGeo] = useState<ChatGeo | null>(null);
  const [drawer, setDrawer] = useState(open);
  const props = { chat, send: () => {}, canSend: true, onReport: () => {}, ignore: useFixtureIgnore(), active: true };
  if (!phone) return <ChatWindow {...props} geo={geo} onGeo={(g) => setGeo(g)} />;
  return (
    <>
      <ChatChip total={chat.total} open={drawer} onToggle={() => setDrawer(true)} />
      {drawer && <ChatDrawer {...props} onClose={() => setDrawer(false)} />}
    </>
  );
}

/** An in-memory ignore list, one name on it (chat-ignore-player). */
export function useFixtureIgnore(): IgnoreApi {
  const [names, setNames] = useState<readonly string[]>(["Dunk"]);
  return {
    names, error: null, ready: true, clearError: () => {},
    add: (name) => setNames((n) => [...n, name]), remove: (name) => setNames((n) => n.filter((x) => x !== name)),
  };
}

/** The sample lines in an in-memory chat store (no account, nothing stored). */
function useFixtureChat() {
  const [feed] = useState(() => new ChatFeed());
  const chat = useChat(null, "", feed, false, () => Date.UTC(2026, 10, 15, 21, 4));
  const fed = useRef(false);
  useEffect(() => {
    if (fed.current) return; // once, under StrictMode's second run too
    fed.current = true;
    for (const e of FIXTURE_CHAT) feed.emit(e);
  }, [feed]);
  return chat;
}

/** The Vellum book's docked Chat over the sample lines (`vellum=1&chat=1`; vellum-place-leaf). */
/** One fixture chat shared by the phone book's Chat leaf and its Chat line, so a tab picked in the leaf sets the line's prefix. */
const SharedChat = createContext<ReturnType<typeof useFixtureChat> | null>(null);
export function FixtureChatScope({ children }: { children: ReactNode }) {
  return <SharedChat.Provider value={useFixtureChat()}>{children}</SharedChat.Provider>;
}
function useScopedChat() {
  const shared = useContext(SharedChat);
  const own = useFixtureChat();
  return shared ?? own;
}

export function FixtureChatDock({ end, noSend }: { end: ReactNode; noSend?: boolean }) {
  const chat = useScopedChat();
  return <ChatDock chat={chat} send={() => {}} canSend onReport={() => {}} ignore={useFixtureIgnore()} active end={end} noSend={noSend} />;
}

/** The phone book's Chat line (ChatCommandLine) over the fixture's chat. */
export function FixtureChatLine({ otherwise }: { otherwise?: ReactNode }) {
  return <ChatCommandLine chat={useScopedChat()} send={() => {}} canSend otherwise={otherwise} />;
}
