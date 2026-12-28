/**
 * SYS-platform-beta/addon-host-core (ADR-0042 rules 1, 5, 7): open a `.lzaddon` package and say whether this server may
 * install it. In order, stopping at the first refusal (each in plain words for the console):
 *  1. the outer tar holds exactly `payload.tar.gz` and `payload.tar.gz.sig`;
 *  2. the signature is an add-on signature (namespace `lzaddon`) by a key this server trusts, over the payload's bytes;
 *     nothing inside the payload is read before this passes;
 *  3. the payload unpacks safely (archive.ts) and holds `addon.json` at its top;
 *  4. the manifest is well formed (checkManifest) and names files the payload has;
 *  5. its `hostApi` range accepts this core's host API version and its `core` range this core's release.
 * Unsigned packages are refused (ADR-0042 rule 7, owner s752 Q2 a): there is no "allow unsigned".
 */
import type { AddonKind, AddonManifest } from "@lazarus/addon-api";
import { ArchiveError, readTar, safePath, type TarEntry } from "./archive.js";
import { parseRange, parseVersion, satisfies } from "./semver.js";
import { verifySshSig, type TrustedKey } from "./sshsig.js";

// Core's values of the API's package constants (the engine imports @lazarus/addon-api for types only; package.test.ts
// holds these equal to the API's).
export const ADDON_KINDS: readonly AddonKind[] = ["tool", "world", "module", "theme"];
export const ADDON_FORMAT = { ext: ".lzaddon", payload: "payload.tar.gz", signature: "payload.tar.gz.sig", manifest: "addon.json" } as const;
export const ADDON_SIG_NAMESPACE = "lzaddon";
/** The largest write body core reads for an add-on (API 1.9.0). */
// cap: input add-on package body size
export const ADDON_BODY_MAX = 256 * 1024;
/** addon-api 1.17.0 ADDON_BODY_LIMIT: the most `AddonServer.bodyMax` may allow. */
// cap: input add-on upload request body size
export const ADDON_BODY_LIMIT = 8 * 1024 * 1024;

export interface OpenedAddon {
  manifest: AddonManifest;
  /** The payload's files (folders included), ready to unpack. */
  files: TarEntry[];
  signer: { principal: string; fingerprint: string };
}

export type OpenOutcome = { ok: true; addon: OpenedAddon } | { ok: false; reason: string };

/** What this core is: the versions an add-on's ranges are checked against. */
export interface CoreVersions {
  hostApi: string;
  core: string;
}

export const NAME_RE = /^[a-z][a-z0-9-]{1,39}$/;
const MOUNT_RE = /^\/[a-z][a-z0-9-]{0,39}$/;
const SETTING_KEY_RE = /^[a-z][A-Za-z0-9]{0,39}$/;
/** Mounts core keeps for itself (the console's own routes and the game's). */
export const RESERVED_MOUNTS: readonly string[] = ["/api", "/addons", "/assets", "/console", "/login", "/logout", "/ws", "/health", "/play", "/guide"];
const SIGNIN_KEYS_RE = /^\/(?:[a-z0-9-]{1,40}\/){1,4}$/;
const KEYS = new Set(["name", "version", "title", "description", "kinds", "hostApi", "core", "entry", "page", "mount", "nav", "settings", "permissions", "storage", "signIn"]);

const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;

function relPath(v: unknown, what: string): string {
  if (typeof v !== "string") throw new Error(`${what} is missing.`);
  try {
    return safePath(v);
  } catch {
    throw new Error(`${what} is not a path inside the package ("${v}").`);
  }
}

/** A version exactly as a package may carry it. The store (host.ts) holds its list to this same check, so a version that
 * installs can always be read back. */
export const isVersion = (v: unknown): v is string => typeof v === "string" && v === v.trim() && !!parseVersion(v);

/** Check a parsed `addon.json`; returns the manifest or throws an Error with a plain reason. */
export function checkManifest(raw: unknown): AddonManifest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("addon.json is not an object.");
  const m = raw as Record<string, unknown>;
  const extra = Object.keys(m).filter((k) => !KEYS.has(k));
  if (extra.length) throw new Error(`addon.json has fields this server does not know: ${extra.join(", ")}.`);
  if (typeof m.name !== "string" || !NAME_RE.test(m.name)) throw new Error("addon.json name must be 2-40 lower-case letters, digits or dashes, starting with a letter.");
  if (!isVersion(m.version)) throw new Error("addon.json version must be a plain version like 1.2.3.");
  if (m.title !== undefined && !isText(m.title, 80)) throw new Error("addon.json title must be 1-80 characters.");
  if (m.description !== undefined && !isText(m.description, 500)) throw new Error("addon.json description must be 1-500 characters.");
  if (!Array.isArray(m.kinds) || !m.kinds.length || m.kinds.some((k) => !ADDON_KINDS.includes(k as AddonKind)) || new Set(m.kinds).size !== m.kinds.length)
    throw new Error(`addon.json kinds must list one or more of ${ADDON_KINDS.join(", ")}, each once.`);
  for (const r of ["hostApi", "core"] as const) if (typeof m[r] !== "string" || !parseRange(m[r] as string)) throw new Error(`addon.json ${r} must be a version range like ^1.8.0.`);
  const entry = relPath(m.entry, "addon.json entry");
  if (!/\.(m?js)$/.test(entry)) throw new Error("addon.json entry must be a .js or .mjs file.");
  const page = m.page === undefined ? undefined : relPath(m.page, "addon.json page");
  if (m.mount !== undefined) {
    if (typeof m.mount !== "string" || !MOUNT_RE.test(m.mount)) throw new Error("addon.json mount must look like /name (lower-case letters, digits, dashes).");
    if (RESERVED_MOUNTS.includes(m.mount)) throw new Error(`addon.json mount ${m.mount} belongs to the server.`);
  }
  if (m.nav !== undefined) {
    if (!Array.isArray(m.nav) || m.nav.length > 12) throw new Error("addon.json nav must be a list of at most 12 entries.");
    if (typeof m.mount !== "string") throw new Error("addon.json nav needs a mount.");
    for (const n of m.nav as unknown[]) {
      const e = n as Record<string, unknown>;
      if (!e || !isText(e.label, 40) || typeof e.path !== "string" || !(e.path === m.mount || e.path.startsWith(`${m.mount}/`)) || e.path.includes(".."))
        throw new Error(`addon.json nav entries need a label (1-40 characters) and a path under ${m.mount}.`);
    }
  }
  if (m.settings !== undefined) {
    if (!Array.isArray(m.settings) || m.settings.length > 40) throw new Error("addon.json settings must be a list of at most 40.");
    const keys = new Set<string>();
    for (const s of m.settings as unknown[]) {
      const e = s as Record<string, unknown>;
      if (!e || typeof e.key !== "string" || !SETTING_KEY_RE.test(e.key) || keys.has(e.key)) throw new Error("addon.json settings need unique keys (a letter, then letters or digits).");
      keys.add(e.key);
      if (!isText(e.label, 80)) throw new Error(`addon.json setting ${e.key} needs a label.`);
      if (e.type !== "text" && e.type !== "number" && e.type !== "switch" && e.type !== "secret") throw new Error(`addon.json setting ${e.key} type must be text, number, switch or secret.`);
      if (e.type === "secret" && e.default !== undefined) throw new Error(`addon.json setting ${e.key} is a secret, which has no default.`);
      const want = e.type === "switch" ? "boolean" : e.type === "number" ? "number" : "string";
      if (e.default !== undefined && typeof e.default !== want) throw new Error(`addon.json setting ${e.key} default must be a ${want}.`);
    }
  }
  if (!Array.isArray(m.permissions) || m.permissions.length > 20 || m.permissions.some((p) => !isText(p, 200)))
    throw new Error("addon.json permissions must be a list (at most 20) of plain sentences.");
  const storage = m.storage === undefined ? undefined : (() => {
    if (!Array.isArray(m.storage) || m.storage.length > 20) throw new Error("addon.json storage must be a list of at most 20 file names.");
    return (m.storage as unknown[]).map((s) => relPath(s, "addon.json storage"));
  })();
  // addon-api 1.17.0: a mount with its own sign-in; `keys` a path under it (`/api/`) where API keys are handed over.
  if (m.signIn !== undefined) {
    const si = m.signIn as Record<string, unknown>;
    if (!si || typeof si !== "object" || Array.isArray(si) || Object.keys(si).some((k) => k !== "keys")) throw new Error("addon.json signIn must be an object (with keys, optionally).");
    if (typeof m.mount !== "string") throw new Error("addon.json signIn needs a mount.");
    if (si.keys !== undefined && (typeof si.keys !== "string" || !SIGNIN_KEYS_RE.test(si.keys))) throw new Error("addon.json signIn keys must be a path like /api/ (lower-case letters, digits, dashes).");
  }
  return {
    name: m.name,
    version: m.version,
    ...(m.title !== undefined ? { title: m.title as string } : {}),
    ...(m.description !== undefined ? { description: m.description as string } : {}),
    kinds: m.kinds as AddonKind[],
    hostApi: m.hostApi as string,
    core: m.core as string,
    entry,
    ...(page !== undefined ? { page } : {}),
    ...(m.mount !== undefined ? { mount: m.mount as string } : {}),
    ...(m.nav !== undefined ? { nav: m.nav as AddonManifest["nav"] } : {}),
    ...(m.settings !== undefined ? { settings: m.settings as AddonManifest["settings"] } : {}),
    permissions: m.permissions as string[],
    ...(storage !== undefined ? { storage } : {}),
    ...(m.signIn !== undefined ? { signIn: { ...(typeof (m.signIn as { keys?: unknown }).keys === "string" ? { keys: (m.signIn as { keys: string }).keys } : {}) } } : {}),
  };
}

/** Why `manifest` may not run on this core, or null. Checked at install and again before every load (a core update may
 * leave an installed add-on behind). */
export function versionProblem(manifest: Pick<AddonManifest, "name" | "hostApi" | "core">, core: CoreVersions): string | null {
  if (!satisfies(core.hostApi, manifest.hostApi))
    return `${manifest.name} was built for add-on API ${manifest.hostApi}; this server offers ${core.hostApi}.`;
  if (!satisfies(core.core, manifest.core)) return `${manifest.name} needs a server release ${manifest.core}; this server is ${core.core}.`;
  return null;
}

/** Open a package (steps 1-5 above). */
export function openPackage(input: Buffer, trusted: readonly TrustedKey[], core: CoreVersions): OpenOutcome {
  try {
    let outer: TarEntry[];
    try {
      outer = readTar(input);
    } catch (e) {
      if (e instanceof ArchiveError) return { ok: false, reason: `This is not an add-on package (it must be a tar of ${ADDON_FORMAT.payload} and ${ADDON_FORMAT.signature}).` };
      throw e;
    }
    const names = outer.map((e) => e.path).sort();
    const want = [ADDON_FORMAT.payload, ADDON_FORMAT.signature].sort();
    if (names.length !== 2 || names[0] !== want[0] || names[1] !== want[1])
      return { ok: false, reason: `This is not an add-on package (it must hold ${ADDON_FORMAT.payload} and ${ADDON_FORMAT.signature}).` };
    const payload = outer.find((e) => e.path === ADDON_FORMAT.payload)!.data!;
    const sig = outer.find((e) => e.path === ADDON_FORMAT.signature)!.data!.toString("utf8");
    const signed = verifySshSig(payload, sig, ADDON_SIG_NAMESPACE, trusted);
    if (!signed.ok) return { ok: false, reason: signed.reason };
    const files = readTar(payload, { gz: true });
    const mf = files.find((e) => e.path === ADDON_FORMAT.manifest);
    if (!mf?.data) return { ok: false, reason: `The package has no ${ADDON_FORMAT.manifest}.` };
    let parsed: unknown;
    try {
      parsed = JSON.parse(mf.data.toString("utf8"));
    } catch {
      return { ok: false, reason: `${ADDON_FORMAT.manifest} is not valid JSON.` };
    }
    let manifest: AddonManifest;
    try {
      manifest = checkManifest(parsed);
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
    if (!files.some((e) => e.path === manifest.entry && e.data)) return { ok: false, reason: `The package has no ${manifest.entry} (its entry).` };
    if (manifest.page && !files.some((e) => e.data && e.path.startsWith(`${manifest.page}/`)))
      return { ok: false, reason: `The package's page folder ${manifest.page} is empty or missing.` };
    const problem = versionProblem(manifest, core);
    if (problem) return { ok: false, reason: problem };
    return { ok: true, addon: { manifest, files, signer: { principal: signed.principal, fingerprint: signed.fingerprint } } };
  } catch (e) {
    if (e instanceof ArchiveError) return { ok: false, reason: e.message };
    throw e;
  }
}
