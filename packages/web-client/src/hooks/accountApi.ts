import { inTurn, shared } from "./socketTurns.js";
import { WS_URL } from "../config.js";
import { EMBEDDED } from "../embedded/embedded.js";
import { parseServerMessage } from "@lazarus/protocol/serverMessage";
import { parseServerFacts, type ServerFacts } from "@lazarus/automation/model/serverOptions";
import { CONNECTION_CLOSED, CONNECTION_FAILED, REQUEST_REFUSED } from "./connectionText.js";
import { noteErrorFrame } from "./expiredReplies.js";
import { parseTurnstileInfo, turnstileFields, type TurnstileInfo, type TurnstileResult } from "../auth/turnstile.js";
export { REQUEST_CONTACT_MAX, REQUEST_KINDS, REQUEST_TEXT_MAX, MIN_PASSWORD, fmtDate, fmtDay, fmtMinutes, kindLabel, passwordProblem } from "./accountFormat.js";
import { bindKept } from "../auth/keptSignIn.js";
import type { AccountAck, AccountInfo, AccountReply, PlayerRequestItem, RequestKind } from "./useGameConnection.js";

const decoder = new TextDecoder();
const asText = (data: unknown): string | null =>
  typeof data === "string" ? data : data instanceof ArrayBuffer ? decoder.decode(data) : null;

/**
 * SYS-platform-beta/edge-restart-oneshot-sockets: the edge's word on an engine restart, to a one-shot socket. `"gone"`: this
 * socket's request was not delivered (`dropped`); `"down"`: the engine is going down, and a request it already took is still
 * answered within its drain (LINK_DRAIN_MS). Anything else: null. Before C3 a restart refused the socket (503) and the caller
 * fell back at once; held by the edge, it would wait until the edge's pre-login deadline after the relink.
 */
export function linkDown(msg: { type?: unknown; up?: unknown; dropped?: unknown } | null): "gone" | "down" | null {
  if (!msg || msg.type !== "link" || msg.up !== false) return null;
  return msg.dropped === true ? "gone" : "down";
}
/** How long a one-shot write waits for its answer after `"down"`: the engine's drain budget (LINK_DRAIN_MS). */
// cap: derived engine LINK_DRAIN_MS in packages/engine/src/net/server.ts
export const LINK_DOWN_REPLY_MS = 2_000;

/** One lobby `account` call: the picker adds the stored name + token. */
export type AccountCall = (payload: { action: string; [key: string]: unknown }) => Promise<AccountReply>;

/**
 * One short-lived exchange on a fresh socket (`account` with name + token, or `recover`): the server answers and closes. The
 * reply is complete at the first `accountAck`, `accountInfo`, `playerRequests` or `error`; a `recoveryCode` before the ack is
 * kept. The stored token is not rotated by these requests, so nothing is saved here.
 */
export function accountExchange(request: Record<string, unknown>): Promise<AccountReply> {
  return new Promise((resolve) => {
    let done = false;
    const out: AccountReply = {};
    const finish = (reply: AccountReply) => {
      if (done) return;
      done = true;
      resolve(reply);
    };
    let ws: WebSocket;
    try {
      ws = new WebSocket(WS_URL);
    } catch {
      finish({ error: CONNECTION_FAILED });
      return;
    }
    ws.addEventListener("open", () => ws.send(JSON.stringify(request)));
    ws.addEventListener("message", (event: MessageEvent) => {
      const raw = asText(event.data);
      if (raw === null) return;
      const msg = parseServerMessage(raw);
      if (!msg) return;
      const down = linkDown(msg);
      if (down === "gone") {
        finish({ error: CONNECTION_FAILED });
        ws.close();
      } else if (down === "down") {
        setTimeout(() => {
          if (done) return;
          finish({ error: CONNECTION_FAILED });
          ws.close();
        }, LINK_DOWN_REPLY_MS);
      } else if (msg.type === "recoveryCode" && typeof msg.code === "string") {
        out.recoveryCode = msg.code;
      } else if (msg.type === "accountAck") {
        // Sign out others / a password change end this device's kept sign-in too, and hand it a fresh grant (s523).
        bindKept(msg.keepGrant);
        out.ack = msg;
        finish(out);
        ws.close();
      } else if (msg.type === "accountInfo") {
        out.info = msg;
        finish(out);
        ws.close();
      } else if (msg.type === "playerRequests" && Array.isArray(msg.items)) {
        out.requests = msg.items as PlayerRequestItem[];
        finish(out);
        ws.close();
      } else if (msg.type === "accountExport" && msg.data && typeof msg.data === "object") {
        out.exportData = msg.data as Record<string, unknown>;
        finish(out);
        ws.close();
      } else if (msg.type === "error") {
        noteErrorFrame(msg);
        finish({ error: typeof msg.text === "string" ? msg.text : REQUEST_REFUSED });
        ws.close();
      }
    });
    ws.addEventListener("close", () => finish(out.ack || out.info || out.requests || out.exportData ? out : { error: CONNECTION_CLOSED }));
    ws.addEventListener("error", () => finish({ error: CONNECTION_FAILED }));
  });
}

/** The sign-in screen's "Forgot password?" (`recover`, no token). */
export function recoverAccount(name: string, code: string, newPassword: string, check?: TurnstileResult | null): Promise<AccountReply> {
  return accountExchange({ type: "recover", name, code, newPassword, ...turnstileFields(check) });
}

/** Message Sysop from the signed-in game socket: no name/token, the socket stays open; the answer is an `accountAck`. */
export function sendLiveRequest(ws: WebSocket | null, kind: RequestKind, text: string, contact: string): Promise<AccountAck> {
  return new Promise((resolve) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      resolve({ action: "request", ok: false, text: "You are not connected. Reconnect, then try again." });
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== "string" || !event.data.includes('"accountAck"')) return;
      try {
        const msg = parseServerMessage(event.data);
        if (msg?.type === "accountAck" && msg.action === "request") {
          ws.removeEventListener("message", onMessage);
          resolve(msg);
        }
      } catch { /* not for us */ }
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ type: "account", action: "request", kind, text, ...(contact ? { contact } : {}) }));
  });
}

/**
 * Message Sysop while the game socket is down (SYS-platform-beta/bug-report-offline): the same request on a short socket
 * with the stored name + token, as the character list does. Its own error shows when the server cannot be reached.
 */
export async function sendRequestShortSocket(name: string, token: string | null, kind: RequestKind, text: string, contact: string): Promise<AccountAck> {
  if (!token) return { action: "request", ok: false, text: "Please sign in again." };
  const r = await accountExchange({ type: "account", name, token, action: "request", kind, text, ...(contact ? { contact } : {}) });
  return r.ack ?? { action: "request", ok: false, text: r.error ?? "The server didn't respond. Try again." };
}

/** The player's own requests on a short socket (the game socket is down); null when it could not be asked. */
export async function fetchRequestsShortSocket(name: string, token: string | null): Promise<PlayerRequestItem[] | null> {
  if (!token) return null;
  return (await accountExchange({ type: "account", name, token, action: "requests" })).requests ?? null;
}

/** The player's own requests over the signed-in game socket (`account` action `requests`); null when it could not be asked. */
export function fetchLiveRequests(ws: WebSocket | null): Promise<PlayerRequestItem[] | null> {
  return new Promise((resolve) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => {
      ws.removeEventListener("message", onMessage);
      resolve(null);
    }, 8000);
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== "string" || !event.data.includes('"playerRequests"')) return;
      try {
        const msg = parseServerMessage(event.data);
        if (msg?.type === "playerRequests" && Array.isArray(msg.items)) {
          clearTimeout(timer);
          ws.removeEventListener("message", onMessage);
          resolve(msg.items as PlayerRequestItem[]);
        }
      } catch { /* not for us */ }
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ type: "account", action: "requests" }));
  });
}

/** Tells the server which answers were cleared from Notices; false when the socket is not open. */
export function sendRequestsSeen(ws: WebSocket, marks: string[]): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify({ type: "account", action: "requestsSeen", marks }));
  return true;
}

/** What `signupInfo` says about the sign-up form: the invite gate and (email pack) the address requirement. */
export interface SignupInfo {
  inviteRequired: boolean;
  /** Email is required: sign-up needs an address. False on an older server. */
  emailRequired: boolean;
  /** SYS-platform-beta/email-mode-choice: email is on (optional or required): sign-up shows the address field and "Forgot
   * password" can mail a reset link. An older server sends only `emailRequired`, which then means the same. */
  emailOffered: boolean;
  /** SYS-platform-beta/turnstile-option: the public site key and level, only while the server has the check on. */
  turnstile?: TurnstileInfo;
  /** SYS-platform-beta/privacy-story: what the privacy notice page and the sign-up box state. Absent on an older server. */
  privacy?: PrivacyInfo;
}

/** The facts the privacy notice states (net/protocol.ts `PrivacyInfo`). */
export interface PrivacyInfo {
  version: number;
  operator: string;
  contact: string;
  /** The sysop's test-server note, shown first; empty = none (an older server sends none). */
  testNote: string;
  emailPack: boolean;
  idleEraseYears: number;
  backupKeep: number;
  backupIntervalMin: number;
  /** s334: the daily / weekly tiers (0 = off; an older server sends neither). */
  backupDaily: number;
  backupWeekly: number;
  offhost: "encrypted" | "plain" | "none";
  turnstile: boolean;
  bugForwarding: boolean;
  telemetry: boolean;
  /** SYS-platform-beta/client-privacy-play-counts-line: the daily play counts for builders are on (an older server sends none). */
  playCounts: boolean;
}

function parsePrivacy(v: unknown): PrivacyInfo | undefined {
  if (!v || typeof v !== "object") return undefined;
  const p = v as Record<string, unknown>;
  if (typeof p.version !== "number") return undefined;
  const num = (x: unknown) => (typeof x === "number" ? x : 0);
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  return {
    version: p.version, operator: str(p.operator), contact: str(p.contact), testNote: str(p.testNote), emailPack: p.emailPack === true,
    idleEraseYears: num(p.idleEraseYears), backupKeep: num(p.backupKeep), backupIntervalMin: num(p.backupIntervalMin),
    backupDaily: num(p.backupDaily), backupWeekly: num(p.backupWeekly),
    offhost: p.offhost === "encrypted" || p.offhost === "plain" ? p.offhost : "none",
    turnstile: p.turnstile === true, bugForwarding: p.bugForwarding === true,
    telemetry: p.telemetry === true, playCounts: p.playCounts === true,
  };
}

/**
 * The sign-up form follows the server's gates (`signupInfo`, SYS-platform-beta/signup-invite-field-gate, email-pack). Null when
 * the server could not be asked: the form then keeps the invite field and shows no email field.
 */
export function fetchSignupInfo(): Promise<SignupInfo | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: SignupInfo | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    let ws: WebSocket;
    try {
      ws = new WebSocket(WS_URL);
    } catch {
      finish(null);
      return;
    }
    ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "signupInfo" })));
    ws.addEventListener("message", (event: MessageEvent) => {
      const raw = asText(event.data);
      if (raw === null) return;
      try {
        const msg = parseServerMessage(raw);
        if (!msg) return;
        // edge-restart-oneshot-sockets: a read, so any restart word ends it now: the form shows as with no answer
        if (linkDown(msg)) {
          finish(null);
          ws.close();
          return;
        }
        if (msg.type === "signupInfo" && typeof msg.inviteRequired === "boolean") {
          const turnstile = parseTurnstileInfo(msg.turnstile);
          const privacy = parsePrivacy(msg.privacy);
          finish({
            inviteRequired: msg.inviteRequired, emailRequired: msg.emailRequired === true,
            emailOffered: msg.emailOffered === true || msg.emailRequired === true,
            ...(turnstile ? { turnstile } : {}), ...(privacy ? { privacy } : {}),
          });
        }
      } catch {
        /* a malformed answer: no facts */
      }
    });
    ws.addEventListener("close", () => finish(null));
    ws.addEventListener("error", () => finish(null));
  });
}

/**
 * The rates line's facts (`serverFacts`, SYS-platform-beta/rates-line): one exchange on a fresh socket, no sign-in. Null when
 * the server could not be asked or is older (the line then stays hidden). The banner, the system name and the rates line all ask
 * as a page opens: they share one answer (socketTurns.ts).
 */
export const fetchServerFacts: () => Promise<ServerFacts | null> = shared(() => inTurn(askServerFacts));

function askServerFacts(): Promise<ServerFacts | null> {
  // play-page-opaque-origin-fetches: the sandbox play socket takes only the ticket's `resume` and closes anything else 4401, so
  // the play page never asks (its rates line, banner and system name stay hidden).
  if (EMBEDDED) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: ServerFacts | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    let ws: WebSocket;
    try {
      ws = new WebSocket(WS_URL);
    } catch {
      finish(null);
      return;
    }
    ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "serverFacts" })));
    ws.addEventListener("message", (event: MessageEvent) => {
      const raw = asText(event.data);
      if (raw === null) return;
      try {
        const msg = parseServerMessage(raw);
        if (!msg) return;
        // edge-restart-oneshot-sockets: a read, so any restart word ends it now: the rates line stays hidden
        if (linkDown(msg)) {
          finish(null);
          ws.close();
          return;
        }
        const facts = parseServerFacts(msg);
        if (facts) finish(facts);
      } catch {
        /* a malformed answer: no facts */
      }
    });
    ws.addEventListener("close", () => finish(null));
    ws.addEventListener("error", () => finish(null));
  });
}

/** The invite gate alone (kept for callers that only need it). */
export async function fetchInviteRequired(): Promise<boolean | null> {
  const info = await fetchSignupInfo();
  return info ? info.inviteRequired : null;
}

/** The sign-in screen's "Email me a reset link" (pack on): the same ack whether or not the address is known. */
export function forgotPasswordByEmail(email: string, check?: TurnstileResult | null): Promise<AccountReply> {
  return accountExchange({ type: "forgotPassword", email, ...turnstileFields(check) });
}

export type EmailLinkAction = "verify" | "unsubscribe" | "reset";

/** A mail link's action (`#verify=`, `#unsubscribe=`, `#reset=`): one short exchange, `accountAck {action:"emailLink"}`. */
export function emailLinkExchange(action: EmailLinkAction, token: string, newPassword?: string): Promise<AccountReply> {
  return accountExchange({ type: "emailLink", action, token, ...(newPassword !== undefined ? { newPassword } : {}) });
}
