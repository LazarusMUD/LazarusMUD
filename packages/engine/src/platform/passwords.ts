/**
 * SYS-platform-beta/password-hashing: account and suicide passwords are stored as scrypt hashes, never plaintext.
 *
 * Stored form: `scrypt$<N>$<r>$<p>$<salt b64>$<key b64>`, so the cost can rise later and old rows still verify
 * (`needsRehash` reports them and the caller re-stores on the next good login). Comparison is constant-time.
 *
 * The API is callback-shaped on purpose: production hashes on libuv's thread pool (`crypto.scrypt`) so a login
 * never stalls the 1 s game tick, while the oracle harness drives the server synchronously and needs `done` to
 * run before `receive` returns. Same server code path either way; only the hasher differs.
 */
import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

/** OWASP Password Storage Cheat Sheet minimum for scrypt (N=2^17, r=8, p=1): ~180 ms and 128 MiB per hash. */
export const PRODUCTION_SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 };
/** For tests and the in-process harness only: same format, cheap cost. */
export const TEST_SCRYPT: ScryptParams = { N: 2 ** 10, r: 8, p: 1 };

const KEY_LEN = 32;
const SALT_LEN = 16;
const PREFIX = "scrypt$";

export interface PasswordHasher {
  hash(password: string, done: (stored: string) => void): void;
  /** `ok` = the password matches; `needsRehash` = it matched a hash weaker than this hasher's params. */
  verify(password: string, stored: string, done: (ok: boolean, needsRehash: boolean) => void): void;
  /** Spend a verify's worth of work and fail: answers an unknown account in the same time as a known one. */
  burn(password: string, done: () => void): void;
  /** Derivations running plus waiting (the server refuses new sign-ins past its queue cap). */
  queued(): number;
}

export function isHashed(stored: string): boolean {
  return stored.startsWith(PREFIX);
}

function maxmem({ N, r }: ScryptParams): number {
  return 128 * N * r * 2;
}

function encode(params: ScryptParams, salt: Buffer, key: Buffer): string {
  return `${PREFIX}${params.N}$${params.r}$${params.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

function decode(stored: string): { params: ScryptParams; salt: Buffer; key: Buffer } | null {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return null;
  return { params: { N, r, p }, salt: Buffer.from(parts[4], "base64"), key: Buffer.from(parts[5], "base64") };
}

function weaker(a: ScryptParams, b: ScryptParams): boolean {
  return a.N < b.N || a.r < b.r || a.p < b.p;
}

/** Synchronous hash, for one-off maintenance (the plaintext-row migration, the admin CLI). */
export function hashPasswordSync(password: string, params: ScryptParams = PRODUCTION_SCRYPT): string {
  const salt = randomBytes(SALT_LEN);
  const key = scryptSync(password, salt, KEY_LEN, { ...params, maxmem: maxmem(params) });
  return encode(params, salt, key);
}

/**
 * `async: true` derives on the thread pool (production); `async: false` derives inline (tests, harness).
 * An unhashed stored value never verifies: plaintext rows are migrated at DB open (`database.ts`).
 */
export function scryptHasher(
  params: ScryptParams = PRODUCTION_SCRYPT,
  opts: { async: boolean; maxConcurrent?: number } = { async: true },
): PasswordHasher {
  // Each production hash holds 128 MiB, so at most `maxConcurrent` run at once (default 2, 256 MiB peak); the rest
  // wait in order. Bounded anyway: one pending sign-in per socket, and sockets are capped per IP.
  const maxConcurrent = opts.maxConcurrent ?? 2;
  let running = 0;
  const waiting: (() => void)[] = [];
  const next = () => {
    running--;
    waiting.shift()?.();
  };
  const derive = (password: string, salt: Buffer, p: ScryptParams, cb: (err: Error | null, key: Buffer) => void) => {
    const options = { ...p, maxmem: maxmem(p) };
    if (opts.async) {
      const start = () => {
        running++;
        scrypt(password, salt, KEY_LEN, options, (err, key) => {
          next();
          cb(err, key);
        });
      };
      if (running < maxConcurrent) start();
      else waiting.push(start);
      return;
    }
    let key: Buffer;
    try {
      key = scryptSync(password, salt, KEY_LEN, options);
    } catch (err) {
      cb(err as Error, Buffer.alloc(0));
      return;
    }
    cb(null, key);
  };
  return {
    hash(password, done) {
      const salt = randomBytes(SALT_LEN);
      derive(password, salt, params, (err, key) => {
        if (err) throw err;
        done(encode(params, salt, key));
      });
    },
    verify(password, stored, done) {
      const decoded = decode(stored);
      if (!decoded) {
        done(false, false);
        return;
      }
      derive(password, decoded.salt, decoded.params, (err, key) => {
        const ok = !err && key.length === decoded.key.length && timingSafeEqual(key, decoded.key);
        done(ok, ok && weaker(decoded.params, params));
      });
    },
    burn(password, done) {
      derive(password, randomBytes(SALT_LEN), params, () => done());
    },
    queued() {
      return running + waiting.length;
    },
  };
}
