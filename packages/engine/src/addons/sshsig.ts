/**
 * SYS-platform-beta/addon-host-core (ADR-0042 rule 7): check an add-on's detached SSH signature (`ssh-keygen -Y sign -n
 * lzaddon`, the SSHSIG format of OpenSSH's PROTOCOL.sshsig) against the keys core trusts, in Node, so the console host
 * needs no ssh-keygen on its PATH. Ed25519 keys only: LazarusMUD's add-on key is one (deploy/addon-signers), and a key
 * type this reader does not know is refused, never waved through.
 *
 * Trusted keys come as allowed-signers text (git's format, as deploy/addon-signers): `principal [options] keytype base64`.
 * A line's `namespaces=` option is not what decides here: the signature itself must be made under `lzaddon`, so a release
 * tag's signature (namespace `git`) can never pass as an add-on's.
 */
import { createHash, createPublicKey, verify } from "node:crypto";

export interface TrustedKey {
  principal: string;
  /** The key's wire blob (base64), as the line has it. */
  blob: string;
  /** `SHA256:...` as ssh-keygen prints it. */
  fingerprint: string;
}

export type SigCheck = { ok: true; principal: string; fingerprint: string } | { ok: false; reason: string };

const fingerprintOf = (blob: Buffer): string => `SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}`;

/** Read allowed-signers text: every `ssh-ed25519` line, others skipped (comments, blanks, key types we do not read). */
export function readTrustedKeys(text: string): TrustedKey[] {
  const out: TrustedKey[] = [];
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    // principal, then optional options (which may hold quoted spaces), then keytype base64 [comment].
    const m = /^(\S+)\s+(?:.*?\s+)?ssh-ed25519\s+([A-Za-z0-9+/=]+)(?:\s|$)/.exec(line);
    if (!m) continue;
    const blob = Buffer.from(m[2]!, "base64");
    const key = readEd25519Blob(blob);
    if (!key) continue;
    out.push({ principal: m[1]!, blob: blob.toString("base64"), fingerprint: fingerprintOf(blob) });
  }
  return out;
}

/** An SSH wire reader: uint32 length-prefixed strings. */
class Wire {
  private at = 0;
  constructor(private readonly buf: Buffer) {}
  string(): Buffer | null {
    if (this.at + 4 > this.buf.length) return null;
    const n = this.buf.readUInt32BE(this.at);
    if (this.at + 4 + n > this.buf.length) return null;
    const s = this.buf.subarray(this.at + 4, this.at + 4 + n);
    this.at += 4 + n;
    return s;
  }
  uint32(): number | null {
    if (this.at + 4 > this.buf.length) return null;
    const n = this.buf.readUInt32BE(this.at);
    this.at += 4;
    return n;
  }
  raw(n: number): Buffer | null {
    if (this.at + n > this.buf.length) return null;
    const s = this.buf.subarray(this.at, this.at + n);
    this.at += n;
    return s;
  }
  get done(): boolean {
    return this.at === this.buf.length;
  }
}

const sshString = (b: Buffer | string): Buffer => {
  const body = typeof b === "string" ? Buffer.from(b) : b;
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  return Buffer.concat([len, body]);
};

/** An ssh-ed25519 public key blob -> its 32 raw bytes, else null. */
function readEd25519Blob(blob: Buffer): Buffer | null {
  const w = new Wire(blob);
  const type = w.string();
  const pk = w.string();
  return type?.toString() === "ssh-ed25519" && pk?.length === 32 && w.done ? pk : null;
}

const MAGIC = Buffer.from("SSHSIG");

/** The bytes an SSHSIG signature covers (PROTOCOL.sshsig "Signed Data"). */
export function signedData(namespace: string, hashAlg: "sha256" | "sha512", message: Buffer): Buffer {
  const h = createHash(hashAlg).update(message).digest();
  return Buffer.concat([MAGIC, sshString(namespace), sshString(""), sshString(hashAlg), sshString(h)]);
}

/** Armour an SSHSIG blob as ssh-keygen writes it (70-column base64). */
export function armour(blob: Buffer): string {
  const b64 = blob.toString("base64").match(/.{1,70}/g) ?? [];
  return `-----BEGIN SSH SIGNATURE-----\n${b64.join("\n")}\n-----END SSH SIGNATURE-----\n`;
}

/** Build an SSHSIG blob from an ed25519 public key blob and a raw signature (tests and the packer's own self-check). */
export function sshsigBlob(publicBlob: Buffer, namespace: string, hashAlg: "sha256" | "sha512", rawSig: Buffer): Buffer {
  const ver = Buffer.alloc(4);
  ver.writeUInt32BE(1);
  const sig = Buffer.concat([sshString("ssh-ed25519"), sshString(rawSig)]);
  return Buffer.concat([MAGIC, ver, sshString(publicBlob), sshString(namespace), sshString(""), sshString(hashAlg), sshString(sig)]);
}

/**
 * Check `signature` (armoured SSHSIG text) over `message` under `namespace` against `trusted`. The reason is in plain words
 * for the console.
 */
export function verifySshSig(message: Buffer, signature: string, namespace: string, trusted: readonly TrustedKey[]): SigCheck {
  const m = /-----BEGIN SSH SIGNATURE-----([\s\S]*?)-----END SSH SIGNATURE-----/.exec(String(signature ?? ""));
  if (!m) return { ok: false, reason: "The package is not signed." };
  const blob = Buffer.from(m[1]!.replace(/\s+/g, ""), "base64");
  const w = new Wire(blob);
  const magic = w.raw(6);
  const version = w.uint32();
  const pub = w.string();
  const ns = w.string();
  w.string(); // reserved
  const hashAlg = w.string()?.toString();
  const sig = w.string();
  if (!magic?.equals(MAGIC) || version !== 1 || !pub || !ns || !sig || !w.done) return { ok: false, reason: "The package's signature is damaged." };
  if (ns.toString() !== namespace) return { ok: false, reason: `The package was signed for "${ns.toString()}", not as an add-on.` };
  if (hashAlg !== "sha256" && hashAlg !== "sha512") return { ok: false, reason: "The package's signature uses a hash this server does not read." };
  const raw = readEd25519Blob(pub);
  if (!raw) return { ok: false, reason: "The package is signed with a key type this server does not read (ed25519 only)." };
  const sw = new Wire(sig);
  const sigType = sw.string()?.toString();
  const sigBytes = sw.string();
  if (sigType !== "ssh-ed25519" || sigBytes?.length !== 64 || !sw.done) return { ok: false, reason: "The package's signature is damaged." };
  const key = trusted.find((k) => Buffer.from(k.blob, "base64").equals(pub));
  const fingerprint = fingerprintOf(pub);
  if (!key) return { ok: false, reason: `The package is signed by a key this server does not trust (${fingerprint}).` };
  const keyObject = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
  const good = verify(null, signedData(namespace, hashAlg, message), keyObject, sigBytes);
  if (!good) return { ok: false, reason: "The package's signature does not match its contents." };
  return { ok: true, principal: key.principal, fingerprint };
}

/** An ed25519 KeyObject's public half as an ssh wire blob (tests, and printing a sysop-added key). */
export function ed25519PublicBlob(rawPublic: Buffer): Buffer {
  return Buffer.concat([sshString("ssh-ed25519"), sshString(rawPublic)]);
}
