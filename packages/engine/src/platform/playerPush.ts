import { FALLBACK_PUSH_SUBJECT } from "./pushStore.js";
import { makeVapidKeys, sendPush, type FetchLike, type PushMessage, type VapidKeys } from "./webPush.js";

/**
 * SYS-platform-beta/offline-push (ADR-0027, owner s353): a player's own web push, per account. The sysop's phones are a
 * separate store (`pushStore.ts`, the console's); this one lives in the game's DB (`player_push`), with the game server's own
 * VAPID key in `server_settings`. A push goes out only when an offline run ends (with why; a death is one such end).
 */

/** The game server's VAPID key pair (JSON), made on first use. The private half never leaves the server. */
export const PLAYER_PUSH_VAPID_KEY = "player_push_vapid";

export interface PlayerPushStore {
  serverSettings(): Record<string, string>;
  setServerSetting(key: string, value: string | null): void;
  playerPushes(accountId: number): { endpoint: string; p256dh: string; auth: string }[];
  removePlayerPush(endpoint: string, accountId?: number): boolean;
  notePlayerPush(endpoint: string, error: string | null): void;
}

export function playerVapid(db: Pick<PlayerPushStore, "serverSettings" | "setServerSetting">): VapidKeys {
  const raw = db.serverSettings()[PLAYER_PUSH_VAPID_KEY];
  if (raw) {
    try {
      const k = JSON.parse(raw) as Partial<VapidKeys>;
      if (typeof k.publicKey === "string" && typeof k.privateKey === "string") return { publicKey: k.publicKey, privateKey: k.privateKey };
    } catch {
      // A damaged key: make a new one (devices subscribed to the old one subscribe again).
    }
  }
  const keys = makeVapidKeys();
  db.setServerSetting(PLAYER_PUSH_VAPID_KEY, JSON.stringify(keys));
  return keys;
}

/** The VAPID subject: the site's https origin when the server knows it, else the fallback mailto (FALLBACK_PUSH_SUBJECT). */
export function pushSubject(origin: string | undefined): string {
  return origin && /^https:\/\//.test(origin) ? origin : FALLBACK_PUSH_SUBJECT;
}

/**
 * The browsers' push services (Chrome/Edge/Android: FCM; Firefox: Mozilla autopush; Safari/iOS: Apple; old Edge: WNS). A
 * player hands the server an endpoint it will POST to, so only these hosts are taken (no request to anywhere else).
 */
const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com"];
const PUSH_HOST_SUFFIXES = [".push.apple.com", ".notify.windows.com", ".push.services.mozilla.com"];

export function pushHostOk(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return PUSH_HOSTS.includes(host) || PUSH_HOST_SUFFIXES.some((sfx) => host.endsWith(sfx));
}

/** A subscription as the browser's `PushSubscription.toJSON()` gives it; null unless well formed and on a push service. */
export function readSubscription(raw: unknown): { endpoint: string; p256dh: string; auth: string } | null {
  const s = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (!s || typeof s.endpoint !== "string" || !/^https:\/\/[^\s]{1,2000}$/.test(s.endpoint) || !pushHostOk(s.endpoint)) return null;
  const { p256dh, auth } = s.keys ?? {};
  if (typeof p256dh !== "string" || typeof auth !== "string" || !/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,32}$/.test(auth)) return null;
  return { endpoint: s.endpoint, p256dh, auth };
}

/** The message for a run's end: who, and the card's reason. A tap opens the game. */
export function offlineEndMessage(character: string, why: string): PushMessage {
  return { title: `${character}'s autopilot run ended`, body: why || "The run stopped.", tag: `offline-${character}` };
}

/** Send `msg` to every device of the account; devices the push service says are gone are dropped. */
export async function pushToAccount(
  db: PlayerPushStore,
  accountId: number,
  msg: PushMessage,
  subject: string,
  opts: { fetch?: FetchLike; now?: () => number } = {},
): Promise<{ sent: number; failed: number; gone: number }> {
  const out = { sent: 0, failed: 0, gone: 0 };
  const devices = db.playerPushes(accountId);
  if (!devices.length) return out;
  const vapid = playerVapid(db);
  for (const d of devices) {
    if (!pushHostOk(d.endpoint)) {
      db.removePlayerPush(d.endpoint);
      out.gone++;
      continue;
    }
    const r = await sendPush({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, msg, vapid, subject, opts);
    if (r.ok) {
      out.sent++;
      db.notePlayerPush(d.endpoint, null);
    } else if (r.gone) {
      out.gone++;
      db.removePlayerPush(d.endpoint);
    } else {
      out.failed++;
      db.notePlayerPush(d.endpoint, r.error);
    }
  }
  return out;
}
