// SYS-platform-beta/edge-gateway-process: the edge process entry (plan §4). Its host settings come from the environment:
//   EDGE_PORT (default 3400), EDGE_HOST (127.0.0.1): the public port Caddy (or the dev client) talks to.
//   ENGINE_LINK_PATH, or ENGINE_LINK_PORT (+ ENGINE_LINK_HOST): the engine's link listener.
//   ENGINE_HTTP_PATH (a Unix socket, compose), or ENGINE_HTTP_PORT (+ ENGINE_HTTP_HOST, loopback): the engine's game HTTP.
//   ENGINE_LINK_SECRET, or ENGINE_LINK_SECRET_FILE: the link secret (edge-link-auth, C4).
//   KEEPALIVE_MS. The Origin check, proxy trust and the socket limits (RATE_LIMITS, TEST_GAME_SPEED scaling) are the engine's:
//   it sends them as the link's `config` (C4), so this process reads no settings file and holds no secret but the link's.
import { readFileSync } from "node:fs";
import { log } from "@lazarus/protocol/log";
import { Edge } from "./edge.js";

const env = process.env;
const num = (v: string | undefined): number | undefined => (v && Number.isFinite(Number(v)) ? Number(v) : undefined);
const linkPort = num(env.ENGINE_LINK_PORT);
if (!env.ENGINE_LINK_PATH && linkPort === undefined) {
  console.error("Set ENGINE_LINK_PATH (a Unix socket) or ENGINE_LINK_PORT: the engine's link listener.");
  process.exit(1);
}
// C4 (edge-link-auth): the link secret, from ENGINE_LINK_SECRET (compose: the installer's, in deploy/.env) or
// ENGINE_LINK_SECRET_FILE (a dev stack: the engine writes a new one at each start, so it is read at each connect).
const secretFile = env.ENGINE_LINK_SECRET_FILE;
const secretValue = env.ENGINE_LINK_SECRET;
if (!secretValue && !secretFile) {
  console.error("Set ENGINE_LINK_SECRET, or ENGINE_LINK_SECRET_FILE for a dev stack: the secret the engine asks on the link.");
  process.exit(1);
}
const secret = secretValue ? secretValue : () => readFileSync(secretFile!, "utf8").trim();
const engineHttpPort = num(env.ENGINE_HTTP_PORT);
const engineHttpPath = env.ENGINE_HTTP_PATH || undefined;
if (engineHttpPort === undefined && !engineHttpPath) {
  console.error("Set ENGINE_HTTP_PATH (a Unix socket) or ENGINE_HTTP_PORT (loopback): the engine's game HTTP.");
  process.exit(1);
}

const edge = new Edge({
  port: num(env.EDGE_PORT) ?? 3400,
  host: env.EDGE_HOST ?? "127.0.0.1",
  link: env.ENGINE_LINK_PATH ? { path: env.ENGINE_LINK_PATH, secret } : { port: linkPort, host: env.ENGINE_LINK_HOST, secret },
  engineHttp: engineHttpPath ? { path: engineHttpPath } : { port: engineHttpPort, host: env.ENGINE_HTTP_HOST },
  // C4: the Origin, proxy trust and limits come from the engine's link `config`, never from this process's environment
  keepaliveMs: num(env.KEEPALIVE_MS) ?? 30_000,
});
await edge.listening();
log("info", "edge_started", { port: edge.port, link: env.ENGINE_LINK_PATH ?? linkPort, engineHttp: engineHttpPath ?? engineHttpPort });

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => edge.stop(() => process.exit(0)));
}
