/**
 * SYS-platform-beta/addon-host-core (ADR-0042 rules 7, 9): the add-ons installed on this server, on disk. The console's
 * Add-ons page drives it; the loader (next slice) reads `loadable()` at the console's start.
 *
 * Layout under the add-ons folder (`<data>/addons`):
 *   state.json            which add-ons are installed, which version is current, the one kept for a roll-back, on/off
 *   installed/<name>/<version>/  an unpacked version (read-only to the add-on)
 *   installed/<name>/<version>.lzaddon  the signed package it came from, which every start checks it against
 *   installed/<name>/data/       its storage, kept across versions and by a plain remove
 *   installed/<name>/settings.json  the sysop's values of its declared settings (H2b), kept and deleted with its data
 * Add-on folders sit under `installed/`, apart from the host's own files, so no add-on name can land on one.
 * Trust is never read from that folder: LazarusMUD's add-on key comes with the release (deploy/addon-signers, ADR-0042
 * Amendment s781: never the release key) and the keys the sysop added are in `keysFile`, in the console's state folder.
 *
 * Before an add-on loads (`loadable`), is turned on or is gone back to, `checkOf` opens its kept package again against the
 * keys trusted now and compares every unpacked file with it (SYS-platform-beta/addon-signature-recheck-at-start). One that
 * fails is held: not loaded, named with the reason, its files left as they are. Installing the same version again repairs it.
 *
 * Rules (ADR-0042 rule 9): install = signature, then versions, then unpack; installed means **off**. A newer version of an
 * installed add-on is an update: the version it replaces is kept for one roll-back (an older kept one is deleted), on/off
 * carries over. The same or an older version is refused (roll back instead). An update signed by a different key than the
 * installed version is refused unless the sysop accepts that key by its fingerprint (`acceptSigner`), and then it is
 * installed **off**: a key trusted for one add-on cannot silently replace another's code. Remove turns it off and deletes its versions;
 * its data stays unless asked. Every change takes effect when the console restarts (`restart: true`): nothing is loaded
 * or unloaded in place. Writes go to a temporary name first and are renamed into place, so a crash leaves the old state.
 */
import fs from "node:fs";
import path from "node:path";
import type { AddonManifest, AddonSetting, AddonSettingValue } from "@lazarus/addon-api";
import { ADDON_FORMAT, NAME_RE, checkManifest, isVersion, openPackage, versionProblem, type CoreVersions } from "./package.js";
import { compareVersions, parseVersion } from "./semver.js";
import { readTrustedKeys, type TrustedKey } from "./sshsig.js";
import type { TarEntry } from "./archive.js";

export interface InstalledAddon {
  name: string;
  on: boolean;
  version: string;
  /** The version kept for one roll-back. */
  previous?: string;
  installedAt: string;
  signer: { principal: string; fingerprint: string };
}

interface StateFile {
  addons: Record<string, InstalledAddon>;
}

/** The add-on store cannot be used; `message` is plain words for the sysop (consoleStart.ts shows it on the Add-ons page). */
export class AddonStoreError extends Error {}

/** Names and versions become paths, so only ones a package could have are read (never `..`). */
const isEntry = (name: string, v: unknown): v is InstalledAddon => {
  const a = v as Partial<InstalledAddon> | null;
  return !!a && typeof a === "object" && a.name === name && NAME_RE.test(name) && typeof a.on === "boolean" && isVersion(a.version)
    && (a.previous === undefined || isVersion(a.previous)) && typeof a.signer?.fingerprint === "string";
};

const AGAIN = "Install it again from its file.";

/** The first file under `dir` that is not exactly what the package holds (changed, missing, extra, or a link), or null. */
function changedFile(dir: string, files: readonly TarEntry[]): string | null {
  if (!fs.lstatSync(dir).isDirectory()) return path.basename(dir);
  const want = new Map(files.flatMap((f) => (f.data ? [[f.path, f.data] as const] : [])));
  const walk = (rel: string): string | null => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        const bad = walk(at);
        if (bad) return bad;
        continue;
      }
      const data = want.get(at);
      const full = path.join(dir, at);
      if (!e.isFile() || !data || fs.lstatSync(full).size !== data.length || !fs.readFileSync(full).equals(data)) return at;
      want.delete(at);
    }
    return null;
  };
  return walk("") ?? want.keys().next().value ?? null;
}

export interface AddonListing extends InstalledAddon {
  manifest: AddonManifest | null;
  /** Why it will not load on this core (a damaged folder, versions), or null. */
  problem: string | null;
}

export interface LoadableAddon {
  name: string;
  version: string;
  installedAt: string;
  dir: string;
  manifest: AddonManifest;
}

/** An add-on that is on and did not load. `installedAt`: the install it is about (a later one waits for the next start).
 * `held`: it was not tried (damaged, changed, its signer not trusted, versions); absent = it was and failed. */
export interface SkippedAddon {
  name: string;
  reason: string;
  installedAt?: string;
  held?: true;
}

/** Where a trusted key comes from: the release, a dev install's own (devSigner.ts), or the sysop. */
export type KeySource = "release" | "dev" | "sysop";

export type HostOutcome = { ok: true; message: string; restart: boolean } | { ok: false; reason: string };

export interface AddonHostOptions {
  /** `<data>/addons`. */
  dir: string;
  core: CoreVersions;
  /** The release's add-on key(s), allowed-signers text (deploy/addon-signers, `addonSignersIn`), read fresh on every check. */
  addonSigners: () => string;
  /** A dev install's own key (addons/devSigner.ts `devSigners`; "" on a release install), read fresh on every check. */
  devSigners?: () => string;
  /** The keys the sysop added (allowed-signers lines), read fresh on every check. Never inside `dir`: whoever can write the
   * add-ons folder could then trust their own key. Absent (the release's and dev tools' own hosts) = none can be added. */
  keysFile?: string;
  now: () => Date;
}

/**
 * SYS-platform-beta/addon-signing-key-split (ADR-0042 Amendment s781 rule 7): the file in a release that names the keys core
 * trusts for add-ons. Apart from deploy/release-signers on purpose: the release check (deploy/release-signature.mjs) never
 * reads this file, and add-on trust never reads that one, so neither key can stand in for the other.
 */
export const ADDON_SIGNERS_FILE = "deploy/addon-signers";

/** The add-on signers text of the install at `repoDir` ("" when the file is missing). */
export function addonSignersIn(repoDir: string): string {
  const f = path.join(repoDir, ADDON_SIGNERS_FILE);
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
}

const STATE = "state.json";
/** `keysFile`'s name in the console's state folder (consoleStart.ts). */
export const ADDON_KEYS_FILE = "addon-trusted-keys";
const DATA = "data";
const INSTALLED = "installed";
const SETTINGS = "settings.json";
/** The longest text setting the console saves. */
// cap: input add-on setting text length
export const SETTING_TEXT_MAX = 2000;

/** A saved value fits its declared setting. */
const fits = (s: AddonSetting, v: unknown): v is AddonSettingValue =>
  s.type === "switch" ? typeof v === "boolean" : s.type === "number" ? typeof v === "number" && Number.isFinite(v) : typeof v === "string" && v.length <= SETTING_TEXT_MAX; // text and secret

let tmpCount = 0;
const tmpName = (dir: string, base: string): string => path.join(dir, `.${base}.tmp-${process.pid}-${++tmpCount}`);

function writeAtomic(file: string, text: string): void {
  const tmp = tmpName(path.dirname(file), path.basename(file));
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export class AddonHost {
  constructor(private readonly opts: AddonHostOptions) {
    if (opts.keysFile && path.resolve(opts.keysFile).startsWith(`${path.resolve(opts.dir)}${path.sep}`))
      throw new AddonStoreError(`The keys you trust, ${opts.keysFile}, may not be kept inside the add-ons folder. Set ADDONS_DIR to a folder of its own.`);
    try {
      fs.mkdirSync(opts.dir, { recursive: true });
      fs.readdirSync(opts.dir);
    } catch (e) {
      throw new AddonStoreError(`The add-ons folder ${opts.dir} could not be made or read (${(e as NodeJS.ErrnoException).code}).`);
    }
  }

  /** A file that is there but is not what `writeState` writes is refused, never read as empty: every write starts from this
   * read, so a damaged list (the only record of what is installed) is never overwritten. */
  private readState(): StateFile {
    const file = path.join(this.opts.dir, STATE);
    let text: string;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return { addons: {} };
      throw new AddonStoreError(`The list of installed add-ons, ${file}, could not be read (${code}).`);
    }
    let addons: unknown;
    try {
      addons = (JSON.parse(text) as Partial<StateFile> | null)?.addons;
    } catch {
      /* damaged: refused below */
    }
    if (!addons || typeof addons !== "object" || Array.isArray(addons) || !Object.entries(addons).every(([name, a]) => isEntry(name, a)))
      throw new AddonStoreError(`The list of installed add-ons, ${file}, is damaged. It was left as it is.`);
    return { addons: addons as StateFile["addons"] };
  }

  private writeState(state: StateFile): void {
    writeAtomic(path.join(this.opts.dir, STATE), `${JSON.stringify(state, null, 2)}\n`);
  }

  private homeOf(name: string): string {
    return path.join(this.opts.dir, INSTALLED, name);
  }

  versionDir(name: string, version: string): string {
    return path.join(this.homeOf(name), version);
  }

  /** The signed package a version was installed from. */
  packageFile(name: string, version: string): string {
    return path.join(this.homeOf(name), `${version}${ADDON_FORMAT.ext}`);
  }

  private dropVersion(name: string, version: string): void {
    fs.rmSync(this.versionDir(name, version), { recursive: true, force: true });
    fs.rmSync(this.packageFile(name, version), { force: true });
  }

  /** The add-on's storage folder (made on first ask). */
  dataDir(name: string): string {
    const d = path.join(this.homeOf(name), DATA);
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  // --- trust ---------------------------------------------------------------------------------------------------------

  /** LazarusMUD's add-on key(s) (shipped with the release), a dev install's own key, and the sysop's, in that order. */
  trustedKeys(): (TrustedKey & { source: KeySource })[] {
    const release = readTrustedKeys(this.opts.addonSigners()).map((k) => ({ ...k, source: "release" as const }));
    const dev = readTrustedKeys(this.opts.devSigners?.() ?? "").map((k) => ({ ...k, source: "dev" as const }));
    const own = readTrustedKeys(this.ownKeys()).map((k) => ({ ...k, source: "sysop" as const }));
    const built = [...release, ...dev.filter((k) => !release.some((r) => r.blob === k.blob))];
    return [...built, ...own.filter((k) => !built.some((r) => r.blob === k.blob))];
  }

  /** The sysop's keys file as it is ("" when there is none yet). */
  private ownKeys(): string {
    const file = this.opts.keysFile;
    try {
      return file ? fs.readFileSync(file, "utf8") : "";
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return "";
      throw new AddonStoreError(`The keys you trust, ${file}, could not be read (${code}).`);
    }
  }

  /** Add a key the sysop trusts: one allowed-signers line, or `name ssh-ed25519 AAAA...`. */
  addKey(line: string): HostOutcome {
    const text = String(line ?? "").trim();
    if (text.includes("\n")) return { ok: false, reason: "Add one key at a time." };
    const [key] = readTrustedKeys(text);
    if (!key) return { ok: false, reason: "That is not a key line this server reads (a name, then ssh-ed25519 and the key)." };
    if (this.trustedKeys().some((k) => k.blob === key.blob)) return { ok: false, reason: `That key is already trusted (${key.fingerprint}).` };
    const file = this.opts.keysFile;
    if (!file) return { ok: false, reason: "No key can be added here." };
    const before = this.ownKeys();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, `${before}${before && !before.endsWith("\n") ? "\n" : ""}${key.principal} ssh-ed25519 ${key.blob}\n`);
    return { ok: true, message: `Added ${key.principal}'s key (${key.fingerprint}).`, restart: false };
  }

  /** Stop trusting a key the sysop added (LazarusMUD's add-on key comes with the release, not removable here). Add-ons it
   * signed stay installed, but do not load at the console's next start. */
  removeKey(fingerprint: string): HostOutcome {
    const lines = this.ownKeys().split("\n").filter((l) => l.trim());
    const keep = lines.filter((l) => readTrustedKeys(l)[0]?.fingerprint !== fingerprint);
    if (keep.length === lines.length) {
      const release = readTrustedKeys(this.opts.addonSigners()).some((k) => k.fingerprint === fingerprint);
      return { ok: false, reason: release ? "That is the LazarusMUD add-on key; it comes with the server." : "No key you added has that fingerprint." };
    }
    writeAtomic(this.opts.keysFile!, keep.length ? `${keep.join("\n")}\n` : "");
    const held = Object.values(this.readState().addons).filter((a) => a.on && a.signer.fingerprint === fingerprint).map((a) => this.titleOf(a));
    return {
      ok: true,
      message: `Removed key ${fingerprint}.${held.length ? ` ${held.join(", ")} will not start again after the console restarts.` : ""}`,
      restart: held.length > 0,
    };
  }

  // --- install and the rest ------------------------------------------------------------------------------------------

  /** Open a package without installing it: what the console shows before the sysop says yes (name, version, permissions). */
  inspect(pkg: Buffer):
    | { ok: true; manifest: AddonManifest; signer: { principal: string; fingerprint: string }; update?: string; signerChanged?: { from: string } }
    | { ok: false; reason: string } {
    const r = openPackage(pkg, this.trustedKeys(), this.opts.core);
    if (!r.ok) return r;
    const have = this.readState().addons[r.addon.manifest.name];
    const changed = have && have.signer.fingerprint !== r.addon.signer.fingerprint;
    return {
      ok: true,
      manifest: r.addon.manifest,
      signer: r.addon.signer,
      ...(have ? { update: have.version } : {}),
      ...(changed ? { signerChanged: { from: have.signer.fingerprint } } : {}),
    };
  }

  /** Install a package, or update an installed add-on to it. `acceptSigner`: the fingerprint of a new signer the sysop
   * accepted for this update (inspect's `signerChanged`). */
  install(pkg: Buffer, opts: { acceptSigner?: string } = {}): HostOutcome {
    const r = openPackage(pkg, this.trustedKeys(), this.opts.core);
    if (!r.ok) return r;
    const { manifest, files, signer } = r.addon;
    const state = this.readState();
    const have = state.addons[manifest.name];
    const title = manifest.title ?? manifest.name;
    // The installed version again: only to repair one the check holds (or that has no kept package: installed before s833).
    let repair = false;
    if (have) {
      const cmp = compareVersions(parseVersion(manifest.version)!, parseVersion(have.version)!);
      repair = cmp === 0 && this.checkOf(have).problem !== null;
      if (cmp === 0 && !repair) return { ok: false, reason: `${title} ${manifest.version} is already installed.` };
      if (cmp < 0) return { ok: false, reason: `${title} ${have.version} is installed; ${manifest.version} is older (go back to it instead, if it was the one before).` };
      if (have.signer.fingerprint !== signer.fingerprint && opts.acceptSigner !== signer.fingerprint)
        return {
          ok: false,
          reason: `${title} ${have.version} was signed by ${have.signer.principal} (${have.signer.fingerprint}); this ${repair ? "file" : "update"} is signed by ${signer.principal} (${signer.fingerprint}). Accept the new signer to install it; it will be off.`,
        };
    }
    const signerChanged = !!have && have.signer.fingerprint !== signer.fingerprint;
    // Unpack beside the target, then rename into place.
    const home = this.homeOf(manifest.name);
    fs.mkdirSync(home, { recursive: true });
    const tmp = tmpName(home, manifest.version);
    const tmpPkg = tmpName(home, `${manifest.version}${ADDON_FORMAT.ext}`);
    try {
      fs.mkdirSync(tmp);
      for (const f of files) {
        const dest = path.join(tmp, f.path);
        if (!f.data) {
          fs.mkdirSync(dest, { recursive: true });
          continue;
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, f.data, { flag: "wx" });
      }
      fs.writeFileSync(tmpPkg, pkg, { flag: "wx" });
      this.dropVersion(manifest.name, manifest.version); // left by a remove that was cut short, or under repair
      fs.renameSync(tmp, this.versionDir(manifest.name, manifest.version));
      fs.renameSync(tmpPkg, this.packageFile(manifest.name, manifest.version));
    } catch (e) {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(tmpPkg, { force: true });
      return { ok: false, reason: `The package could not be unpacked (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).` };
    }
    const previous = repair ? have?.previous : have?.version;
    const dropped = repair ? undefined : have?.previous;
    state.addons[manifest.name] = {
      name: manifest.name,
      on: signerChanged ? false : (have?.on ?? false),
      version: manifest.version,
      ...(previous ? { previous } : {}),
      installedAt: this.opts.now().toISOString(),
      signer,
    };
    this.writeState(state);
    if (dropped && dropped !== manifest.version) this.dropVersion(manifest.name, dropped);
    if (!have) return { ok: true, message: `Installed ${title} ${manifest.version}. It is off until you turn it on.`, restart: false };
    if (repair)
      return {
        ok: true,
        message: `Installed ${title} ${manifest.version} again. ${have.on && !signerChanged ? "It loads when the console restarts." : "It is off until you turn it on."}`,
        restart: have.on,
      };
    if (signerChanged)
      return {
        ok: true,
        message: `Updated ${title} to ${manifest.version}, signed by ${signer.principal}. You can go back to ${have.version}. It is off until you turn it on.`,
        restart: have.on,
      };
    return {
      ok: true,
      message: `Updated ${title} to ${manifest.version}. You can go back to ${have.version}.${have.on ? " It loads when the console restarts." : ""}`,
      restart: have.on,
    };
  }

  setOn(name: string, on: boolean): HostOutcome {
    const state = this.readState();
    const a = state.addons[name];
    if (!a) return { ok: false, reason: `${name} is not installed.` };
    const title = this.titleOf(a);
    if (a.on === on) return { ok: false, reason: `${title} is already ${on ? "on" : "off"}.` };
    if (on) {
      const problem = this.problemOf(a) ?? this.checkOf(a).problem;
      if (problem) return { ok: false, reason: problem };
      const mount = this.manifestOf(a)?.mount;
      const clash = mount && Object.values(state.addons).find((o) => o.on && o.name !== name && this.manifestOf(o)?.mount === mount);
      if (clash) return { ok: false, reason: `${this.titleOf(clash)} already uses ${mount}; turn it off first.` };
    }
    a.on = on;
    this.writeState(state);
    return { ok: true, message: on ? `${title} is on. It loads when the console restarts.` : `${title} is off. It stops when the console restarts.`, restart: true };
  }

  /** Go back to the version kept at the last update. Its storage is not migrated back: the add-on's own concern. */
  rollBack(name: string): HostOutcome {
    const state = this.readState();
    const a = state.addons[name];
    if (!a) return { ok: false, reason: `${name} is not installed.` };
    const title = this.titleOf(a);
    if (!a.previous || !fs.existsSync(this.versionDir(name, a.previous))) return { ok: false, reason: `${title} has no earlier version kept.` };
    const { problem, signer } = this.checkOf({ name, version: a.previous });
    if (problem || !signer) return { ok: false, reason: `${title} ${a.previous} cannot be put back. ${problem}` };
    const from = a.version;
    a.version = a.previous;
    a.signer = signer; // the kept version's own, which an update by another key had replaced
    delete a.previous;
    a.installedAt = this.opts.now().toISOString();
    this.writeState(state);
    this.dropVersion(name, from);
    return { ok: true, message: `${title} is back on ${a.version}.${a.on ? " It loads when the console restarts." : ""}`, restart: a.on };
  }

  /** Remove an add-on: off, its versions deleted; its data stays unless `deleteData`. */
  remove(name: string, opts: { deleteData?: boolean } = {}): HostOutcome {
    const state = this.readState();
    const a = state.addons[name];
    if (!a) return { ok: false, reason: `${name} is not installed.` };
    const title = this.titleOf(a);
    delete state.addons[name];
    this.writeState(state);
    const home = this.homeOf(name);
    for (const v of [a.version, a.previous]) if (v) this.dropVersion(name, v);
    if (opts.deleteData) {
      fs.rmSync(path.join(home, DATA), { recursive: true, force: true });
      fs.rmSync(path.join(home, SETTINGS), { force: true });
    }
    if (fs.existsSync(home) && !fs.readdirSync(home).length) fs.rmdirSync(home);
    return {
      ok: true,
      message: `Removed ${title}.${opts.deleteData ? " Its data is deleted." : " Its data is kept."}${a.on ? " It stops when the console restarts." : ""}`,
      restart: a.on,
    };
  }

  // --- settings (H2b, ADR-0042 rule 6) -------------------------------------------------------------------------------

  private savedOf(name: string): Record<string, unknown> {
    try {
      const v: unknown = JSON.parse(fs.readFileSync(path.join(this.homeOf(name), SETTINGS), "utf8"));
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  /** The current version's declared settings as saved, else their default; one with neither (or a saved value that no
   * longer fits after an update changed its type) is absent. */
  settingsOf(name: string): Record<string, AddonSettingValue> {
    const a = this.readState().addons[name];
    const declared = a ? (this.manifestOf(a)?.settings ?? []) : [];
    const saved = this.savedOf(name);
    const out: Record<string, AddonSettingValue> = {};
    for (const s of declared) {
      const v = Object.hasOwn(saved, s.key) && fits(s, saved[s.key]) ? saved[s.key] : s.default;
      if (v !== undefined) out[s.key] = v as AddonSettingValue;
    }
    return out;
  }

  /** Save some of its settings: each key must be one its manifest declares, the value its type; `null` = back to the
   * default. Applies at once (the add-on reads them on use): no restart. */
  saveSettings(name: string, values: Record<string, unknown>): HostOutcome {
    const a = this.readState().addons[name];
    if (!a) return { ok: false, reason: `${name} is not installed.` };
    const m = this.manifestOf(a);
    if (!m) return { ok: false, reason: `${name} ${a.version}'s files are missing or damaged; install it again.` };
    const declared = new Map((m.settings ?? []).map((s) => [s.key, s]));
    const next = this.savedOf(name);
    for (const [k, v] of Object.entries(values)) {
      const s = declared.get(k);
      if (!s) return { ok: false, reason: `${name} has no setting ${k.slice(0, 40)}.` };
      if (v === null) delete next[k];
      else if (!fits(s, v)) return { ok: false, reason: s.type === "switch" ? `${s.label} is on or off.` : s.type === "number" ? `${s.label} needs a number.` : `${s.label} is too long (at most ${SETTING_TEXT_MAX} characters).` };
      else next[k] = v;
    }
    writeAtomic(path.join(this.homeOf(name), SETTINGS), `${JSON.stringify(next, null, 2)}\n`);
    return { ok: true, message: `Saved the settings for ${m.title ?? name}. It uses them now.`, restart: false };
  }

  // --- reads ---------------------------------------------------------------------------------------------------------

  /** The add-on's name as the page shows it: its title, else its id. */
  private titleOf(a: InstalledAddon): string {
    return this.manifestOf(a)?.title ?? a.name;
  }

  private manifestOf(a: InstalledAddon): AddonManifest | null {
    try {
      const m = checkManifest(JSON.parse(fs.readFileSync(path.join(this.versionDir(a.name, a.version), ADDON_FORMAT.manifest), "utf8")));
      return m.name === a.name && m.version === a.version ? m : null;
    } catch {
      return null;
    }
  }

  private problemOf(a: InstalledAddon): string | null {
    const m = this.manifestOf(a);
    if (!m) return `${a.name} ${a.version}'s files are missing or damaged; install it again.`;
    if (!fs.existsSync(path.join(this.versionDir(a.name, a.version), m.entry))) return `${a.name} ${a.version} has lost its entry file; install it again.`;
    return versionProblem(m, this.opts.core);
  }

  /** Why this installed version may not run (`problem`, null = it may) and who signed it: its kept package, checked as at an install against the keys trusted
   * now, and its unpacked files, which must be exactly the package's. Reads and hashes every file, so it runs at a start and
   * on a change, not on each page view (`problemOf` is the quick look). With `signer` given, the package must be by that key:
   * the one the sysop accepted for this add-on, not just any trusted one. */
  private checkOf(a: Pick<InstalledAddon, "name" | "version"> & Partial<Pick<InstalledAddon, "signer">>): { problem: string | null; signer?: InstalledAddon["signer"] } {
    const held = (problem: string) => ({ problem });
    try {
      let pkg: Buffer;
      try {
        pkg = fs.readFileSync(this.packageFile(a.name, a.version));
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        return held(code === "ENOENT" ? `Its signed package is not here to check it against. ${AGAIN}` : `Its signed package could not be read (${code}). ${AGAIN}`);
      }
      const r = openPackage(pkg, this.trustedKeys(), this.opts.core);
      if (!r.ok) return held(r.reason);
      const m = r.addon.manifest;
      if (m.name !== a.name || m.version !== a.version) return held(`Its signed package is for ${m.name} ${m.version}. ${AGAIN}`);
      if (a.signer && a.signer.fingerprint !== r.addon.signer.fingerprint)
        return held(`Its signed package is signed by another key (${r.addon.signer.fingerprint}) than the one it was installed with. ${AGAIN}`);
      const bad = changedFile(this.versionDir(a.name, a.version), r.addon.files);
      return bad === null ? { problem: null, signer: r.addon.signer } : held(`Its files are not the ones that were signed (${bad}). ${AGAIN}`);
    } catch (e) {
      if (e instanceof AddonStoreError) throw e;
      return held(`Its files could not be checked (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}). ${AGAIN}`);
    }
  }

  list(): AddonListing[] {
    return Object.values(this.readState().addons)
      .sort((x, y) => x.name.localeCompare(y.name))
      .map((a) => ({ ...a, manifest: this.manifestOf(a), problem: this.problemOf(a) }));
  }

  /** The add-ons the console loads at its start: on, and nothing wrong with them (`checkOf` too). The rest are held, named with
   * the reason. */
  loadable(): { load: LoadableAddon[]; skipped: SkippedAddon[] } {
    const load: LoadableAddon[] = [];
    const skipped: SkippedAddon[] = [];
    for (const a of this.list()) {
      if (!a.on) continue;
      const problem = a.problem ?? this.checkOf(a).problem;
      if (problem || !a.manifest) skipped.push({ name: a.name, reason: problem ?? "damaged", installedAt: a.installedAt, held: true });
      else load.push({ name: a.name, version: a.version, installedAt: a.installedAt, dir: this.versionDir(a.name, a.version), manifest: a.manifest });
    }
    return { load, skipped };
  }
}
