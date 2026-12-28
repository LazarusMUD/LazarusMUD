/**
 * SYS-platform-beta/addon-host-core H2: the console's Add-ons routes (ADR-0042 rule 9), over the install store (host.ts)
 * and what the loader started (loader.ts). The console server (platform/adminConsole.ts) has already checked the sign-in
 * and, for a POST, the Origin + X-Requested-With checks; this module answers the request.
 *
 *   GET  /api/addons               the page: each add-on and its state, the trusted keys, whether a restart is due
 *   POST /api/addons/inspect       {package}                 what a package is, before the sysop says yes
 *   POST /api/addons/install       {package, acceptSigner?}  install it (off) or update to it
 *   POST /api/addons/on            {name, on}                turn it on / off (at the restart)
 *   POST /api/addons/rollback      {name}
 *   POST /api/addons/remove        {name, deleteData?}
 *   POST /api/addons/keys/add      {line}                    an allowed-signers line
 *   POST /api/addons/keys/remove   {fingerprint}
 *   POST /api/addons/settings      {name, values}            save its settings (applies at once; null = default)
 *   POST /api/addons/restart       restart the console so the changes take effect
 * `package` is the `.lzaddon` file, base64 (the page reads the picked file; the console reads up to ADDONS_UPLOAD_MAX for
 * these two routes). A refusal is a 400 with `error` in plain words.
 */
import type { AddonManifest, AddonSettingValue } from "@lazarus/addon-api";
import type { AddonMountRequest, ConsoleAddonsHook } from "../platform/adminConsole.js";
import type { AddonHost, HostOutcome } from "./host.js";
import { addonBodyMax, mountOf, serveAddon, type LoadReport } from "./loader.js";
import { addonReplyOf, addonRequestOf } from "./addonRequest.js";

/** One add-on's state as the page shows it. */
export type AddonState =
  | "running" // on, loaded
  | "off"
  | "starts" // on, loads at the next restart
  | "stops" // off, still loaded until the restart
  | "failed" // on, did not start (reason)
  | "blocked"; // on, held, not loaded on this server (reason: damaged, changed, its signer not trusted, versions)

export interface AddonView {
  name: string;
  title: string;
  description: string | null;
  version: string;
  /** The version kept for a roll-back. */
  previous: string | null;
  on: boolean;
  state: AddonState;
  reason: string | null;
  mount: string | null;
  permissions: string[];
  signer: { principal: string; fingerprint: string };
  installedAt: string;
  /** Its declared settings and their values now (saved, else the default; null = neither). */
  /** A `secret` (2.15.0) never carries its value here: `value` is null and `set` says whether one is saved. */
  settings: { key: string; label: string; type: "text" | "number" | "switch" | "secret"; value: AddonSettingValue | null; default: AddonSettingValue | null; set?: boolean }[];
}

export interface AddonsView {
  core: { hostApi: string; release: string };
  addons: AddonView[];
  /** Add-ons removed while they run: each stops when the console restarts. */
  removed: { name: string; title: string; version: string }[];
  keys: { principal: string; fingerprint: string; source: "release" | "dev" | "sysop" }[];
  /** Something changed since the console started: a restart makes it take effect. */
  restartDue: boolean;
  /** The console can restart itself here (an installed service). */
  canRestart: boolean;
  /** H2b: the running add-ons' nav entries, in load order, from the version that runs (an update's wait for the restart;
   * a turned-off one's stay until it). The console's nav draws them as links to pages under each mount. */
  nav: { addon: string; label: string; href: string }[];
}

export interface ConsoleAddonsOptions {
  host: Pick<AddonHost, "list" | "inspect" | "install" | "setOn" | "rollBack" | "remove" | "trustedKeys" | "addKey" | "removeKey" | "settingsOf" | "saveSettings">;
  /** What the loader did at the console's start. */
  started: LoadReport;
  core: { hostApi: string; release: string };
  /** Restart the console (absent: it cannot restart itself here). */
  restart?: () => Promise<{ ok: boolean; message: string }>;
}

export type AddonsAnswer = { status: number; body: unknown };

const nameOf = (m: AddonManifest | null, name: string) => m?.title ?? name;

export function addonsView(opts: ConsoleAddonsOptions): AddonsView {
  const running = new Map(opts.started.loaded.map((a) => [a.name, a.version]));
  const failed = new Map(opts.started.skipped.map((s) => [s.name, s]));
  let restartDue = false;
  const keys = opts.host.trustedKeys();
  const addons = opts.host.list().map((a): AddonView => {
    const live = running.get(a.name);
    const f = failed.get(a.name);
    let state: AddonState;
    let reason: string | null = null;
    if (!a.on) {
      state = live ? "stops" : "off";
    } else if (live === a.version) {
      state = "running";
    } else if (a.problem) {
      state = "blocked";
      reason = a.problem;
    } else if (!live && f && (f.installedAt === undefined || f.installedAt === a.installedAt)) { // else installed again since
      state = f.held ? "blocked" : "failed";
      reason = f.reason;
    } else {
      state = "starts";
    }
    if (state === "stops" || state === "starts") restartDue = true;
    // Its key was taken off the list while it runs: the next start holds it.
    if (state === "running" && !keys.some((k) => k.fingerprint === a.signer.fingerprint)) restartDue = true;
    return {
      name: a.name,
      title: nameOf(a.manifest, a.name),
      description: a.manifest?.description ?? null,
      version: a.version,
      previous: a.previous ?? null,
      on: a.on,
      state,
      reason,
      mount: a.manifest?.mount ?? null,
      permissions: a.manifest?.permissions ?? [],
      signer: a.signer,
      installedAt: a.installedAt,
      settings: settingsView(a.manifest, a.manifest?.settings?.length ? opts.host.settingsOf(a.name) : {}),
    };
  });
  // An add-on removed while it runs still runs until the restart.
  const listed = new Set(addons.map((a) => a.name));
  const removed = opts.started.loaded.filter((a) => !listed.has(a.name)).map((a) => ({ name: a.name, title: nameOf(a.manifest, a.name), version: a.version }));
  if (removed.length) restartDue = true;
  return {
    core: opts.core,
    addons,
    removed,
    keys: keys.map((k) => ({ principal: k.principal, fingerprint: k.fingerprint, source: k.source })),
    restartDue,
    canRestart: !!opts.restart,
    nav: addonsNav(opts.started),
  };
}

function settingsView(m: AddonManifest | null, values: Record<string, AddonSettingValue>): AddonView["settings"] {
  return (m?.settings ?? []).map((s) => s.type === "secret"
    ? { key: s.key, label: s.label, type: s.type, value: null, default: null, set: typeof values[s.key] === "string" && values[s.key] !== "" }
    : { key: s.key, label: s.label, type: s.type, value: values[s.key] ?? null, default: s.default ?? null });
}

/** The console's nav entries from the add-ons that run (each one's label and page address). */
export function addonsNav(started: LoadReport): { addon: string; label: string; href: string }[] {
  return started.loaded.flatMap((a) => (a.manifest.nav ?? []).map((n) => ({ addon: a.name, label: n.label, href: n.path })));
}

const refused = (error: string): AddonsAnswer => ({ status: 400, body: { error } });
const outcome = (o: HostOutcome): AddonsAnswer => (o.ok ? { status: 200, body: { message: o.message, restart: o.restart } } : refused(o.reason));
// cap: input add-on text length
const text = (v: unknown, max = 200): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);

function packageOf(v: unknown): Buffer | undefined {
  if (typeof v !== "string" || v.length === 0 || !/^[A-Za-z0-9+/]+=*$/.test(v)) return undefined;
  return Buffer.from(v, "base64");
}

/** Answer one Add-ons request. `body` is the POST's text (JSON). */
export async function addonsApi(opts: ConsoleAddonsOptions, method: string, pathname: string, body?: string): Promise<AddonsAnswer> {
  if (pathname === "/api/addons") {
    return method === "GET" ? { status: 200, body: addonsView(opts) } : { status: 405, body: { error: "method" } };
  }
  if (method !== "POST") return { status: 405, body: { error: "method" } };
  let b: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(body || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return refused("bad body");
    b = parsed as Record<string, unknown>;
  } catch {
    return refused("bad body");
  }
  const name = text(b.name, 40);
  switch (pathname.slice("/api/addons/".length)) {
    case "inspect": {
      const pkg = packageOf(b.package);
      if (!pkg) return refused("Pick an add-on file (.lzaddon).");
      const r = opts.host.inspect(pkg);
      if (!r.ok) return refused(r.reason);
      const m = r.manifest;
      return {
        status: 200,
        body: {
          name: m.name, title: m.title ?? m.name, description: m.description ?? null, version: m.version, kinds: m.kinds,
          mount: m.mount ?? null, permissions: m.permissions, signer: r.signer, update: r.update ?? null, signerChanged: r.signerChanged ?? null,
        },
      };
    }
    case "install": {
      const pkg = packageOf(b.package);
      if (!pkg) return refused("Pick an add-on file (.lzaddon).");
      const accept = b.acceptSigner === undefined ? undefined : text(b.acceptSigner, 120);
      if (b.acceptSigner !== undefined && !accept) return refused("bad body");
      return outcome(opts.host.install(pkg, accept ? { acceptSigner: accept } : {}));
    }
    case "on":
      if (!name || typeof b.on !== "boolean") return refused("bad body");
      return outcome(opts.host.setOn(name, b.on));
    case "rollback":
      if (!name) return refused("bad body");
      return outcome(opts.host.rollBack(name));
    case "remove":
      if (!name || (b.deleteData !== undefined && typeof b.deleteData !== "boolean")) return refused("bad body");
      return outcome(opts.host.remove(name, { deleteData: b.deleteData === true }));
    case "keys/add": {
      const line = text(b.line, 2000);
      if (!line) return refused("Paste the key as one line: who it is, then the key (ssh-ed25519 ...).");
      return outcome(opts.host.addKey(line));
    }
    case "keys/remove": {
      const fp = text(b.fingerprint, 120);
      if (!fp) return refused("bad body");
      return outcome(opts.host.removeKey(fp));
    }
    case "settings": {
      const v = b.values;
      if (!name || !v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).length > 40) return refused("bad body");
      return outcome(opts.host.saveSettings(name, v as Record<string, unknown>));
    }
    case "restart": {
      if (!opts.restart) return refused("This console cannot restart itself here. Run lazarusmud-admin restart on the server.");
      const r = await opts.restart();
      return r.ok ? { status: 200, body: { message: r.message } } : refused(r.message);
    }
    default:
      return { status: 404, body: { error: "not found" } };
  }
}

/** The console server's hook: these routes, and the loaded add-ons' mounts. */
export function consoleAddonsHook(opts: ConsoleAddonsOptions, log: (line: Record<string, unknown>) => void = (l) => console.log(JSON.stringify(l))): ConsoleAddonsHook {
  const asAddon = addonRequestOf;
  return {
    api: (method, pathname, body) => addonsApi(opts, method, pathname, body),
    holds: (pathname) => {
      const at = mountOf(opts.started.loaded, pathname);
      if (!at) return undefined;
      const s = at.addon.manifest.signIn;
      return s ? { signIn: { ...(s.keys ? { keys: `${at.addon.manifest.mount}${s.keys}` } : {}) } } : {};
    },
    signInMounts: () => opts.started.loaded.flatMap((a) => (a.manifest.signIn && a.manifest.mount ? [a.manifest.mount] : [])),
    bodyMax(req) {
      const at = mountOf(opts.started.loaded, req.pathname);
      return at ? addonBodyMax(at.addon, asAddon(at.rest, req, at.addon.manifest.mount), log) : 0;
    },
    async serve(req) {
      const at = mountOf(opts.started.loaded, req.pathname);
      if (!at) return undefined;
      // A GET of a bare mount goes on to `mount/`, a page's base (its relative links resolve under it), whether the page is
      // the loader's (`page`) or one the add-on serves itself (the editor).
      const m = at.addon.manifest.mount!;
      if (req.method === "GET" && req.pathname === m) {
        const q = req.query.toString();
        return { status: 301, type: "text/plain", body: "", headers: { Location: `${m}/${q ? `?${q}` : ""}` } };
      }
      const r = await serveAddon(at.addon, { ...asAddon(at.rest, req, m), ...(req.body !== undefined ? { body: req.body } : {}) }, log);
      if (!r) return undefined;
      return addonReplyOf(r, at.addon.manifest.mount!, req.site, (e) => {
        log({ event: "addon_error", addon: at.addon.name, path: at.rest, error: e instanceof Error ? e.message : String(e) });
        return { status: 500, type: "application/json; charset=utf-8", body: JSON.stringify({ error: `${at.addon.name} failed on this request.` }) };
      });
    },
  };
}
