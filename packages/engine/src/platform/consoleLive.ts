/**
 * SYS-platform-beta/console-live-view: one stream from the console server (server-sent events, GET /api/live) pushes
 * every shared card. Before it, each card asked on its own timer (online pill 10 s, Connections 5 s, container 30 s), and
 * every open tab or phone repeated those asks: each `status` was a `docker exec` plus a round trip through the engine's
 * admin queue.
 *
 * Now each source is read once, on its own interval, only while at least one page is connected, and a value goes out
 * only when it differs from the last one sent. A new page gets the latest value of every topic at once. `refresh` re-reads
 * a source (the server calls it after an action that changes state), at once or REFRESH_GAP_MS after its last read began;
 * `publish` pushes a value no poll produces (the update command's step progress, SYS-platform-beta/update-command).
 *
 * The page keeps its old timers as the fallback while the stream is down, and the `hello` event carries the console's
 * version: a page that reconnects after the console restarted onto new code sees a new version and offers a reload.
 * A heartbeat comment keeps proxies and phones from timing the stream out, and ends it once the sign-in is gone.
 */
import type { ServerResponse } from "node:http";

/** SYS-platform-beta/console-poller-coalesce: refreshes of one source start its reads at least this far apart, so no chain of
 *  done -> refresh -> done can flood the engine (s553: ~135 reads a second). A refresh inside the gap waits for its end. */
// cap: source the game runs queued admin rows once a second (packages/engine/src/net/server/adminPoll.ts), so faster reads show nothing new
export const REFRESH_GAP_MS = 1_000;

export interface LiveSource {
  topic: string;
  /** How often to read it while a page is connected. */
  everyMs: number;
  read(): Promise<unknown>;
}

export interface ConsoleLive {
  /** Start a stream on `res`; `signedIn` is asked at each heartbeat, and a false ends the stream. */
  attach(res: ServerResponse, signedIn: () => boolean): void;
  /** Push `data` on `topic` now (skipped when it equals the last value sent on it). */
  publish(topic: string, data: unknown): void;
  /** Re-read these sources, REFRESH_GAP_MS apart at least. A refresh during a read or the gap is delayed, never dropped. */
  refresh(...topics: string[]): void;
  clients(): number;
  /** End every stream and stop every timer. */
  close(): void;
}

export interface LiveOptions {
  /** Sent first on every stream (the console's version). */
  hello: unknown;
  heartbeatMs?: number;
  /** Headers every response carries (the console's CSP etc.). */
  headers?: Record<string, string>;
}

interface Poller {
  source: LiveSource;
  timer?: ReturnType<typeof setTimeout>;
  running: boolean;
  /** A refresh came during the read: read once more, for what changed since it began. */
  again: boolean;
  /** When the last read began (performance.now: a clock change must not stretch the gap). */
  began: number;
}

/** One SSE frame. `data` is JSON on one line, so no line of it can end the frame early. */
export function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data ?? null)}\n\n`;
}

export function createConsoleLive(sources: LiveSource[], opts: LiveOptions): ConsoleLive {
  const heartbeatMs = opts.heartbeatMs ?? 25_000;
  const streams = new Map<ServerResponse, () => boolean>();
  const last = new Map<string, string>(); // topic -> the last frame sent on it
  const pollers = new Map(sources.map((s) => [s.topic, { source: s, running: false, again: false, began: -Infinity } as Poller]));
  let beat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const write = (res: ServerResponse, chunk: string) => {
    if (!res.writableEnded && !res.destroyed) res.write(chunk);
  };
  const publish = (topic: string, data: unknown) => {
    const frame = sseFrame(topic, data);
    if (last.get(topic) === frame) return;
    last.set(topic, frame);
    for (const res of streams.keys()) write(res, frame);
  };

  const schedule = (p: Poller, ms: number) => {
    if (p.timer) clearTimeout(p.timer);
    p.timer = undefined;
    if (closed || streams.size === 0) return;
    p.timer = setTimeout(() => void run(p), ms);
    p.timer.unref?.();
  };
  const run = async (p: Poller): Promise<void> => {
    if (p.running) return;
    if (p.timer) clearTimeout(p.timer);
    p.timer = undefined;
    p.running = true;
    p.began = performance.now();
    try {
      publish(p.source.topic, await p.source.read());
    } catch (err) {
      publish(p.source.topic, { error: err instanceof Error ? err.message : String(err) });
    } finally {
      p.running = false;
    }
    if (p.again) { p.again = false; request(p); } else schedule(p, p.source.everyMs);
  };
  /** Read `p` now, or when the gap since its last read ends. */
  const request = (p: Poller): void => {
    if (p.running) { p.again = true; return; }
    const wait = p.began + REFRESH_GAP_MS - performance.now();
    if (wait > 0) schedule(p, wait);
    else void run(p);
  };

  const drop = (res: ServerResponse) => {
    if (!streams.delete(res)) return;
    if (!res.writableEnded) res.end();
    if (streams.size > 0) return;
    // A polled value is stale by the time the next page connects: it gets a fresh read instead. Published-only topics
    // (update progress) stay, so a page that comes back mid-update still sees the last step.
    for (const p of pollers.values()) { if (p.timer) clearTimeout(p.timer); p.timer = undefined; last.delete(p.source.topic); }
    if (beat) clearInterval(beat);
    beat = undefined;
  };

  return {
    attach(res, signedIn) {
      if (closed) { res.writeHead(503).end(); return; }
      res.writeHead(200, {
        ...opts.headers,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.on("close", () => drop(res));
      const first = streams.size === 0;
      streams.set(res, signedIn);
      // retry: how soon the browser reconnects after the console restarts.
      write(res, `retry: 3000\n\n${sseFrame("hello", opts.hello)}`);
      for (const frame of last.values()) write(res, frame);
      if (first) {
        for (const p of pollers.values()) if (!p.running) void run(p);
        beat = setInterval(() => {
          for (const [r, ok] of [...streams]) {
            if (!ok()) drop(r);
            else write(r, ": ping\n\n");
          }
        }, heartbeatMs);
        beat.unref?.();
      }
    },
    publish,
    refresh(...topics) {
      if (streams.size === 0) {
        for (const t of topics) last.delete(t); // stale by the time a page connects: read it fresh then
        return;
      }
      for (const t of topics) {
        const p = pollers.get(t);
        if (p) request(p);
      }
    },
    clients: () => streams.size,
    close() {
      closed = true;
      for (const res of [...streams.keys()]) drop(res);
    },
  };
}
