/**
 * editor-addon-move part 5b-ii (main s769, design ideas/editor-addon.md §8 "Dev signer key"): the loader loads only signed,
 * installed add-ons (ADR-0042 rule 1); until an add-on is signed at a release cut, a dev checkout signs its own builds with a
 * key of its own. Each checkout (a stream worktree, a local stack) makes its key once, into `.addon-dev/` at the checkout's
 * top: untracked (root .gitignore), so it never enters git, a release export or beta. The add-on host trusts it only on a
 * dev install: one check, the tracked marker `scripts/dev-install`, which the release export drops (scripts/ is dropped
 * whole but for the install's files; devSigner.test.ts holds the export to that). A release install has no marker, so no
 * dev trust, whatever files sit in its folder.
 */
import fs from "node:fs";
import path from "node:path";
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { armour, ed25519PublicBlob, signedData, sshsigBlob } from "./sshsig.js";
import { ADDON_SIG_NAMESPACE } from "./package.js";

/** The tracked file that makes a checkout a dev install (dropped by scripts/export-release.sh). */
export const DEV_INSTALL_MARKER = "scripts/dev-install";
/** The checkout's own dev signer (untracked): `signer` (private, 0600) and `signer.pub` (an allowed-signers line). */
export const DEV_KEY_DIR = ".addon-dev";
/** The name the dev key's line carries (the Add-ons page shows it with the source "dev"). */
export const DEV_PRINCIPAL = "dev-signer@lazarusmud.invalid";

/** This checkout is a dev install (the marker is there): the one install-mode check. */
export const isDevInstall = (repoDir: string): boolean => fs.existsSync(path.join(repoDir, DEV_INSTALL_MARKER));

const pubFile = (repoDir: string) => path.join(repoDir, DEV_KEY_DIR, "signer.pub");
const keyFile = (repoDir: string) => path.join(repoDir, DEV_KEY_DIR, "signer");

/**
 * The dev key as allowed-signers text, for the host's trust (consoleStart.ts): the checkout's key on a dev install, else ""
 * (a release install trusts no dev key; a dev install that never made one trusts none either). Read on every check.
 */
export function devSigners(repoDir: string): string {
  if (!isDevInstall(repoDir)) return "";
  const f = pubFile(repoDir);
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
}

/** The allowed-signers line for an ed25519 public key. */
function lineOf(publicKey: KeyObject): string {
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url");
  return `${DEV_PRINCIPAL} ssh-ed25519 ${ed25519PublicBlob(raw).toString("base64")}\n`;
}

export interface DevSigner {
  /** The allowed-signers line the host trusts on a dev install. */
  line: string;
  /** An armoured SSH signature over `message` in the add-on namespace (what `ssh-keygen -Y sign -n lzaddon` writes). */
  sign(message: Buffer): string;
}

/** The checkout's dev signer, made on first use. Refused on a checkout that is not a dev install. */
export function devSigner(repoDir: string): DevSigner {
  if (!isDevInstall(repoDir)) throw new Error(`Not a dev install (no ${DEV_INSTALL_MARKER}): a release signs its add-ons at the cut.`);
  const kf = keyFile(repoDir);
  let privateKey: KeyObject;
  if (fs.existsSync(kf)) {
    privateKey = createPrivateKey(fs.readFileSync(kf));
  } else {
    fs.mkdirSync(path.dirname(kf), { recursive: true, mode: 0o700 });
    privateKey = generateKeyPairSync("ed25519").privateKey;
    fs.writeFileSync(kf, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 });
  }
  const publicKey = createPublicKey(privateKey);
  const line = lineOf(publicKey);
  if (!fs.existsSync(pubFile(repoDir)) || fs.readFileSync(pubFile(repoDir), "utf8") !== line) fs.writeFileSync(pubFile(repoDir), line);
  const blob = ed25519PublicBlob(Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url"));
  return {
    line,
    sign: (message) => armour(sshsigBlob(blob, ADDON_SIG_NAMESPACE, "sha512", sign(null, signedData(ADDON_SIG_NAMESPACE, "sha512", message), privateKey))),
  };
}
