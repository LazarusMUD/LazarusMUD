/**
 * editor-addon-move part 5b-ii: install a built add-on folder on this dev checkout's console, signed with the checkout's own
 * dev key (devSigner.ts). Dev installs only (the `scripts/dev-install` marker); a release signs at the cut and a sysop
 * installs from the Add-ons page.
 *
 *   npx tsx src/addons/devInstall.ts <add-on folder> [--addons-dir <dir>] [--out <file.lzaddon>]
 *
 * Packs the folder (addon.json first), signs the payload, installs it in the add-ons folder the console reads (ADDONS_DIR,
 * else <LAZARUSMUD_DATA>/addons, else addons in the console's state folder: consoleStart.ts `addonsDir`) and turns it on.
 * A dev rebuild keeps its version, so an installed copy of the same version is removed first (its data stays). The console
 * loads it at its next start (unless its ADDONS_ENABLED is 0).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HOST_API_VERSION } from "../content/service.js";
import { consoleStateDir } from "../admin/consoleHost.js";
import { addonsDir } from "./consoleStart.js";
import { installRelease } from "./coreVersion.js";
import { devSigner, devSigners } from "./devSigner.js";
import { AddonHost, addonSignersIn } from "./host.js";
import { assemble, payloadOf } from "./pack.js";
import { startedDirectly } from "../platform/startedDirectly.js";
import type { TarEntry } from "./archive.js";

/** Every file under `dir`, as package entries (paths relative to it, `/`-separated). */
export function folderFiles(dir: string): TarEntry[] {
  const out: TarEntry[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) out.push({ path: path.relative(dir, full).split(path.sep).join("/"), data: fs.readFileSync(full) });
    }
  };
  walk(dir);
  return out;
}

/** A signed package of `folder`, by this checkout's dev key. */
export function devPackage(repoDir: string, folder: string): Buffer {
  const payload = payloadOf(folderFiles(folder));
  return assemble(payload, devSigner(repoDir).sign(payload));
}

export function devInstall(o: { repoDir: string; folder: string; addonsDir: string; release?: string }): { ok: boolean; message: string } {
  const pkg = devPackage(o.repoDir, o.folder);
  const host = new AddonHost({
    dir: o.addonsDir,
    core: { hostApi: HOST_API_VERSION, core: o.release ?? installRelease(o.repoDir) },
    addonSigners: () => addonSignersIn(o.repoDir),
    devSigners: () => devSigners(o.repoDir),
    now: () => new Date(),
  });
  const seen = host.inspect(pkg);
  if (!seen.ok) return { ok: false, message: seen.reason };
  const { name, version } = seen.manifest;
  if (host.list().some((a) => a.name === name && a.version === version)) {
    const r = host.remove(name);
    if (!r.ok) return { ok: false, message: r.reason };
  }
  const installed = host.install(pkg);
  if (!installed.ok) return { ok: false, message: installed.reason };
  const on = host.setOn(name, true);
  if (!on.ok) return { ok: false, message: on.reason };
  return { ok: true, message: `Installed ${name} ${version} (dev key) in ${o.addonsDir}, on. Restart the console to load it.` };
}

if (startedDirectly(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (n: string) => {
    const i = args.indexOf(n);
    return i >= 0 ? args.splice(i, 2)[1] : undefined;
  };
  const dirArg = flag("--addons-dir");
  const out = flag("--out");
  const folder = args[0];
  if (!folder) {
    console.error("Usage: devInstall.ts <add-on folder> [--addons-dir <dir>] [--out <file.lzaddon>]");
    process.exit(2);
  }
  const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
  const abs = path.resolve(folder);
  if (out) {
    fs.writeFileSync(out, devPackage(repoDir, abs));
    console.log(`Wrote ${out}`);
  } else {
    const r = devInstall({ repoDir, folder: abs, addonsDir: dirArg ? path.resolve(dirArg) : addonsDir(process.env, consoleStateDir(process.env)) });
    (r.ok ? console.log : console.error)(r.message);
    process.exit(r.ok ? 0 : 1);
  }
}
