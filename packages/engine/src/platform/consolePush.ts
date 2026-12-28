/**
 * SYS-platform-beta/console-pwa-push: the console on the sysop's phone. Reach (owner s410): Cloudflare Access on the phone
 * console's web address, through the tunnel to the console's Unix socket (accessJwt.ts); its port stays on 127.0.0.1.
 * This module is the phone side of `adminConsole.ts`: the install files (manifest, service worker, icons),
 * pairing a phone without moving the sign-in token (the phone shows a code, the signed-in console approves it), the
 * phones list and event switches, and the minute check that turns new requests, bugs, backup and mail trouble, and tester
 * issues into pushes. The watchdog sends its own (admin/watchdog.ts), from the same `push.json`.
 */
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import type { IssuesResult } from "./githubIssues.js";
import { FALLBACK_PUSH_SUBJECT, loadPushFile, PUSH_EVENTS, pushEventsFrom, pushToAll, writePushFile, type PushEvent, type PushFile, type PushPoll } from "./pushStore.js";
import type { FetchLike } from "./webPush.js";

export interface PhoneFile { type: string; body: string | Buffer }
export type PairState = "waiting" | "approved" | "denied" | "expired";

// cap: abuse phone pairing code lifetime
const PAIR_MS = 10 * 60_000;
// cap: abuse pairing attempts
const PAIR_MAX = 3;
/** A phone's sign-in lasts as long as the desk cookie (adminConsole SESSION_MAX_AGE): then the phone pairs again. */
// cap: abuse phone sign-in lifetime
const PHONE_SIGNIN_MS = 30 * 24 * 60 * 60_000;
// cap: abuse phone sign-ins kept
const PHONE_SIGNIN_MAX = 10;
// Keyed by the desk's session secret, so rotating it (the console's sign everyone out) also ends every phone's sign-in.
const keyed = (key: string, v: string) => createHmac("sha256", key).update(v).digest("hex");

/** A square PNG: dark ground, a light shield. The fallback when the ironclad icon files (`iconDir`) are missing. */
export function iconPng(size: number): Buffer {
  const px = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    const v = (y + 0.5) / size;
    // straight sides down to the middle, then curving in to the point at the bottom
    const half = v < 0.2 || v > 0.82 ? -1 : v < 0.5 ? 0.25 : 0.25 * Math.sqrt(1 - ((v - 0.5) / 0.32) ** 2);
    for (let x = 0; x < size; x++) {
      const on = Math.abs((x + 0.5) / size - 0.5) < half;
      const o = row + 1 + x * 4;
      px[o] = on ? 0xe7 : 0x16; px[o + 1] = on ? 0xc0 : 0x17; px[o + 2] = on ? 0x6a : 0x1a; px[o + 3] = 0xff;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(px)), chunk("IEND", Buffer.alloc(0))]);
}

const MANIFEST = JSON.stringify({
  name: "LazarusMUD Admin", short_name: "LazarusMUD", start_url: "/", scope: "/", display: "standalone",
  background_color: "#101317", theme_color: "#101317",
  icons: [
    { src: "/pwa/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" }, { src: "/pwa/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/pwa/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" }, { src: "/pwa/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
});

/** Shows each push; a tap opens (or focuses) the console on the card the push names. */
const SERVICE_WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(m.title || "LazarusMUD", {
    body: m.body || "", tag: m.tag || undefined, renotify: !!m.tag, icon: "/icon-192.png", badge: "/icon-192.png", data: { card: m.card || "" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const card = (e.notification.data && e.notification.data.card) || "";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { c.postMessage({ card }); if ("focus" in c) return c.focus(); }
    return self.clients.openWindow("/#" + card);
  }));
});
`;

/**
 * Project rule (owner s341): no iOS status-bar blur on any Home Screen app. The game client's recipe
 * (packages/web-client/index.html): capable = yes, NO apple-mobile-web-app-status-bar-style (black-translucent gets a dark
 * scrim on iOS 26.1+, WebKit 317153; the default is an opaque bar), and a theme-color that matches the page. A fresh
 * Home Screen install picks a change up. `pwaHead.test.ts` holds every installable page to it.
 */
export const IOS_PWA_HEAD = `<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="LazarusMUD"><meta name="theme-color" content="#101317">`;

const PAIR_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>LazarusMUD Admin: sign in this phone</title>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="manifest" href="/pwa/manifest.webmanifest">
<link rel="apple-touch-icon" href="/pwa/apple-touch-icon.png"><link rel="icon" href="/pwa/favicon-32.png" type="image/png"><link rel="stylesheet" href="/pair.css">
${IOS_PWA_HEAD}</head>
<body><main><h1>Sign in this phone</h1>
<p>Press the button. A code shows here. Then open the console on your computer, go to <b>System</b>, and approve the same code
under <b>Phones</b>.</p>
<p><button id="go" type="button">Ask to sign in</button></p>
<p id="code" class="code" hidden></p><p id="msg" aria-live="polite"></p></main>
<script src="/pair.js"></script></body></html>
`;
const PAIR_CSS = `body{font:17px/1.5 system-ui,sans-serif;background:#101317;color:#e7e5df;margin:0}main{max-width:30rem;padding:calc(24px + env(safe-area-inset-top)) 16px 24px}
h1{font-size:22px;margin:0 0 8px}button{font:inherit;padding:10px 18px;border-radius:6px;border:0;background:#e7c06a;color:#101317}
.code{font:600 40px/1.2 ui-monospace,monospace;letter-spacing:.15em;margin:16px 0}`;
const PAIR_JS = `const $ = (id) => document.getElementById(id);
const post = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "lazarusmud-console" }, body: JSON.stringify(body || {}) }).then((r) => r.json());
$("go").addEventListener("click", async () => {
  $("go").disabled = true;
  // An iPad's Safari says it is a Mac; a touch screen tells them apart.
  const r = await post("/api/pair/start", { touch: navigator.maxTouchPoints > 1 });
  if (!r.code) { $("msg").textContent = r.error || "Could not start. Try again in a minute."; $("go").disabled = false; return; }
  $("code").hidden = false; $("code").textContent = r.code.slice(0, 3) + " " + r.code.slice(3);
  $("msg").textContent = "Waiting for you to approve this code on your computer. It works for 10 minutes.";
  const tick = async () => {
    const p = await post("/api/pair/poll", { id: r.id }).catch(() => ({ state: "waiting" }));
    if (p.state === "approved") { $("msg").textContent = "Signed in."; location.href = "/"; return; }
    if (p.state === "denied" || p.state === "expired") { $("msg").textContent = p.state === "denied" ? "The code was turned down." : "The code ran out. Press the button again."; $("code").hidden = true; $("go").disabled = false; return; }
    setTimeout(tick, 2000);
  };
  setTimeout(tick, 2000);
});
`;

export interface ConsolePushOptions {
  /** push.json's path (next to the watchdog state). */
  file: string;
  /** The phone's address, e.g. `mybox.tail1234.ts.net` (no scheme); absent = no phone reach yet. */
  phoneHost?: string;
  now?: () => number;
  fetch?: FetchLike;
  /**
   * The console's icon files (`SYS-platform-beta/client-brand-icons`, owner s342: the ironclad scheme): icon-192/512,
   * maskable-192/512, apple-touch-icon (180, opaque) and favicon-32 PNGs. A missing file falls back to `iconPng`.
   */
  iconDir?: string;
}

export function createConsolePush(o: ConsolePushOptions) {
  const now = o.now ?? Date.now;
  let f: PushFile = loadPushFile(o.file);
  const subject = () => (o.phoneHost ? `https://${o.phoneHost}` : FALLBACK_PUSH_SUBJECT);
  const save = () => writePushFile(o.file, { ...f, subject: subject() });
  const pairs = new Map<string, { code: string; at: number; label: string; state: PairState }>();
  const signIns = () => (f.signIns ??= []);
  const icon = (name: string, size: number): PhoneFile => {
    const path = o.iconDir && join(o.iconDir, name);
    return { type: "image/png", body: path && existsSync(path) ? readFileSync(path) : iconPng(size) };
  };
  const files: Record<string, PhoneFile> = {
    "/manifest.webmanifest": { type: "application/manifest+json", body: MANIFEST },
    "/sw.js": { type: "text/javascript; charset=utf-8", body: SERVICE_WORKER },
    "/icon-192.png": icon("icon-192.png", 192),
    "/icon-512.png": icon("icon-512.png", 512),
    "/maskable-192.png": icon("maskable-192.png", 192),
    "/maskable-512.png": icon("maskable-512.png", 512),
    "/apple-touch-icon.png": icon("apple-touch-icon.png", 180),
    "/favicon-32.png": icon("favicon-32.png", 32),
    "/pair": { type: "text/html; charset=utf-8", body: PAIR_PAGE },
    "/pair.js": { type: "text/javascript; charset=utf-8", body: PAIR_JS },
    "/pair.css": { type: "text/css; charset=utf-8", body: PAIR_CSS },
  };
  // console-on-phone (owner s411: a plain "L" on the Home Screen): a phone fetches the Home Screen icon and the manifest
  // without the Cloudflare sign-in, so these install files also live under /pwa/, the one folder the phone route and a
  // Cloudflare Access Bypass let through signed out (PWA_PUBLIC). The root paths stay for pages installed before.
  for (const k of ["/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/maskable-192.png", "/maskable-512.png", "/apple-touch-icon.png", "/favicon-32.png"]) files[`/pwa${k}`] = files[k];
  const sweep = () => { for (const [id, p] of pairs) if (now() - p.at > PAIR_MS) { if (p.state === "waiting") p.state = "expired"; if (now() - p.at > 2 * PAIR_MS) pairs.delete(id); } };
  const label = (ua: string | undefined, touch = false) => {
    const u = ua ?? "";
    const os = /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android" : /Mac OS X/.test(u) ? (touch ? "iPad" : "Mac") : /Windows/.test(u) ? "Windows" : /Linux/.test(u) ? "Linux" : "a device";
    const br = /Edg\//.test(u) ? "Edge" : /Firefox\//.test(u) ? "Firefox" : /CriOS|Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : "a browser";
    return `${br} on ${os}`;
  };

  return {
    phoneHost: o.phoneHost,
    /** The phone's install files and pairing page: no secrets, served signed out. */
    publicFile: (path: string): PhoneFile | undefined => files[path],

    pairStart(ua: string | undefined, touch = false): { id: string; code: string } | { error: string } {
      sweep();
      if ([...pairs.values()].filter((p) => p.state === "waiting").length >= PAIR_MAX) return { error: "Too many codes are waiting. Approve or turn them down on your computer, or wait 10 minutes." };
      const id = randomBytes(24).toString("base64url");
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      pairs.set(id, { code, at: now(), label: label(ua, touch), state: "waiting" });
      return { id, code };
    },
    /**
     * "approved" is answered once, with this phone's own sign-in (the caller sets it as the cookie); the code is spent.
     * The phone never gets the desk's sign-in, so removing it ends its access without signing anyone else out.
     */
    pairPoll(id: unknown, key: string): { state: PairState; cookie?: string } {
      sweep();
      const p = typeof id === "string" ? pairs.get(id) : undefined;
      if (!p) return { state: "expired" };
      if (p.state !== "approved") return { state: p.state };
      pairs.delete(id as string);
      const cookie = randomBytes(32).toString("base64url");
      // Past 30 days a sign-in is dead; over the cap, the oldest phone is signed out rather than refusing an approved code.
      for (const x of signIns().filter((x) => this.stale(x.addedAt))) this.dropSignIn(x.id);
      while (signIns().length >= PHONE_SIGNIN_MAX) this.dropSignIn(signIns()[0]!.id);
      signIns().push({ id: randomBytes(8).toString("hex"), label: p.label, addedAt: new Date(now()).toISOString(), hash: keyed(key, cookie) });
      save();
      return { state: "approved", cookie };
    },
    stale: (addedAt: string) => now() - Date.parse(addedAt) > PHONE_SIGNIN_MS,
    /** The phone sign-in this cookie belongs to, or undefined (unknown, removed or past 30 days). */
    signInFor(cookie: string, key: string): string | undefined {
      if (!cookie) return undefined;
      const h = keyed(key, cookie);
      const s = signIns().find((x) => x.hash === h);
      return s && !this.stale(s.addedAt) ? s.id : undefined;
    },
    /** Sign one phone out: its sign-in and the alerts it turned on both go. */
    dropSignIn(id: unknown): void {
      f.signIns = signIns().filter((x) => x.id !== id);
      f.devices = f.devices.filter((d) => d.signInId === undefined || d.signInId !== id);
      save();
    },

    status() {
      sweep();
      return {
        phoneUrl: o.phoneHost ? `https://${o.phoneHost}/` : null,
        vapidPublicKey: f.vapid.publicKey,
        events: Object.entries(PUSH_EVENTS).map(([key, label]) => ({ key, label, on: f.events[key as PushEvent] })),
        devices: f.devices.map(({ id, label, addedAt, lastOkAt, lastError }) => ({ id, label, addedAt, lastOkAt, lastError })),
        signIns: signIns().filter((x) => !this.stale(x.addedAt)).map(({ id, label, addedAt }) => ({ id, label, addedAt })),
        pairing: [...pairs.values()].filter((p) => p.state === "waiting").map((p) => ({ code: p.code, label: p.label, at: new Date(p.at).toISOString() })),
      };
    },

    /** The signed-in console's phone actions. Returns undefined for a path that is not one of them. */
    async action(path: string, body: Record<string, unknown>, ua: string | undefined, signInId?: string): Promise<{ status: number; json: unknown } | undefined> {
      const ok = (json: unknown) => ({ status: 200, json });
      const bad = (error: string) => ({ status: 400, json: { error } });
      if (path === "/api/pair/approve" || path === "/api/pair/deny") {
        sweep();
        const p = [...pairs.values()].find((x) => x.state === "waiting" && x.code === String(body.code ?? "").replace(/\s/g, ""));
        if (!p) return bad("No phone is waiting with that code. It may have run out: tap Ask to sign in on the phone again.");
        p.state = path === "/api/pair/approve" ? "approved" : "denied";
        return ok(this.status());
      }
      if (path === "/api/push/subscribe") {
        const s = body.subscription as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;
        if (!s || typeof s.endpoint !== "string" || !/^https:\/\//.test(s.endpoint) || s.endpoint.length > 2048 ||
            typeof s.keys?.p256dh !== "string" || typeof s.keys?.auth !== "string") return bad("The browser did not give a push address.");
        f.devices = f.devices.filter((d) => d.endpoint !== s.endpoint);
        if (f.devices.length >= 10) return bad("Ten devices get pushes already. Remove one first.");
        f.devices.push({ id: randomBytes(8).toString("hex"), label: label(ua), addedAt: new Date(now()).toISOString(), endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, ...(signInId ? { signInId } : {}) });
        save();
        return ok(this.status());
      }
      if (path === "/api/push/remove") {
        // A phone's alerts and its sign-in go together: Remove means this phone is no longer the sysop's.
        const d = f.devices.find((x) => x.id === body.id);
        f.devices = f.devices.filter((x) => x.id !== body.id);
        if (d?.signInId) this.dropSignIn(d.signInId);
        save();
        return ok(this.status());
      }
      if (path === "/api/pair/signout") {
        this.dropSignIn(body.id);
        return ok(this.status());
      }
      if (path === "/api/push/events") {
        const key = body.key as PushEvent;
        if (!(key in PUSH_EVENTS) || typeof body.on !== "boolean") return bad("Unknown event.");
        f.events[key] = body.on;
        save();
        return ok(this.status());
      }
      if (path === "/api/push/test") {
        if (!f.devices.length) return bad("No device gets pushes yet.");
        const r = await pushToAll(f, "test", { title: "LazarusMUD test", body: "Pushes reach this device. Tap to open the console.", card: "/server/updates" }, subject(), { fetch: o.fetch, now, only: typeof body.id === "string" ? body.id : undefined });
        this.drop(r.gone);
        return ok({ ...r, ...this.status() });
      }
      return undefined;
    },

    drop(gone: string[]) {
      if (gone.length) f.devices = f.devices.filter((d) => !gone.includes(d.id));
      save();
    },

    /** SYS-platform-beta/update-command: "update ready", once per release tag. Does nothing without a device. */
    async notifyUpdate(tag: string, kind: "engine" | "client"): Promise<number> {
      if (!f.devices.length || !f.events.updates) return 0;
      if (f.updateTag === tag) return 0;
      f.updateTag = tag;
      const body = kind === "client" ? "It changes only the web page. Tap to read the notes and update." : "The game closes for a short while. Tap to read the notes and pick when.";
      const r = await pushToAll(f, "updates", { title: `LazarusMUD ${tag} is ready`, body, card: "/server/updates" }, subject(), { fetch: o.fetch, now });
      this.drop(r.gone);
      return r.sent;
    },

    /** The minute check. Does nothing without a device; a source that fails this time is skipped, not guessed. */
    async pollOnce(cli: () => Promise<{ code: number; stdout: string }>, issues?: () => Promise<IssuesResult>): Promise<number> {
      if (!f.devices.length) return 0;
      const want = (k: PushEvent) => f.events[k];
      let poll: PushPoll | undefined;
      if (want("requests") || want("bugs") || want("backups") || want("mail")) {
        const r = await cli().catch(() => undefined);
        try { if (r && r.code === 0) poll = JSON.parse(r.stdout.trim().split("\n").at(-1)!) as PushPoll; } catch { poll = undefined; }
      }
      let list: { number: number; title: string; reporter: string; labels?: string[] }[] | undefined;
      if (want("issues") && issues) {
        const r = await issues().catch(() => undefined);
        if (r && r.configured && r.ok) list = r.issues;
      }
      const { cursor, events } = pushEventsFrom(f.cursor, poll, list);
      f.cursor = cursor;
      let sent = 0;
      const gone = new Set<string>();
      for (const e of events) {
        const r = await pushToAll(f, e.event, e.msg, subject(), { fetch: o.fetch, now });
        sent += r.sent;
        r.gone.forEach((g) => gone.add(g));
      }
      this.drop([...gone]);
      return sent;
    },
  };
}
export type ConsolePush = ReturnType<typeof createConsolePush>;
