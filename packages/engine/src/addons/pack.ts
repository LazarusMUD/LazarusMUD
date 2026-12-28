/**
 * SYS-platform-beta/addon-host-core (ADR-0042 rule 1): make a `.lzaddon` from an add-on's files. The payload is a
 * gzip'd tar with `addon.json` first; the signature is made over the payload's exact bytes by whoever holds the key
 * (`ssh-keygen -Y sign -n lzaddon -f <key> payload.tar.gz` at the release cut: `editor-addon-release`), then both go in
 * an outer tar. `payloadOf` and `assemble` are the two halves so the key never has to be in this process.
 */
import { ADDON_FORMAT, checkManifest } from "./package.js";
import { writeTar, type TarEntry } from "./archive.js";

/** The payload for `files` (paths relative to the add-on's top folder; `addon.json` among them, checked here). */
export function payloadOf(files: readonly TarEntry[]): Buffer {
  const mf = files.find((f) => f.path === ADDON_FORMAT.manifest);
  if (!mf?.data) throw new Error(`An add-on needs ${ADDON_FORMAT.manifest} at its top.`);
  checkManifest(JSON.parse(mf.data.toString("utf8")));
  const rest = files.filter((f) => f !== mf).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return writeTar([mf, ...rest], { gz: true });
}

/** The package: the payload and its armoured SSH signature. */
export function assemble(payload: Buffer, signature: string): Buffer {
  return writeTar([
    { path: ADDON_FORMAT.payload, data: payload },
    { path: ADDON_FORMAT.signature, data: Buffer.from(signature) },
  ]);
}
