/**
 * SYS-platform-beta/runner-move-echo (owner s607). The runner's moves show in the terminal the way a typed line does, dimmed so
 * they read as the runner's: the scrollback says which way it went. It echoes only the command the client itself sent, so it
 * reveals nothing the game didn't say.
 *
 * The line goes to the terminal directly, never over the socket. The stream tap, the line parser, the room tracker and the bug
 * report all read the socket's messages, so none of them can take an echo for server output.
 */
import type { Render } from "./writeLog.js";

const DIRECTION = /^(?:n|s|e|w|ne|nw|se|sw|u|d|north|south|east|west|northeast|northwest|southeast|southwest|up|down)$/i;

/** Whether a bare line is a compass or up/down move. A route step's own phrase ("pull chain") is flagged by the sender instead. */
export function isRunnerMove(command: string): boolean {
  return DIRECTION.test(command.trim());
}

const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

/** The terminal write for one echoed line: dim, on its own line, as the terminal's log records it (it rewraps at any width). */
export function runnerEchoRender(command: string): Render {
  const text = command.trim().replace(/[\x00-\x1f\x7f]/g, "");
  return () => `${DIM}${text}${RESET}\r\n`;
}

type Listener = (render: Render) => void;
const listeners = new WeakMap<object, Set<Listener>>();

/** The terminal on `ws` listens for the runner's echoes; returns the unsubscribe. */
export function onRunnerEcho(ws: object, fn: Listener): () => void {
  let set = listeners.get(ws);
  if (!set) listeners.set(ws, (set = new Set()));
  const mine = set;
  mine.add(fn);
  return () => void mine.delete(fn);
}

/** party-rejoin-after-drop: a client line about the runner's own doing (a note that it dropped copper to move again), dimmed like an echo. */
export function echoRunnerNote(ws: object | null, text: string): void {
  emitTo(ws, runnerEchoRender(text));
}

/** client-dead-link-lines-lost: a client line about the link, dimmed, below the prompt the drop left on screen. */
export function echoLinkNote(ws: object | null, text: string): void {
  const line = runnerEchoRender(text);
  emitTo(ws, (cols) => `\r\n${line(cols)}`);
}

function emitTo(ws: object | null, render: Render): void {
  const set = ws ? listeners.get(ws) : undefined;
  if (set) for (const fn of set) fn(render);
}

/**
 * The one helper every runner send goes through: echoes a move to the terminal of `ws`. `routeStep`: the sender knows the line
 * is a route step sent as a move (any words, from the data); otherwise only a bare direction is echoed.
 */
export function isEchoed(command: string, routeStep = false): boolean {
  return routeStep || isRunnerMove(command);
}

export function echoRunnerMove(ws: object | null, command: string, routeStep = false): void {
  if (!ws || !isEchoed(command, routeStep)) return;
  const set = listeners.get(ws);
  if (!set) return;
  const render = runnerEchoRender(command);
  for (const fn of set) fn(render);
}
