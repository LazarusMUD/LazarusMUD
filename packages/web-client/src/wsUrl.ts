/**
 * The game WebSocket (SYS-platform-beta/tls-config). `VITE_WS_URL` wins; the dev server talks to
 * the engine directly; a production build is served by the reverse proxy that also forwards `/ws`
 * to the engine, so it connects same-origin (wss under TLS).
 */
export function resolveWsUrl(
  env: { VITE_WS_URL?: string; DEV: boolean },
  loc: { protocol: string; host: string },
): string {
  if (env.VITE_WS_URL) return env.VITE_WS_URL;
  if (env.DEV) return "ws://localhost:3400";
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/ws`;
}

/**
 * The dev server's proxy target for the kept sign-in route (vite.config.ts): the HTTP origin of the engine the page's WebSocket
 * reaches, so a dev page on a stream's port block does not post to the default engine (SYS-platform-beta/client-console-errors-uncounted).
 */
export function devEngineHttp(wsUrl: string | undefined): string {
  if (!wsUrl) return "http://localhost:3400";
  const u = new URL(wsUrl);
  return `${u.protocol === "wss:" ? "https" : "http"}://${u.host}`;
}
