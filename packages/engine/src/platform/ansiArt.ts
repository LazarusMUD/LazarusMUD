/**
 * SYS-platform-beta/sysop-banner-ansi (owner s344, mmud/docs/ideas/platform-audit.md "Sysop branding"): a sysop's banner drawn
 * as ANSI art (a `.ANS` file from PabloDraw or Moebius). It is parsed once, at upload, into a grid of character cells and drawn
 * into a PNG, which is stored and served as an ordinary pixel-art banner (banner.ts). Client branding, not game content
 * (ADR-0021).
 *
 * Why a PNG made on the server, not a canvas in the client: one renderer serves the client and the console preview, block
 * characters meet with no seams, and the client's sharp pixel-art scaling already fits it to the banner box.
 *
 * Kept: CP437 text, colour (SGR), cursor moves, save/restore, clear screen and erase line. Everything else is dropped.
 * SAUCE gives the width and the iCE-colour flag (blink bit = bright background); without iCE, blink draws steady. The VGA
 * palette, the 8x16 font in cp437Font.ts, square pixels. The art is cropped to its drawn cells and may be at most
 * `ANSI_MAX_COLS` x `ANSI_MAX_ROWS`.
 */
import { deflateSync } from "node:zlib";
import { CP437_8X16 } from "./cp437Font.js";

// cap: input ANSI art width
export const ANSI_MAX_COLS = 80;
// cap: input ANSI art height
export const ANSI_MAX_ROWS = 25;
/** Rows the parser will hold before it gives up (a cursor move can ask for row 9999). */
const ROW_GUARD = 200;
export const CELL_W = 8;
export const CELL_H = 16;

/** The 16 VGA text colours, in the PC's attribute order (0 black, 1 blue, ... 15 white). */
export const VGA_PALETTE: readonly number[] = [
  0x000000, 0x0000aa, 0x00aa00, 0x00aaaa, 0xaa0000, 0xaa00aa, 0xaa5500, 0xaaaaaa,
  0x555555, 0x5555ff, 0x55ff55, 0x55ffff, 0xff5555, 0xff55ff, 0xffff55, 0xffffff,
];
/** ANSI colour numbers (30-37: black red green yellow blue magenta cyan white) to the PC's attribute order. */
const ANSI_TO_VGA = [0, 4, 2, 6, 1, 5, 3, 7];

export interface AnsiGrid {
  cols: number;
  rows: number;
  /** cols x rows cells, row by row; per cell [character, fg 0-15, bg 0-15]. */
  chars: Uint8Array;
  fg: Uint8Array;
  bg: Uint8Array;
}

export interface Sauce {
  /** The width the artist set (0 = not given). */
  width: number;
  ice: boolean;
  /** Where the art ends (the SAUCE record and any comment block are not art). */
  end: number;
}

const ascii = (b: Uint8Array, at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));
const u16le = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8);

/** The SAUCE record at the end of the file, if it has one (acid.org SAUCE 00 layout). */
export function readSauce(b: Uint8Array): Sauce | null {
  if (b.length < 128) return null;
  const s = b.length - 128;
  if (ascii(b, s, 7) !== "SAUCE00") return null;
  const dataType = b[s + 94];
  const fileType = b[s + 95];
  const comments = b[s + 104];
  let end = s;
  const c = s - 5 - comments * 64;
  if (comments > 0 && c >= 0 && ascii(b, c, 5) === "COMNT") end = c;
  // Character data (1), ASCII / ANSi / ANSiMation (0-2): TInfo1 is the width.
  const width = dataType === 1 && fileType <= 2 ? u16le(b, s + 96) : 0;
  return { width, ice: dataType === 1 && (b[s + 105] & 1) === 1, end };
}

export type AnsiResult = { ok: true; grid: AnsiGrid; sauce: Sauce | null } | { ok: false; reason: string };

/** Parse a `.ANS` file into its drawn cells, cropped to what it draws. */
export function parseAnsi(bytes: Uint8Array): AnsiResult {
  const sauce = readSauce(bytes);
  if (sauce && sauce.width > ANSI_MAX_COLS) {
    return { ok: false, reason: `The ANSI art is ${sauce.width} columns wide. A banner can be at most ${ANSI_MAX_COLS}.` };
  }
  const w = sauce && sauce.width > 0 ? sauce.width : ANSI_MAX_COLS;
  const ice = sauce?.ice ?? false;
  let end = sauce ? sauce.end : bytes.length;
  const eof = bytes.indexOf(0x1a);
  if (eof >= 0 && eof < end) end = eof;

  const rows: { ch: Uint8Array; fg: Uint8Array; bg: Uint8Array }[] = [];
  const rowAt = (r: number) => {
    while (rows.length <= r) rows.push({ ch: new Uint8Array(w).fill(32), fg: new Uint8Array(w).fill(7), bg: new Uint8Array(w) });
    return rows[r];
  };
  let col = 0;
  let row = 0;
  let fg = 7;
  let bg = 0;
  let bold = false;
  let blink = false;
  let inverse = false;
  let saved = { col: 0, row: 0 };
  let tooTall = false;

  const put = (c: number) => {
    if (col >= w) {
      col = 0;
      row++;
    }
    if (row >= ROW_GUARD) {
      tooTall = true;
      return;
    }
    const f = fg < 8 && bold ? fg + 8 : fg;
    const k = bg < 8 && blink && ice ? bg + 8 : bg;
    const r = rowAt(row);
    r.ch[col] = c;
    r.fg[col] = inverse ? k : f;
    r.bg[col] = inverse ? f : k;
    col++;
  };

  const sgr = (ps: number[]) => {
    if (ps.length === 0) ps = [0];
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p === 0) {
        fg = 7;
        bg = 0;
        bold = blink = inverse = false;
      } else if (p === 1) bold = true;
      else if (p === 22 || p === 21) bold = false;
      else if (p === 5 || p === 6) blink = true;
      else if (p === 25) blink = false;
      else if (p === 7) inverse = true;
      else if (p === 27) inverse = false;
      else if (p >= 30 && p <= 37) fg = ANSI_TO_VGA[p - 30];
      else if (p === 39) fg = 7;
      else if (p >= 40 && p <= 47) bg = ANSI_TO_VGA[p - 40];
      else if (p === 49) bg = 0;
      else if (p >= 90 && p <= 97) fg = ANSI_TO_VGA[p - 90] + 8;
      else if (p >= 100 && p <= 107) bg = ANSI_TO_VGA[p - 100] + 8;
      else if (p === 38 || p === 48) i += ps[i + 1] === 5 ? 2 : ps[i + 1] === 2 ? 4 : 1; // 256 / true colour: dropped
    }
  };

  let i = 0;
  while (i < end && !tooTall) {
    const c = bytes[i++];
    if (c === 0x1b) {
      if (bytes[i] !== 0x5b) {
        if (i < end && bytes[i] >= 0x30 && bytes[i] <= 0x7e) i++; // a two-byte escape (ESC 7, ESC =, ...): dropped whole
        continue;
      }
      i++;
      let params = "";
      while (i < end && bytes[i] >= 0x20 && bytes[i] <= 0x3f) params += String.fromCharCode(bytes[i++]);
      if (i >= end) break;
      const fin = bytes[i];
      if (fin < 0x40 || fin > 0x7e) continue; // malformed: drop the sequence, keep the byte
      i++;
      if (/[^0-9;]/.test(params)) continue; // private modes (?7h) and the like: dropped
      const ps = params === "" ? [] : params.split(";").map((p) => (p === "" ? 0 : Math.min(Number(p), 9999)));
      const n = Math.max(1, ps[0] ?? 1);
      switch (String.fromCharCode(fin)) {
        case "m": sgr(ps); break;
        case "H": case "f":
          row = Math.max(0, (ps[0] || 1) - 1);
          col = Math.min(w - 1, Math.max(0, (ps[1] || 1) - 1));
          break;
        case "A": row = Math.max(0, row - n); break;
        case "B": row += n; break;
        case "C": col = Math.min(w - 1, col + n); break;
        case "D": col = Math.max(0, Math.min(col, w - 1) - n); break;
        case "s": saved = { col, row }; break;
        case "u": ({ col, row } = saved); break;
        case "J":
          if ((ps[0] ?? 0) === 2) {
            rows.length = 0;
            col = row = 0;
          }
          break;
        case "K":
          if ((ps[0] ?? 0) === 0 && row < ROW_GUARD) {
            const r = rowAt(row);
            for (let x = Math.min(col, w); x < w; x++) {
              r.ch[x] = 32;
              r.fg[x] = 7;
              r.bg[x] = 0;
            }
          }
          break;
        default: break; // every other command: dropped
      }
      if (row >= ROW_GUARD) tooTall = true;
    } else if (c === 0x0d) col = 0;
    else if (c === 0x0a) {
      row++;
      col = 0;
    } else if (c === 0x09) col = Math.min(w, (Math.floor(col / 8) + 1) * 8);
    else if (c === 0x08) col = Math.max(0, Math.min(col, w) - 1);
    else if (c === 0x00 || c === 0x07) continue;
    else put(c);
  }
  if (tooTall) return { ok: false, reason: `The ANSI art is too tall. A banner can be at most ${ANSI_MAX_ROWS} rows.` };

  // Crop to the drawn cells: a blank is a space (or NUL / 255) on black.
  let top = Infinity, bottom = -1, left = Infinity, right = -1;
  rows.forEach((r, y) => {
    for (let x = 0; x < w; x++) {
      if ((r.ch[x] === 32 || r.ch[x] === 0 || r.ch[x] === 255) && r.bg[x] === 0) continue;
      top = Math.min(top, y);
      bottom = y;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  });
  if (bottom < 0) return { ok: false, reason: "The ANSI file draws nothing." };
  const cols = right - left + 1;
  const height = bottom - top + 1;
  if (height > ANSI_MAX_ROWS) {
    return { ok: false, reason: `The ANSI art is ${height} rows tall. A banner can be at most ${ANSI_MAX_ROWS}.` };
  }
  const n = cols * height;
  const grid: AnsiGrid = { cols, rows: height, chars: new Uint8Array(n), fg: new Uint8Array(n), bg: new Uint8Array(n) };
  for (let y = 0; y < height; y++) {
    const r = rows[top + y];
    grid.chars.set(r.ch.subarray(left, right + 1), y * cols);
    grid.fg.set(r.fg.subarray(left, right + 1), y * cols);
    grid.bg.set(r.bg.subarray(left, right + 1), y * cols);
  }
  return { ok: true, grid, sauce };
}

// ---- PNG (4-bit palette) ----------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** The grid drawn in the VGA palette with the 8x16 font, as a 4-bit palette PNG (one pixel per font pixel). */
export function renderAnsiPng(grid: AnsiGrid): { png: Buffer; width: number; height: number } {
  const width = grid.cols * CELL_W;
  const height = grid.rows * CELL_H;
  const stride = 1 + width / 2; // a filter byte, then two pixels per byte (CELL_W is even)
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const cy = Math.floor(y / CELL_H);
    const gy = y % CELL_H;
    const line = y * stride + 1;
    for (let cx = 0; cx < grid.cols; cx++) {
      const at = cy * grid.cols + cx;
      const bits = CP437_8X16[grid.chars[at] * CELL_H + gy];
      const f = grid.fg[at];
      const b = grid.bg[at];
      for (let px = 0; px < CELL_W; px += 2) {
        const hi = bits & (0x80 >> px) ? f : b;
        const lo = bits & (0x80 >> (px + 1)) ? f : b;
        raw[line + (cx * CELL_W + px) / 2] = (hi << 4) | lo;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 4; // bit depth
  ihdr[9] = 3; // palette
  const plte = Buffer.alloc(48);
  VGA_PALETTE.forEach((rgb, k) => {
    plte[k * 3] = rgb >> 16;
    plte[k * 3 + 1] = (rgb >> 8) & 0xff;
    plte[k * 3 + 2] = rgb & 0xff;
  });
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ]);
  return { png, width, height };
}
