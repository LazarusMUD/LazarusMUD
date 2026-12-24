/**
 * SYS-platform-beta/backup-identity-off-engine (owner pick A): how the console hands the sysop's backup key to a restore
 * job (deploy/restore.mjs `--key-from`). The job may run as a systemd unit whose stdin is not the console's, so the key goes
 * over a one-time Unix socket in a new private folder (0700) under the console's state folder: only this user can reach
 * it. The first connection gets the key, then the socket closes and its folder is deleted; if nobody connects within
 * `timeoutMs` it closes anyway. The key is never written to a file. Not for Windows: a named pipe's default access lets
 * other users of the computer connect, so there the console gives the key on the job's stdin (console.ts startRestore).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

export interface KeyOffer {
  /** Where the job connects (`--key-from`). */
  where: string;
  /** True once the key was taken, false when the offer timed out. */
  taken: Promise<boolean>;
}

/** The longest Unix socket path in bytes, one less than the system's field (it ends in a zero byte). */
// cap: source sys/un.h sun_path: 104 bytes on macOS and the BSDs, 108 on Linux
export const socketPathMax = (platform: NodeJS.Platform): number => (platform === "linux" ? 107 : 103);

export async function offerKeyOnce(key: string, stateDir: string, timeoutMs = 60_000, platform: NodeJS.Platform = process.platform): Promise<KeyOffer> {
  if (platform === "win32") throw new Error("offerKeyOnce is for Unix sockets; on Windows the key goes on the job's stdin.");
  const over = Buffer.byteLength(join(stateDir, "key-XXXXXX", "k.sock")) - socketPathMax(platform);
  if (over > 0) {
    throw new Error(`The restore did not start. The path of the console's folder is ${over} ${over === 1 ? "character" : "characters"} too long to pass on the backup key: ${stateDir}. Restore from the command line, or use a shorter folder.`);
  }
  const folder = mkdtempSync(join(stateDir, "key-"));
  const where = join(folder, "k.sock");
  let settle: (took: boolean) => void = () => {};
  const taken = new Promise<boolean>((r) => { settle = r; });
  let took = false;
  const server = createServer((sock) => {
    if (took) { sock.destroy(); return; }
    took = true;
    sock.end(key);
    server.close();
  });
  const timer = setTimeout(() => server.close(), timeoutMs);
  timer.unref();
  server.on("close", () => {
    clearTimeout(timer);
    rmSync(folder, { recursive: true, force: true });
    settle(took);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", (e) => {
      clearTimeout(timer);
      rmSync(folder, { recursive: true, force: true });
      reject(e);
    });
    server.listen(where, () => resolve());
  });
  return { where, taken };
}
