// Server › Backups › Backup Key (SYS-platform-beta/backup-identity-off-engine, owner pick A): the sysop keeps the key that
// opens the encrypted backups; the server keeps only its public half. The key is made here, in the browser, and never
// sent to the server except on its way to one command that needs it (a restore, Open it with the key, a new key's move),
// and then only in memory. Test Key compares public halves here: nothing is sent.
import * as age from "age-encryption";
import { api, cliReply, isCliRaw, verbName } from "./api";
import { checked, type Guard } from "./reply";

export type KeyState = "none" | "on-host" | "kept";
export interface KeyInfo { state: KeyState; publicKey: string | null }

/** A new key: its secret line, its public half, and the key file's text (the format `age -d -i` reads). */
export async function makeKey(now = new Date()): Promise<{ identity: string; publicKey: string; file: string }> {
  const identity = await age.generateX25519Identity();
  const publicKey = await age.identityToRecipient(identity);
  const file = `# LazarusMUD backup key, made ${now.toISOString()}. Keep it in a password manager.\n# public key: ${publicKey}\n${identity}\n`;
  return { identity, publicKey, file };
}

/** The public half of a pasted key or key file, or null when the text holds no key. */
export async function publicHalf(text: string): Promise<string | null> {
  // anywhere in the text: a whole key file pasted into a one-line box arrives with its line breaks gone (s548 browser pass)
  const line = /AGE-SECRET-KEY-1[0-9A-Z]+/.exec(text)?.[0];
  if (!line) return null;
  try { return await age.identityToRecipient(line); } catch { return null; }
}

/** Test Key: does this text open the backups made with `publicKey`? Worked out here; nothing is sent. */
export async function keyMatches(text: string, publicKey: string | null): Promise<"match" | "other" | "not-a-key"> {
  const pub = await publicHalf(text);
  if (!pub) return "not-a-key";
  return pub === publicKey ? "match" : "other";
}

export const KEY_WORDS = {
  "not-a-key": "That is not a backup key.",
  other: "This is not the key these backups were made with.",
  match: "This key opens the backups.",
} as const;

/** A CLI verb that reads the backup key on stdin (the server runs it in its own process, never the game itself). */
export async function cliWithKey<T>(g: Guard<T>, key: string, ...args: string[]): Promise<T> {
  return checked(cliReply(await api(isCliRaw, "/api/cli", { args, stdin: key }), args), g, verbName(args));
}

/** Off-site copies made with an old key are pruned by about five weeks (7 days plus 4 Sundays). */
export function oldKeyNeededUntil(now = new Date()): Date {
  return new Date(now.getTime() + 35 * 86_400_000);
}

/** A file download of the key, made in the browser. */
export function downloadKeyFile(text: string, name = "lazarusmud-backup-key.txt"): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
