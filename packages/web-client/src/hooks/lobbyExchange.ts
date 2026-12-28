import { WS_URL } from "../config.js";
import { saveSession } from "../auth/session.js";
import { bindKept } from "../auth/keptSignIn.js";
import { acquireTokenLock } from "../auth/tokenLock.js";
import { noteErrorFrame } from "./expiredReplies.js";
import type { CharactersMessage } from "@lazarus/protocol/messages";
import { parseServerMessage } from "@lazarus/protocol/serverMessage";
import { returnResumeToken, turnstileForResume } from "../auth/turnstile.js";
import { CONNECTION_CLOSED, CONNECTION_FAILED, REQUEST_REFUSED } from "./connectionText.js";
import { BUSY_TRIES, busyDelay, turnedAway } from "./socketTurns.js";
import { heldOriginalsHash, pageStorage } from "../stream/originalsCache.js";
import { type CharacterList, type EmailPending, type RealmView, type RealmRows, type RealmViewReply } from "./connectionTypes.js";

/**
 * The short exchanges on a fresh socket (the picker list, a realm view) and the reading of their frames.
 * Moved whole out of `useGameConnection.ts` (`SYS-platform-beta/hot-file-splits-second-tier`); no React.
 */

/** client-matchers-from-server: the `originals` set this tab holds, named on an entering auth/resume so the server skips its body. */
export function heldHash(): { originalsHash?: string } {
  const h = heldOriginalsHash(pageStorage());
  return h ? { originalsHash: h } : {};
}

const decoder = new TextDecoder();
export const asText = (data: unknown): string | null =>
  typeof data === "string" ? data : data instanceof ArrayBuffer ? decoder.decode(data) : null;

/** The server frames the lobby exchanges read (the protocol's types; the JSON is untrusted, so each field is still guarded). */

export function toList(msg: Partial<Omit<CharactersMessage, "type">>): CharacterList {
  return {
    slots: msg.slots ?? 0,
    characters: msg.characters ?? [],
    ...(typeof msg.onlineCap === "number" ? { onlineCap: msg.onlineCap } : {}),
    ...(msg.deletingAt ? { deletingAt: msg.deletingAt } : {}),
    ...(msg.unreadReplies ? { unreadReplies: msg.unreadReplies } : {}),
    ...(msg.mustChangePassword ? { mustChangePassword: true } : {}),
    ...(typeof msg.privacyRequired === "number" ? { privacyRequired: msg.privacyRequired } : {}),
    ...(msg.avatars === true ? { avatars: true } : {}),
    ...(msg.offline === true ? { offline: true } : {}),
  };
}

/** `emailStatus.pending` / the account info's: the address a code was sent to, or null. */
export function parsePending(v: unknown): EmailPending | null {
  if (!v || typeof v !== "object") return null;
  const p = v as { address?: unknown; expiresAt?: unknown };
  return typeof p.address === "string" && typeof p.expiresAt === "number" ? { address: p.address, expiresAt: p.expiresAt } : null;
}

type LobbyReply = { ok: true; list: CharacterList | null } | { ok: false; error: string };

/**
 * One short-lived lobby exchange on a fresh socket (`resume` with `enter:false`, or `deleteCharacter`): the server answers
 * with a new `session` (the old token is consumed: it is stored here) and the slot list, then closes; a refusal is an `error`.
 */
export async function lobbyExchange(request: Record<string, unknown> | (() => Record<string, unknown> | null), tries = BUSY_TRIES): Promise<LobbyReply> {
  // The token is read inside the lock (tokenLock.ts): a request built before it may carry a token another socket spent.
  const release = await acquireTokenLock();
  const first = typeof request === "function" ? request() : request;
  if (!first) {
    release();
    return { ok: false, error: "Please sign in again." };
  }
  // SYS-platform-beta/turnstile-option: a remembered device's resume carries the every-visit check (once per page load).
  const built = first.type === "resume" ? { ...first, ...(await turnstileForResume()) } : first;
  return new Promise<LobbyReply>((resolve) => {
    let session: { token: string; expiresAt: number } | null = null;
    let list: CharacterList | null = null;
    let done = false;
    const finish = (reply: LobbyReply) => {
      release();
      if (done) return;
      done = true;
      resolve(reply);
    };
    let ws: WebSocket;
    try {
      ws = new WebSocket(WS_URL);
    } catch {
      finish({ ok: false, error: CONNECTION_FAILED });
      return;
    }
    ws.addEventListener("open", () => ws.send(JSON.stringify(built)));
    ws.addEventListener("message", (event: MessageEvent) => {
      const text = asText(event.data);
      if (text === null) return;
      const msg = parseServerMessage(text);
      if (!msg) return;
      if (msg.type === "session" && msg.token && msg.expiresAt) {
        session = { token: msg.token, expiresAt: msg.expiresAt };
        saveSession(session);
        bindKept(msg.keepGrant);
        release(); // the next exchange may spend the new token now
      } else if (msg.type === "characters" && typeof msg.slots === "number" && Array.isArray(msg.characters)) {
        list = toList(msg);
      } else if (msg.type === "error") {
        noteErrorFrame(msg);
        finish({ ok: false, error: msg.text ?? REQUEST_REFUSED });
        ws.close();
      }
    });
    ws.addEventListener("close", (e: CloseEvent) => {
      // client-lobby-socket-burst: no room for this socket at the server, so the list was never asked for and the token is unspent
      if (!done && !session && !list && tries > 0 && built.type === "resume" && turnedAway(e.code)) {
        done = true;
        if ((built as { turnstileToken?: string }).turnstileToken) returnResumeToken();
        release();
        setTimeout(() => void lobbyExchange(request, tries - 1).then(resolve), busyDelay(Math.random()));
        return;
      }
      finish(session || list ? { ok: true, list } : { ok: false, error: CONNECTION_CLOSED });
    });
    ws.addEventListener("error", () => finish({ ok: false, error: CONNECTION_FAILED }));
  });
}

/**
 * One realm view (`menu`) on a fresh socket: the server answers `menuText` and closes. No session is issued, so the stored
 * token is neither replaced nor needed afterwards (it is only checked server-side).
 */
export function realmView(request: { name: string; token: string; view: RealmView; topic?: string }, tries = BUSY_TRIES): Promise<RealmViewReply> {
  return new Promise((resolve) => {
    let done = false;
    let text: string | null = null;
    let rows: RealmRows | undefined;
    const finish = (reply: RealmViewReply) => {
      if (done) return;
      done = true;
      resolve(reply);
    };
    let ws: WebSocket;
    try {
      ws = new WebSocket(WS_URL);
    } catch {
      finish({ ok: false, error: CONNECTION_FAILED });
      return;
    }
    ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "menu", ...request })));
    ws.addEventListener("message", (event: MessageEvent) => {
      const raw = asText(event.data);
      if (raw === null) return;
      const msg = parseServerMessage(raw);
      if (!msg) return;
      if (msg.type === "menuText" && typeof msg.text === "string") {
        text = msg.text;
        if (msg.rows && typeof msg.rows === "object") rows = msg.rows;
      } else if (msg.type === "error") {
        noteErrorFrame(msg);
        finish({ ok: false, error: msg.text ?? REQUEST_REFUSED });
        ws.close();
      }
    });
    ws.addEventListener("close", (e: CloseEvent) => {
      // client-lobby-socket-burst: no room for this socket at the server, so it was never read: ask again in a moment
      if (!done && text === null && tries > 0 && turnedAway(e.code)) {
        done = true;
        setTimeout(() => void realmView(request, tries - 1).then(resolve), busyDelay(Math.random()));
        return;
      }
      finish(text !== null ? { ok: true, text, ...(rows ? { rows } : {}) } : { ok: false, error: CONNECTION_CLOSED });
    });
    ws.addEventListener("error", () => finish({ ok: false, error: CONNECTION_FAILED }));
  });
}
