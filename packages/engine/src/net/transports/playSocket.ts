import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { PlaySocket } from "../../content/sandboxPlay.js";

/**
 * editor-sandbox-play S2: the play socket's transport (edge-transport-seam: `ws` lives only in net/transports/). The console
 * accepts an upgrade here after its own checks (adminConsole.ts) and hands the bridge (content/sandboxPlay.ts) a PlaySocket.
 * `maxPayload` closes a socket whose frame is past it (1009), before the frame is read whole.
 */
export function createPlaySocketServer(maxPayload: number): { accept(req: IncomingMessage, socket: Duplex, head: Buffer, then: (s: PlaySocket) => void): void } {
  const wss = new WebSocketServer({ noServer: true, maxPayload });
  return {
    accept: (req, socket, head, then) =>
      wss.handleUpgrade(req, socket, head, (ws) => {
        then({
          send: (f) => ws.send(f),
          close: (code, why) => ws.close(code, why),
          onMessage: (cb) => ws.on("message", (data, isBinary) => cb(isBinary ? null : data.toString())),
          onClose: (cb) => ws.on("close", () => cb()),
          onError: (cb) => ws.on("error", () => cb()),
        });
      }),
  };
}
