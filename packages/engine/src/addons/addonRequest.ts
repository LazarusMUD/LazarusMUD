/**
 * addon-api 1.17.0 (SYS-platform-beta/editor-addon-move, M3 part 2b; ADR-0042 rule 4; design mmud/docs/ideas/editor-addon.md
 * §8): what core hands a mount that does its own sign-in, and what it takes back. Pure pieces the console server
 * (platform/adminConsole.ts) and the loader use:
 *  - `addonCookiesIn`: the request's cookies by the add-on's own names. A loopback browser shares cookies across ports, so
 *    core names an add-on's cookie `<name>-<port>` there (as the console's own `nmconsole-<port>`) and hands back only this
 *    port's, with the suffix dropped; by the phone name (https) the plain names. Never the console's own sign-in cookie.
 *  - `addonSetCookies`: `AddonResponse.cookies` as Set-Cookie lines under the console's rules (HttpOnly, SameSite=Strict,
 *    Path = the mount, Secure by https, the per-port name); a bad cookie throws (the caller answers 500, sets none).
 *  - `addonHeaders`: the request's headers without `cookie` and `authorization`.
 *  - `addonSecret`: a per-add-on, per-purpose secret derived from the console's sign-in secret (HMAC), never that secret.
 *  - `addonMail`: the game's mail (platform/mailer.ts) behind `AddonMail`: core sets the sender, checks the message's shape,
 *    and logs each send by add-on name only (no address, no subject: builderAuth.ts's never-logged rule).
 * Host plumbing, no game behaviour (ADR-0021).
 */
import { createHmac } from "node:crypto";
import type { AddonCookie, AddonMail, AddonMailMessage, AddonRequest, AddonResponse } from "@lazarus/addon-api";
import type { Mailer } from "../platform/mailer.js";
import type { AddonMountRequest, EditorResponse } from "../platform/adminConsole.js";

/** The console's own sign-in cookie name (platform/adminConsole.ts COOKIE): never handed to an add-on, never set by one. */
export const CONSOLE_COOKIE = "nmconsole";

const COOKIE_NAME_RE = /^[a-z][a-z0-9_]{0,39}$/;
const COOKIE_VALUE_RE = /^[A-Za-z0-9._~-]{0,512}$/;
const PURPOSE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** A cookie's longest life core sets (400 days: browsers cap there anyway). */
// cap: engineering add-on cookie life, browsers cap at 400 days
export const ADDON_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

/** Where a request came from, for cookie naming: its loopback port (absent by the phone name), and https. */
export interface CookieSite {
  /** The loopback port the browser asked for; absent = the phone name (plain cookie names). */
  port?: number;
  https: boolean;
  /**
   * SYS-platform-beta/editor-remote-builders (ADR-0039 Amendment 2, threat T1): the builders' door. Its host shares a site
   * with the game's, so a sibling page could plant a `Domain=` cookie; there core names an add-on's cookie
   * `__Host-<mount>-<name>` (Secure, Path=/, no Domain: browsers take it only from this host) and reads only those.
   */
  door?: true;
}

const HOST_PREFIX = "__Host-";
/** The door's cookie name prefix for a mount ("/editor" -> "__Host-editor-"): Path=/ there, so the mount is in the name. */
const doorPrefix = (mount: string) => `${HOST_PREFIX}${mount.replace(/^\//, "").replace(/[^a-z0-9]/gi, "_")}-`;

const isConsoleCookie = (name: string) => name === CONSOLE_COOKIE || name.startsWith(`${CONSOLE_COOKIE}-`);

/** The request's cookies (`jar`, as parsed) by the add-on's own names, for this site. */
export function addonCookiesIn(jar: Readonly<Record<string, string>>, site: CookieSite, mount = ""): Record<string, string> {
  const out: Record<string, string> = {};
  if (site.door) {
    const prefix = doorPrefix(mount);
    for (const [k, v] of Object.entries(jar)) {
      if (!k.startsWith(prefix)) continue;
      const name = k.slice(prefix.length);
      if (COOKIE_NAME_RE.test(name) && !isConsoleCookie(name)) out[name] = v;
    }
    return out;
  }
  for (const [k, v] of Object.entries(jar)) {
    if (isConsoleCookie(k)) continue;
    if (site.port === undefined) {
      if (COOKIE_NAME_RE.test(k)) out[k] = v;
      continue;
    }
    const suffix = `-${site.port}`;
    if (!k.endsWith(suffix)) continue;
    const name = k.slice(0, -suffix.length);
    if (COOKIE_NAME_RE.test(name)) out[name] = v;
  }
  return out;
}

/** Set-Cookie lines for an add-on's cookies under `mount`; throws on a bad name, value or age. */
export function addonSetCookies(cookies: readonly AddonCookie[], mount: string, site: CookieSite): string[] {
  if (cookies.length > 10) throw new Error("an add-on may set at most 10 cookies at once");
  return cookies.map((c) => {
    if (!c || typeof c.name !== "string" || !COOKIE_NAME_RE.test(c.name) || isConsoleCookie(c.name)) throw new Error("bad cookie name");
    if (typeof c.value !== "string" || !COOKIE_VALUE_RE.test(c.value)) throw new Error(`bad value for cookie ${c.name}`);
    if (!Number.isInteger(c.maxAge) || c.maxAge < 0 || c.maxAge > ADDON_COOKIE_MAX_AGE) throw new Error(`bad maxAge for cookie ${c.name}`);
    if (site.door) return `${doorPrefix(mount)}${c.name}=${c.value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${c.maxAge}`;
    const name = site.port === undefined ? c.name : `${c.name}-${site.port}`;
    return `${name}=${c.value}; HttpOnly;${site.https ? " Secure;" : ""} SameSite=Strict; Path=${mount}; Max-Age=${c.maxAge}`;
  });
}

/** Header names core keeps from an add-on (they come as `cookies` and `key`). */
const HELD_HEADERS = new Set(["cookie", "authorization"]);

/** A request's headers for an add-on: lower-case names, one string each (repeated ones joined by ", "), without cookie and auth. */
export function addonHeaders(raw: Readonly<Record<string, string | string[] | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const name = k.toLowerCase();
    if (HELD_HEADERS.has(name) || v === undefined) continue;
    out[name] = Array.isArray(v) ? v.join(", ") : v;
  }
  return out;
}

/** `AddonContext.secret`: HMAC-SHA256 of the console's secret over the add-on and purpose, base64url (43 characters). */
export function addonSecret(consoleSecret: string, addon: string, purpose: string): string {
  if (typeof purpose !== "string" || !PURPOSE_RE.test(purpose)) throw new Error("a secret's purpose is lower-case letters, digits and dashes (at most 40)");
  return createHmac("sha256", consoleSecret).update(`lazarus-addon\0${addon}\0${purpose}`).digest("base64url");
}

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

/** `AddonContext.mail` over the console's mailer (read on each call; absent = not set up). */
export function addonMail(addon: string, mailer: (() => Mailer | undefined) | undefined, log: (line: Record<string, unknown>) => void): AddonMail {
  return {
    status() {
      const m = mailer?.();
      if (!m) return { configured: false };
      return { configured: m.configured, ...(m.name ? { name: m.name } : {}), ...(m.missing && !m.configured ? { missing: [...m.missing] } : {}) };
    },
    async send(msg: AddonMailMessage) {
      const m = mailer?.();
      if (!m || !m.configured) throw new Error("The game's mail is not set up.");
      if (!msg || typeof msg.to !== "string" || msg.to.length > 254 || !EMAIL_RE.test(msg.to)) throw new Error("A mail needs one address to send to.");
      if (typeof msg.subject !== "string" || !msg.subject.trim() || msg.subject.length > 200 || /[\r\n]/.test(msg.subject)) throw new Error("A mail needs a one-line subject (at most 200 characters).");
      if (typeof msg.text !== "string" || (msg.html !== undefined && typeof msg.html !== "string")) throw new Error("A mail needs its text.");
      await m.send({ to: msg.to, subject: msg.subject, text: msg.text, ...(msg.html !== undefined ? { html: msg.html } : {}) });
      log({ event: "addon_mail_sent", addon });
    },
  };
}

/** The request as the add-on sees it (1.17.0): `rest` = the path under the mount; its own cookie names, headers without cookie/auth. */
export function addonRequestOf(rest: string, req: Omit<AddonMountRequest, "body">, mount = ""): Omit<AddonRequest, "body"> {
  return {
    method: req.method, path: rest, query: req.query, owner: req.owner,
    headers: addonHeaders(req.headers), cookies: addonCookiesIn(req.cookies, req.site, mount), client: req.client,
    ...(req.key ? { key: req.key } : {}),
  };
}

/** An add-on's answer as the console sends it: its cookies as Set-Cookie lines under `mount`; a bad cookie = `onBad`'s 500, none set. */
export function addonReplyOf(r: AddonResponse, mount: string, site: CookieSite, onBad: (e: unknown) => EditorResponse): EditorResponse & { cookies?: string[] } {
  let cookies: string[] | undefined;
  if (r.cookies?.length) {
    try {
      cookies = addonSetCookies(r.cookies, mount, site);
    } catch (e) {
      return onBad(e);
    }
  }
  return {
    status: r.status, type: r.type, body: typeof r.body === "string" ? r.body : Buffer.from(r.body),
    ...(r.headers ? { headers: r.headers } : {}), ...(cookies ? { cookies } : {}),
  };
}
