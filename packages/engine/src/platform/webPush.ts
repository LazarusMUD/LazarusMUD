/**
 * SYS-platform-beta/console-pwa-push: Web Push from the host (the admin console and the watchdog), with no library.
 * Message encryption is RFC 8291 (aes128gcm, RFC 8188 one record); the sender's identity is VAPID (RFC 8292, ES256 JWT).
 * `webPush.test.ts` checks the encryption byte for byte against RFC 8291's worked example (§5, Appendix A).
 */
import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";

export interface PushSubscriptionKeys { p256dh: string; auth: string }
export interface PushTarget { endpoint: string; keys: PushSubscriptionKeys }
/** The application server's key pair, base64url: `publicKey` = uncompressed P-256 point (65 bytes), `privateKey` = d (32). */
export interface VapidKeys { publicKey: string; privateKey: string }

const b64u = (b: Buffer) => b.toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url");

export function makeVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

function hkdf(salt: Buffer, ikm: Buffer, info: Buffer, length: number): Buffer {
  const prk = createHmac("sha256", salt).update(ikm).digest();
  return createHmac("sha256", prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, length);
}

/** The RFC 8291 body: salt(16) | rs(4) | idlen(1) | as_public(65) | AES-128-GCM(plaintext | 0x02). */
export function encryptPayload(
  plaintext: Buffer,
  keys: PushSubscriptionKeys,
  fixed?: { salt: Buffer; senderPrivate: Buffer }, // tests only: the RFC example's salt and sender key
): Buffer {
  const uaPublic = unb64u(keys.p256dh);
  const authSecret = unb64u(keys.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("bad subscription keys");
  const ecdh = createECDH("prime256v1");
  if (fixed) ecdh.setPrivateKey(fixed.senderPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(16);
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** The VAPID Authorization header for `endpoint` (aud = its origin), valid 12 hours from `nowMs`. */
export function vapidAuthorization(endpoint: string, vapid: VapidKeys, subject: string, nowMs: number): string {
  const pub = unb64u(vapid.publicKey);
  const key = createPrivateKey({
    key: { kty: "EC", crv: "P-256", d: vapid.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
    format: "jwk",
  });
  const part = (o: object) => b64u(Buffer.from(JSON.stringify(o)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: subject })}`;
  const sig = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${vapid.publicKey}`;
}

/** What a phone's service worker receives (console/sw.js shows it; `card` is the console tab a tap opens). */
export interface PushMessage { title: string; body: string; card?: string; tag?: string }

export type PushOutcome = { ok: true } | { ok: false; gone: boolean; status?: number; error: string };
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: Buffer; signal?: AbortSignal; redirect?: "manual" }) => Promise<{ status: number; text(): Promise<string> }>;

/** Send one message to one subscription. `gone` = the browser dropped it (404/410): remove the subscription. */
export async function sendPush(
  target: PushTarget,
  msg: PushMessage,
  vapid: VapidKeys,
  subject: string,
  opts: { fetch?: FetchLike; now?: () => number; ttlSeconds?: number } = {},
): Promise<PushOutcome> {
  const doFetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  try {
    if (!/^https:\/\//.test(target.endpoint)) return { ok: false, gone: true, error: "not an https push address" };
    const body = encryptPayload(Buffer.from(JSON.stringify(msg)), target.keys);
    const res = await doFetch(target.endpoint, {
      method: "POST",
      headers: {
        Authorization: vapidAuthorization(target.endpoint, vapid, subject, (opts.now ?? Date.now)()),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(opts.ttlSeconds ?? 24 * 3600),
        Urgency: "high",
      },
      body,
      signal: AbortSignal.timeout(15_000),
      redirect: "manual", // a push service answers directly; never follow a redirect elsewhere
    });
    if (res.status >= 200 && res.status < 300) return { ok: true };
    const text = (await res.text().catch(() => "")).slice(0, 200);
    return { ok: false, gone: res.status === 404 || res.status === 410, status: res.status, error: `push service answered ${res.status}${text ? `: ${text}` : ""}` };
  } catch (e) {
    return { ok: false, gone: false, error: (e as Error).message };
  }
}
