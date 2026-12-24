import { parseServerMessage } from "@lazarus/protocol/serverMessage";
/**
 * SYS-platform-beta/offline-push (ADR-0027, owner s353): "Tell me when it ends" for an offline run. This device's browser
 * subscription is kept by the game server for the account; the server pushes only a run's end (with why; a death is one).
 * On an iPhone or iPad a web page can take pushes only from the Home Screen app.
 */

/** What this browser can do: push works, only from the Home Screen app (iOS in Safari), or not at all. */
export type PushSupport = "ok" | "home-screen" | "unsupported";

/** The browser pieces the push needs (injectable for tests). */
/** How long the tick waits on the permission prompt before it gives up. */
// cap: safety wait for the push prompt
export const PROMPT_WAIT_MS = 20_000;
/** How long `ask` waits on the browser for this device's subscription before it asks the server anyway. */
// cap: safety wait for an existing push answer
export const EXISTING_WAIT_MS = 3_000;

export interface PushEnv {
  support(): PushSupport;
  /** The permission prompt; call it first in the click (Safari wants it inside the gesture). */
  requestPermission(): Promise<NotificationPermission>;
  /** This device's subscription, if it has one. */
  existing(): Promise<{ endpoint: string } | null>;
  /** Register the worker and subscribe with the server's key; the browser's `toJSON()` of it. */
  subscribe(key: string): Promise<{ endpoint: string; json: unknown }>;
}

export function browserPushEnv(): PushEnv {
  const iOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return {
    support() {
      const has = typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      if (has) return "ok";
      return iOS() ? "home-screen" : "unsupported";
    },
    requestPermission: () => Notification.requestPermission(),
    async existing() {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      return sub ? { endpoint: sub.endpoint } : null;
    },
    async subscribe(key) {
      await navigator.serviceWorker.register("/sw.js");
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription())
        ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) });
      return { endpoint: sub.endpoint, json: sub.toJSON() };
    },
  };
}

function fromB64u(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Reads a server frame; null unless it is a `push` status. */
export function parsePushMessage(data: unknown): { key: string; on: boolean } | null {
  if (typeof data !== "string" || !data.includes('"push"')) return null;
  const m = parseServerMessage(data);
  if (m?.type === "push" && m.op === "status" && typeof m.key === "string") return { key: m.key, on: !!m.on };
  return null;
}

/** Where push works only from the Home Screen app (iOS in Safari): what the chip says instead of the tick. */
export const HOME_SCREEN_HINT = "To be told when it ends, play from your Home Screen";
/** No push in this browser at all: what the chip says instead of the tick. */
export const PUSH_UNSUPPORTED_HINT = "This browser can't send notifications";
/** The server has not answered about this device yet (the tick needs its key). */
export const PUSH_WAITING_HINT = "Checking notifications…";

/** This device's "Tell me when it ends": what the server says, and turning it on or off. */
export class OfflinePush {
  key: string | null = null;
  on = false;
  busy = false;
  note: string | null = null;
  private endpoint: string | null = null;

  constructor(
    private readonly send: (frame: object) => void,
    private readonly env: PushEnv,
    private readonly changed: () => void = () => {},
  ) {}

  get support(): PushSupport {
    return this.env.support();
  }

  /** Ask the server about this device (on a new socket). */
  async ask(): Promise<void> {
    if (this.env.support() !== "ok") return;
    // offline-push-tick-missing (s440): the server is asked even when the browser's lookup stalls (it gives the key; the
    // tick waits on it). Without the endpoint the server just reports "off" for this device.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const found = await Promise.race([
        this.env.existing(),
        new Promise<"slow">((done) => (timer = setTimeout(() => done("slow"), EXISTING_WAIT_MS))),
      ]).finally(() => clearTimeout(timer));
      this.endpoint = found === "slow" ? this.endpoint : found?.endpoint ?? null;
    } catch {
      this.endpoint = null;
    }
    this.send({ type: "push", op: "get", ...(this.endpoint ? { endpoint: this.endpoint } : {}) });
  }

  onServer(msg: { key: string; on: boolean }): void {
    this.key = msg.key;
    this.on = msg.on;
    this.busy = false;
    this.changed();
  }

  /** The player's tick (a click: the permission prompt comes first, inside it). */
  async set(on: boolean): Promise<void> {
    if (this.busy) return;
    this.note = null;
    if (!on) {
      if (this.endpoint) this.send({ type: "push", op: "unsubscribe", endpoint: this.endpoint });
      this.on = false;
      this.changed();
      return;
    }
    if (this.env.support() !== "ok" || !this.key) return;
    this.busy = true;
    this.changed();
    try {
      // A prompt nobody answers (a quiet permission UI, a headless browser) never settles: give up after a while so the
      // tick is not busy for good (SYS-platform-beta/offline-tellme-tick-busy, s357).
      let timer: ReturnType<typeof setTimeout> | undefined;
      const perm = await Promise.race([
        this.env.requestPermission(),
        new Promise<"unanswered">((done) => (timer = setTimeout(() => done("unanswered"), PROMPT_WAIT_MS))),
      ]).finally(() => clearTimeout(timer));
      if (perm === "unanswered") {
        this.busy = false;
        this.note = "No answer. Allow notifications for this site, then tick again.";
        this.changed();
        return;
      }
      if (perm !== "granted") {
        this.busy = false;
        this.note = "Notifications are blocked. Allow them in your browser's settings.";
        this.changed();
        return;
      }
      const sub = await this.env.subscribe(this.key);
      this.endpoint = sub.endpoint;
      this.send({ type: "push", op: "subscribe", sub: sub.json });
    } catch {
      this.busy = false;
      this.note = "Notifications didn't turn on";
      this.changed();
    }
  }
}
