/** Test helpers for the add-on host: an ed25519 signer that writes what `ssh-keygen -Y sign -n lzaddon` writes. */
import { generateKeyPairSync, sign } from "node:crypto";
import { armour, ed25519PublicBlob, signedData, sshsigBlob } from "./sshsig.js";
import { assemble, payloadOf } from "./pack.js";
import type { TarEntry } from "./archive.js";

export interface TestSigner {
  /** An allowed-signers line for this key. */
  line: string;
  sign(message: Buffer, namespace?: string): string;
}

export function testSigner(principal = "release@lazarusmud.invalid"): TestSigner {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url");
  const blob = ed25519PublicBlob(raw);
  return {
    line: `${principal} namespaces="git" ssh-ed25519 ${blob.toString("base64")}`,
    sign(message, namespace = "lzaddon") {
      const sig = sign(null, signedData(namespace, "sha512", message), privateKey);
      return armour(sshsigBlob(blob, namespace, "sha512", sig));
    },
  };
}

export const manifestOf = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: "sample",
  version: "1.0.0",
  kinds: ["tool"],
  hostApi: "^1.8.0",
  core: ">=0.1.0",
  entry: "server/index.js",
  page: "page",
  mount: "/sample",
  nav: [{ label: "Sample", path: "/sample" }],
  permissions: ["Reads the world's records."],
  storage: ["sample.db"],
  ...over,
});

export function addonFiles(over: Record<string, unknown> = {}, extra: TarEntry[] = []): TarEntry[] {
  const own = new Set(extra.map((e) => e.path)); // an extra file takes the place of one of the same name
  const base: TarEntry[] = [
    { path: "addon.json", data: Buffer.from(JSON.stringify(manifestOf(over))) },
    { path: "server/index.js", data: Buffer.from("export default {};\n") },
    { path: "page/index.html", data: Buffer.from("<!doctype html><title>Sample</title>\n") },
  ];
  return [...base.filter((f) => !own.has(f.path)), ...extra];
}

export function signedPackage(signer: TestSigner, over: Record<string, unknown> = {}, extra: TarEntry[] = []): Buffer {
  const payload = payloadOf(addonFiles(over, extra));
  return assemble(payload, signer.sign(payload));
}

export const CORE = { hostApi: "1.8.0", core: "0.1.40" };
