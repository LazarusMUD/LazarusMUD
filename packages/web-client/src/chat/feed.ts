import type { ChatTag } from "./chatTag.js";

/** What the stream hands the Chat pane: a tagged chat line, or any plain game line (for the broadcast channel). */
export type ChatFeedEvent =
  | { kind: "chat"; tag: ChatTag; text: string; announce?: number }
  | { kind: "line"; text: string };

/** A tiny bus from the stream tap (stream/useStreamTap.ts) to the pane's store (chat/useChat.ts), one per character view. */
export class ChatFeed {
  private readonly listeners = new Set<(e: ChatFeedEvent) => void>();
  emit(e: ChatFeedEvent): void {
    for (const l of this.listeners) l(e);
  }
  subscribe(l: (e: ChatFeedEvent) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}
