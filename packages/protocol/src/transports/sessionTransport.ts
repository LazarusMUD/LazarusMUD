// SYS-platform-beta/edge-transport-seam (plan mmud/docs/plans/edge-and-load.md §3, ADR-0030): one player connection,
// wherever its socket lives. Game code (server.ts, session.ts) sees only this; `ws` is imported only by the transports.
// Host plumbing (ADR-0021: no game effect): the frames, their order and every pacing rule are unchanged.

/**
 * Why a transport closed a connection on its own (no engine `close` call): the server logs it as `server:<cause>`.
 * `keepalive`: a missed ping; `rate-limit`: the frame-rate bucket ran dry; `slow-client`: the outbound buffer passed its bound.
 * `preauth-evicted` / `preauth-deadline`: the edge enforced the pre-login cap or deadline (A5; plan §4 "Edge limits").
 */
export type TransportCause = "keepalive" | "rate-limit" | "slow-client" | "preauth-evicted" | "preauth-deadline";

export interface SessionTransport {
  /** The client address: "local" for an in-process connection; a network transport passes the address it trusted. */
  readonly ip: string;
  readonly userAgent?: string;
  /** A link client the edge had signed in before a relink, resuming (SYS-platform-beta/edge-relink-preauth-cap): out of the pre-login cap. */
  readonly held?: boolean;
  readonly isOpen: boolean;
  /** Queue one frame. Ordered per session; never throws; never blocks the tick. */
  send(frame: string): void;
  /** Group the frames of one turn into one write. Frames sent in one event-loop turn are grouped already; order is unchanged. */
  batch(fn: () => void): void;
  /** Close with a code and a short reason (no code: the client sees 1005, as a bare `ws` close); safe to call twice. */
  close(code?: number, reason?: string): void;
  /** Drop the link with no close frame (the client sees 1006); safe to call twice. */
  terminate(): void;
  /** Is the far end still there? Resolves true on an answer, false after `timeoutMs` (the duplicate-session probe). */
  probe(timeoutMs: number): Promise<boolean>;
  /** One inbound frame. */
  onFrame(cb: (frame: string) => void): void;
  /** Fires once, after the link is gone. `cause` is set when the transport itself closed it. Callbacks run in the order added. */
  onClose(cb: (code: number, reason: string, cause: TransportCause | null) => void): void;
  /** Each keepalive or probe answer; `rttMs` is set for a timed (lag) ping. */
  onPong(cb: (rttMs: number | null) => void): void;
  /** Bytes waiting to go out; diagnostics only (noteDropStats). */
  readonly buffered: number;
  /**
   * SYS-platform-beta/edge-gateway-process: the session left the pre-login state (`account` once known). A transport whose far
   * end enforces the pre-login cap and deadline (the edge) is told; the others ignore it.
   */
  authed?(account: string | null): void;
}

/** The transport of a session with no connection at all: never open, and it drops what it is sent. */
export const CLOSED_TRANSPORT: SessionTransport = {
  ip: "local",
  isOpen: false,
  buffered: 0,
  send() {},
  batch(fn) { fn(); },
  close() {},
  terminate() {},
  probe: () => Promise.resolve(false),
  onFrame() {},
  onClose() {},
  onPong() {},
};
