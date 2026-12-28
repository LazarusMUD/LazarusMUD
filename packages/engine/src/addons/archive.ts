/**
 * SYS-platform-beta/addon-host-core (ADR-0042 rule 1): the tar files an add-on package is made of, read and written in
 * Node (no tar on the host's PATH, no dependency). Plain ustar only: regular files and folders. Everything else is refused
 * with the reason named, before a byte reaches the disk:
 *  - links (symbolic or hard), devices, FIFOs, pax or GNU extension headers;
 *  - a path that is absolute, has a drive letter or backslash, a `..` or `.` part, or repeats one already read (case folded);
 *  - more than MAX_ENTRIES entries or MAX_BYTES of file content (a package is a few MB; this only stops a bomb).
 * `writeTar` makes exactly what `readTar` accepts (the packer, and tests).
 */
import { gunzipSync, gzipSync } from "node:zlib";

// cap: input add-on archive entry count
export const MAX_ENTRIES = 20_000;
// cap: input add-on archive unpacked size
export const MAX_BYTES = 256 * 1024 * 1024;

export interface TarEntry {
  path: string;
  /** Absent for a folder. */
  data?: Buffer;
}

export class ArchiveError extends Error {}

const BLOCK = 512;

function field(h: Buffer, at: number, len: number): string {
  const s = h.subarray(at, at + len);
  const end = s.indexOf(0);
  return s.subarray(0, end < 0 ? len : end).toString("utf8");
}

function octal(h: Buffer, at: number, len: number): number {
  const t = field(h, at, len).trim();
  if (!/^[0-7]*$/.test(t)) throw new ArchiveError("The package's file list is damaged.");
  return t ? parseInt(t, 8) : 0;
}

/** A safe relative path, normalised (no trailing slash), or an error naming it. */
export function safePath(raw: string): string {
  const p = raw.replace(/\/+$/, "");
  if (!p || p.startsWith("/") || p.includes("\\") || /^[A-Za-z]:/.test(p) || p.includes("\0"))
    throw new ArchiveError(`The package holds a path it may not: "${raw}".`);
  for (const part of p.split("/")) if (part === "" || part === "." || part === "..") throw new ArchiveError(`The package holds a path it may not: "${raw}".`);
  return p;
}

/** Read a tar (gzip'd when `gz`). Throws ArchiveError with a plain reason. */
export function readTar(input: Buffer, opts: { gz?: boolean } = {}): TarEntry[] {
  let buf: Buffer;
  try {
    buf = opts.gz ? gunzipSync(input, { maxOutputLength: MAX_BYTES + 64 * 1024 * 1024 }) : input;
  } catch {
    throw new ArchiveError("The package's contents could not be unpacked.");
  }
  const out: TarEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let at = 0;
  while (at + BLOCK <= buf.length) {
    const h = buf.subarray(at, at + BLOCK);
    if (h.every((b) => b === 0)) return out;
    // Header checksum: the sum of the header with the checksum field read as spaces.
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
    if (octal(h, 148, 8) !== sum) throw new ArchiveError("The package's file list is damaged.");
    const type = String.fromCharCode(h[156]!);
    const prefix = field(h, 345, 155);
    const name = field(h, 0, 100);
    const size = octal(h, 124, 12);
    const full = prefix ? `${prefix}/${name}` : name;
    at += BLOCK;
    if (type !== "0" && type !== "\0" && type !== "5") {
      const what = type === "1" || type === "2" ? "a link" : type === "x" || type === "g" || type === "L" || type === "K" ? "an extended header" : "a special file";
      throw new ArchiveError(`The package holds ${what} ("${full}"); only plain files and folders are allowed.`);
    }
    const path = safePath(full);
    // Case folded: on a Mac or Windows disk "A" and "a" are one file.
    if (seen.has(path.toLowerCase())) throw new ArchiveError(`The package holds "${path}" twice.`);
    seen.add(path.toLowerCase());
    if (out.length >= MAX_ENTRIES) throw new ArchiveError("The package holds too many files.");
    if (type === "5") {
      out.push({ path });
      continue;
    }
    total += size;
    if (total > MAX_BYTES) throw new ArchiveError("The package is too large.");
    if (at + size > buf.length) throw new ArchiveError("The package is cut short.");
    out.push({ path, data: Buffer.from(buf.subarray(at, at + size)) });
    at += Math.ceil(size / BLOCK) * BLOCK;
  }
  throw new ArchiveError("The package is cut short.");
}

function header(path: string, size: number, folder: boolean): Buffer {
  const h = Buffer.alloc(BLOCK);
  let name = path;
  let prefix = "";
  if (Buffer.byteLength(name) > 100) {
    const cut = path.lastIndexOf("/", 155);
    if (cut < 0 || Buffer.byteLength(path.slice(cut + 1)) > 100 || Buffer.byteLength(path.slice(0, cut)) > 155)
      throw new ArchiveError(`A path is too long for the package: "${path}".`);
    prefix = path.slice(0, cut);
    name = path.slice(cut + 1);
  }
  h.write(name, 0, 100, "utf8");
  h.write(folder ? "0000755\0" : "0000644\0", 100, 8, "ascii");
  h.write("0000000\0", 108, 8, "ascii");
  h.write("0000000\0", 116, 8, "ascii");
  h.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  h.write("00000000000\0", 136, 12, "ascii"); // mtime 0: the same files make the same bytes
  h.write(folder ? "5" : "0", 156, 1, "ascii");
  h.write("ustar\0", 257, 6, "ascii");
  h.write("00", 263, 2, "ascii");
  h.write(prefix, 345, 155, "utf8");
  h.fill(32, 148, 156);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += h[i]!;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return h;
}

/** Write a tar of `entries` in the order given (gzip'd when `gz`). Paths must pass `safePath`. */
export function writeTar(entries: readonly TarEntry[], opts: { gz?: boolean } = {}): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) {
    const path = safePath(e.path);
    if (!e.data) {
      parts.push(header(path, 0, true));
      continue;
    }
    parts.push(header(path, e.data.length, false), e.data);
    const pad = (BLOCK - (e.data.length % BLOCK)) % BLOCK;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  const tar = Buffer.concat(parts);
  return opts.gz ? gzipSync(tar, { level: 9 }) : tar;
}
