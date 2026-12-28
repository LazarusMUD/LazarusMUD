import { parseServerMessage } from "@lazarus/protocol/serverMessage";
import { WS_URL } from "../config.js";
import { saveSession } from "../auth/session.js";
import { bindKept, keepWanted } from "../auth/keptSignIn.js";
import { turnstileFields, type TurnstileResult } from "../auth/turnstile.js";
import type { CodePurpose, CodeStepData } from "../auth/codeStep.js";
import { CONNECTION_CLOSED, CONNECTION_FAILED, REQUEST_REFUSED } from "./connectionText.js";
import { noteErrorFrame } from "./expiredReplies.js";
import { LINK_DOWN_REPLY_MS, linkDown } from "./accountApi.js";

/** `codeSent` (net/protocol.ts): the code step opens, or a new code went out. `email: null` = sign-in with no address on file. */
export interface CodeSent {
  purpose: CodePurpose;
  ticket: string;
  email: string | null;
  expiresAt: number | null;
}

/** What one code-step request came to. Each request is its own socket; the server answers and closes. */
export type CodeReply =
  | { kind: "sent"; sent: CodeSent }
  /** `codeAck {ok:false}`: `dead` = the ticket is gone (back to the form or sign-in). */
  | { kind: "nack"; text: string; dead: boolean }
  /** A right code (or a sign-up that needed none): answered like a password sign-in. */
  | { kind: "session"; session: { token: string; expiresAt: number }; recoveryCode?: string }
  | { kind: "error"; text: string };

const decoder = new TextDecoder();
const asText = (data: unknown): string | null =>
  typeof data === "string" ? data : data instanceof ArrayBuffer ? decoder.decode(data) : null;

/**
 * One request on a fresh socket, as `accountExchange` does for the other pre-sign-in requests. A `session` is stored here (it
 * replaces nothing: there was no token) and the reply is complete once the slot list follows or the socket closes.
 */
export function codeExchange(request: Record<string, unknown>): Promise<CodeReply> {
  return new Promise((resolve) => {
    let done = false;
    let session: { token: string; expiresAt: number } | null = null;
    let recoveryCode: string | undefined;
    const finish = (r: CodeReply) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    const finishSession = () => {
      if (session) finish({ kind: "session", session, ...(recoveryCode ? { recoveryCode } : {}) });
    };
    let ws: WebSocket;
    try {
      ws = new WebSocket(WS_URL);
    } catch {
      finish({ kind: "error", text: CONNECTION_FAILED });
      return;
    }
    ws.addEventListener("open", () => ws.send(JSON.stringify(request)));
    ws.addEventListener("message", (event: MessageEvent) => {
      const raw = asText(event.data);
      if (raw === null) return;
      const msg = parseServerMessage(raw);
      if (!msg) return;
      // edge-restart-oneshot-sockets (accountApi.ts linkDown): not delivered, fail now; the engine going down, give a request
      // it already took its drain to answer (a session it stored stands)
      const down = linkDown(msg);
      if (down === "gone") {
        finish({ kind: "error", text: CONNECTION_FAILED });
        ws.close();
      } else if (down === "down") {
        setTimeout(() => {
          if (done) return;
          if (session) finishSession();
          else finish({ kind: "error", text: CONNECTION_FAILED });
          ws.close();
        }, LINK_DOWN_REPLY_MS);
      } else if (msg.type === "codeSent" && typeof msg.ticket === "string" && (msg.purpose === "signup" || msg.purpose === "signin")) {
        finish({
          kind: "sent",
          sent: { purpose: msg.purpose, ticket: msg.ticket, email: typeof msg.email === "string" ? msg.email : null, expiresAt: typeof msg.expiresAt === "number" ? msg.expiresAt : null },
        });
        ws.close();
      } else if (msg.type === "codeAck") {
        finish({ kind: "nack", text: typeof msg.text === "string" ? msg.text : REQUEST_REFUSED, dead: msg.dead === true });
        ws.close();
      } else if (msg.type === "session" && typeof msg.token === "string" && typeof msg.expiresAt === "number") {
        session = { token: msg.token, expiresAt: msg.expiresAt };
        saveSession(session);
        bindKept(msg.keepGrant); // account-stay-signed-in
      } else if (msg.type === "recoveryCode" && typeof msg.code === "string") {
        recoveryCode = msg.code;
      } else if (msg.type === "characters") {
        finishSession();
        ws.close();
      } else if (msg.type === "error") {
        noteErrorFrame(msg);
        finish({ kind: "error", text: typeof msg.text === "string" ? msg.text : REQUEST_REFUSED });
        ws.close();
      }
    });
    ws.addEventListener("close", () => (session ? finishSession() : finish({ kind: "error", text: CONNECTION_CLOSED })));
    ws.addEventListener("error", () => finish({ kind: "error", text: CONNECTION_FAILED }));
  });
}

/** What the sign-up form sends. */
export interface SignupRequest {
  name: string;
  password: string;
  invite?: string;
  /** Blank = no address (Optional mode). */
  email: string;
  notices: boolean;
  privacyVersion?: number;
  turnstile?: TurnstileResult | null;
  /** The ticket of this browser's earlier pending sign-up: dropped by the server before this one is checked. */
  replaces?: string;
}

/** `auth` create on its own socket: a code goes out (`codeSent`), or, with no address, the account is made (`session`). */
export function startSignup(r: SignupRequest): Promise<CodeReply> {
  return codeExchange({
    type: "auth", name: r.name, password: r.password, mode: "create", enter: false, ...(keepWanted() ? { keep: true } : {}),
    ...(r.invite ? { invite: r.invite } : {}),
    email: r.email, notices: r.notices,
    ...(r.privacyVersion !== undefined ? { privacyVersion: r.privacyVersion } : {}),
    ...(r.replaces ? { replaces: r.replaces } : {}),
    ...turnstileFields(r.turnstile),
  });
}

/** `code confirm`: a right code answers like a password sign-in (`enter:false`: the lobby). */
export function confirmCode(ticket: string, code: string): Promise<CodeReply> {
  return codeExchange({ type: "code", action: "confirm", ticket, code, enter: false, ...(keepWanted() ? { keep: true } : {}) });
}

/** `code resend`: a new code to the same address; the old one dies. */
export function resendCode(ticket: string): Promise<CodeReply> {
  return codeExchange({ type: "code", action: "resend", ticket });
}

/** `code address` (sign-in only): the address to send the code to, first or changed. */
export function sendCodeAddress(ticket: string, email: string): Promise<CodeReply> {
  return codeExchange({ type: "code", action: "address", ticket, email });
}

export type { CodeStepData };
