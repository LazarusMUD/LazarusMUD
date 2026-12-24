/**
 * afterglyph: a WebGL 2 glyph-art renderer (a picture or a word drawn in glyphs, with glow, looks and palettes).
 * Origin:  https://github.com/winchxyz/afterglyph  (commit 32916f66005ab020e446e3c5d56ec7be5401dca5)
 * License: MIT, see LICENSE-afterglyph.txt (Copyright (c) 2026 winchxyz).
 *
 * Vendored into LazarusMUD's web client and changed as follows (the renderer, looks, palettes, charsets, templates, the
 * text source, image and GIF sources and the 3D relief/mesh turn are kept):
 *  - the single-page app became an ES module: one factory `createGlyphArt(canvas, options)` holds all the state, so any
 *    number of instances can run one after another; it returns null without WebGL 2 or when a shader fails;
 *  - public handle: start, stop, setBack, setParams, setText, setImage, setFile, setTemplate, renderAt, snapshot, destroy;
 *    also parseSettings / encodeSettings (the app's share-link encoding, validated) and DEFAULTS;
 *  - cut: the whole editor (wireUI, syncUI, swatches, explain, tabs, `$()` lookups), the soundtrack (music, composeScore,
 *    buildEngine, scheduleBar, feelMotion), the live camera, AI depth (and the depth-map branch of the relief), the
 *    recorders and the GIF/MP4 encoders, the share-link UI and its home page link, copy buttons and browser-storage
 *    helpers, the Google Fonts link, drag/scroll orbit input, drag-and-drop/paste, video files, the debug window.GB handle: no network of any kind;
 *  - the HUD is gone: no rulers, trackers, readouts, name/label lines or burst particles. `hud` stays false and `caption`
 *    stays '' in the defaults and parseSettings / setParams drop them (and `alpha`, which stays true);
 *  - the glyph shader no longer samples a HUD texture; the pulse ripple now starts from a random bright cell (seeded
 *    generator, so renderAt is repeatable) instead of the tracker;
 *  - new stage format '3:1' (1440 x 480) is the default, with res 1; the canvas is transparent (alpha true, as the
 *    app's own transparent mode), so the host page's background is the backdrop; `camera` (the zoom moves) defaults
 *    off so the art fills the stage; looks never change `back`; the canvas style is left to the host;
 *  - the 3D context is created only when a mesh template or a relief needs it; the custom palette is per instance;
 *  - frame loop: start/stop (rAF) instead of an always-on loop; renderAt(seconds) for still frames;
 *  - settings are validated (known keys, same type, enum values, #rrggbb colours, density/res/speed clamped);
 *  - soundtrack-only keys (volume, mood, variation) are dropped from the parameters; no editor `look` buttons;
 *  - the allow-list (defaults, forced keys, look / template keys and labels, enums, ranges) is @lazarus/protocol/glyphAllowList,
 *    shared with the engine and the console; this file keeps each look's preset, palette colours and template mesh;
 *  - `// @ts-nocheck`: vendored code, typed by afterglyph.d.ts.
 */
import { GLYPH_DEFAULTS, GLYPH_ENUMS, GLYPH_FORCED, GLYPH_LOOKS, GLYPH_RANGES, GLYPH_TEMPLATES } from '@lazarus/protocol/glyphAllowList';
// @ts-nocheck
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lerp = (a, b, t) => a + (b - a) * t;
const ease = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const RAD = Math.PI / 180;
function hash(x, y, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hex = s => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];

/* 5x7 digits: the atlas draws its digit glyphs from these runs */
const FONT = {
'0':'.###./#...#/#..##/#.#.#/##..#/#...#/.###.',
'1':'..#../.##../..#../..#../..#../..#../.###.',
'2':'.###./#...#/....#/...#./..#../.#.../#####',
'3':'#####/...#./..#../...#./....#/#...#/.###.',
'4':'...#./..##./.#.#./#..#./#####/...#./...#.',
'5':'#####/#..../####./....#/....#/#...#/.###.',
'6':'..##./.#.../#..../####./#...#/#...#/.###.',
'7':'#####/....#/...#./..#../.#.../.#.../.#...',
'8':'.###./#...#/#...#/.###./#...#/#...#/.###.',
'9':'.###./#...#/#...#/.####/....#/...#./.##..',
};
const FONT_RUNS = {};
for (const ch in FONT) {
  const rows = FONT[ch].split('/'), runs = [];
  rows.forEach((row, r) => { let c = 0; while (c < 5) { if (row[c] === '#') { let e = c; while (e < 5 && row[e] === '#') e++; runs.push([c, r, e - c]); c = e; } else c++; } });
  FONT_RUNS[ch] = runs;
}
const G = { SP:0, DOT:1, DASH:2, EQ:3, VB:4, VV:5, SL:6, BS:7, SLB:8, BSB:9, TIL:10, X:11, PLUS:12, ROOT:13, PI:14, DELTA:15,
  ZERO:16, RING:17, EYE:18, DISC:19, BLOCK:20, BARV:21, BARH:22, COLON:23, LOW:24, HIGH:25, D0:32 };
const TW = 28, TH = 36, TU = 4;
function buildAtlas(c) {
  c.width = TW * 8; c.height = TH * 16;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineCap = 'round'; g.lineJoin = 'round';
  const at = (i, fn) => { g.save(); g.translate((i % 8) * TW, Math.floor(i / 8) * TH); g.scale(TU, TU); g.beginPath(); g.rect(0, 0, 7, 9); g.clip(); fn(); g.restore(); };
  const line = (w, ...p) => { g.lineWidth = w; g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  const dot = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
  const thin = 0.85, bold = 1.55;
  at(G.DOT, () => dot(3.5, 4.5, 0.75));
  at(G.DASH, () => line(thin, 1.3, 4.5, 5.7, 4.5));
  at(G.EQ, () => { line(thin + 0.2, 1.1, 3.3, 5.9, 3.3); line(thin + 0.2, 1.1, 5.7, 5.9, 5.7); });
  at(G.VB, () => line(thin, 3.5, 0.9, 3.5, 8.1));
  at(G.VV, () => { line(thin + 0.15, 2.3, 0.9, 2.3, 8.1); line(thin + 0.15, 4.7, 0.9, 4.7, 8.1); });
  at(G.SL, () => line(thin, 5.7, 1.0, 1.3, 8.0));
  at(G.BS, () => line(thin, 1.3, 1.0, 5.7, 8.0));
  at(G.SLB, () => line(bold, 5.5, 1.3, 1.5, 7.7));
  at(G.BSB, () => line(bold, 1.5, 1.3, 5.5, 7.7));
  at(G.TIL, () => { g.lineWidth = thin; g.beginPath(); g.moveTo(1.2, 5); g.bezierCurveTo(2.6, 2.6, 4.4, 6.6, 5.8, 4); g.stroke(); });
  at(G.X, () => { line(thin, 1.8, 2.8, 5.2, 6.4); line(thin, 5.2, 2.8, 1.8, 6.4); });
  at(G.PLUS, () => { line(thin, 1.5, 4.5, 5.5, 4.5); line(thin, 3.5, 2.4, 3.5, 6.6); });
  at(G.ROOT, () => line(thin, 1.1, 5.0, 2.3, 7.4, 3.9, 1.7, 6.0, 1.7));
  at(G.PI, () => { line(thin, 1.1, 2.6, 5.9, 2.6); line(thin, 2.4, 2.6, 2.2, 7.2); line(thin, 4.6, 2.6, 4.8, 7.2); });
  at(G.DELTA, () => { g.lineWidth = thin; g.beginPath(); g.moveTo(3.5, 1.8); g.lineTo(5.8, 7.0); g.lineTo(1.2, 7.0); g.closePath(); g.stroke(); });
  at(G.ZERO, () => { g.lineWidth = thin; g.beginPath(); g.roundRect(1.5, 1.2, 4, 6.6, 1.7); g.stroke(); });
  at(G.RING, () => { g.lineWidth = 1.35; g.beginPath(); g.ellipse(3.5, 4.5, 2.1, 2.9, 0, 0, 7); g.stroke(); });
  at(G.EYE, () => { g.lineWidth = 1.3; g.beginPath(); g.ellipse(3.5, 4.5, 2.2, 3.0, 0, 0, 7); g.stroke(); dot(3.5, 4.5, 0.85); });
  at(G.DISC, () => { g.beginPath(); g.ellipse(3.5, 4.5, 2.5, 3.2, 0, 0, 7); g.fill(); });
  at(G.BLOCK, () => g.fillRect(0.7, 0.7, 5.6, 7.6));
  at(G.BARV, () => g.fillRect(2.1, 0.7, 2.8, 7.6));
  at(G.BARH, () => g.fillRect(0.7, 3.1, 5.6, 2.8));
  at(G.COLON, () => { dot(3.5, 2.9, 0.7); dot(3.5, 6.1, 0.7); });
  at(G.LOW, () => line(thin, 1.1, 7.6, 5.9, 7.6));
  at(G.HIGH, () => line(thin, 1.1, 1.4, 5.9, 1.4));
  for (let d = 0; d < 10; d++) at(G.D0 + d, () => { const runs = FONT_RUNS[String(d)]; for (const r of runs) g.fillRect(1 + r[0] - 0.04, 1 + r[1] - 0.04, r[2] + 0.08, 1.08); });
  const shade = [(x, y) => (x % 4 === 0 && y % 4 === 0) || (x % 4 === 2 && y % 4 === 2), (x, y) => x % 2 === 0 && y % 2 === 0, (x, y) => (x + y) % 2 === 0, (x, y) => !(x % 2 === 1 && y % 2 === 1), () => true];
  shade.forEach((fn, i) => at(44 + i, () => { for (let y = 0; y < 9; y++) for (let x = 0; x < 7; x++) if (fn(x, y)) g.fillRect(x - 0.02, y - 0.02, 1.04, 1.04); }));
  [0.6, 1.0, 1.4, 1.8, 2.3, 2.8, 3.4, 4.1].forEach((r, i) => at(50 + i, () => { g.beginPath(); g.ellipse(3.5, 4.5, r, r * 1.12, 0, 0, 7); g.fill(); }));
  return c;
}


/* defaults: a 3:1 banner stage, hud and caption forced off */
// LazarusMUD: the defaults, keys, looks, templates and limits come from @lazarus/protocol/glyphAllowList (one copy).
const DEFAULTS_SRC = GLYPH_DEFAULTS;
export const DEFAULTS = Object.freeze(Object.assign({}, DEFAULTS_SRC));
const PALETTES = {
  night:    { ramp:['#3b37d6','#7f8cff','#e8ebff'], accent:'#63e6b4', label:'GECE-MAVISI' },
  phosphor: { ramp:['#0c7a3e','#39e27d','#e2ffe9'], accent:'#b8ffd0', label:'PHOSPHOR' },
  amber:    { ramp:['#a34a00','#ffa62b','#fff1d0'], accent:'#ffd27a', label:'AMBER' },
  rose:     { ramp:['#8a1c5a','#ff5fa2','#ffe3ef'], accent:'#7fd4ff', label:'ROSE' },
  mono:     { ramp:['#666c80','#c9cede','#ffffff'], accent:'#ffffff', label:'SILVER' },
  cyber:    { ramp:['#5a1bd6','#ff3df0','#b8f7ff'], accent:'#36f0ff', label:'CYBER' },
  vapor:    { ramp:['#2a6cff','#ff71ce','#fffb96'], accent:'#05ffa1', label:'VAPOR' },
  sunset:   { ramp:['#7a1f5c','#ff6a3d','#ffe9a8'], accent:'#ffd166', label:'SUNSET' },
  ice:      { ramp:['#1f5fae','#7fe3ff','#ffffff'], accent:'#c9f4ff', label:'ICE' },
  gold:     { ramp:['#7a5a12','#f2c14e','#fff7dc'], accent:'#ffe9a3', label:'GOLD' },
  forest:   { ramp:['#14532d','#5fd38d','#f3ffd9'], accent:'#d6ff8a', label:'FOREST' },
  thermal:  { ramp:['#2b0a6b','#ff3b30','#fff34d'], accent:'#ff9f1c', label:'THERMAL' },
  blood:    { ramp:['#5a0a0a','#ff2d2d','#ffd9d9'], accent:'#ff8a8a', label:'BLOOD' },
};
for (const k in PALETTES) { PALETTES[k].rampRGB = PALETTES[k].ramp.map(hex); PALETTES[k].accentRGB = hex(PALETTES[k].accent); }

const SSX = 3, SSY = 4;
const MESH_ROOM = 1.3;
const CAM_KEYS =[[0, .6], [2, .6], [4, 1], [26, 1], [27.5, .6], [29.5, .8], [44, .8], [46, .6]];
const RAMPS = [
  [G.SP, G.DOT, G.SP, G.SP], [G.DOT, G.DASH, G.COLON, G.DASH], [G.DASH, G.TIL, G.EQ, G.X, G.PLUS],
  [G.EQ, G.ROOT, G.PI, G.DELTA, G.ZERO, G.X], [G.ZERO, G.ZERO, G.RING, G.D0 + 8, G.ZERO], [G.RING, G.EYE, G.ZERO, G.EYE],
  [G.EYE, G.DISC, G.EYE, G.DISC], [G.BLOCK, G.DISC, G.BLOCK],
];
const RAMP_AT = [0.08, 0.2, 0.32, 0.44, 0.58, 0.74, 0.9];
const DIR_THIN = [G.DASH, G.BS, G.VB, G.SL], DIR_BOLD = [G.EQ, G.BSB, G.VV, G.SLB];
const SET_SLOTS = { blocks:[0, 44, 45, 46, 47, 48], dots:[0, 50, 51, 52, 53, 54, 55, 56, 57], binary:[G.D0, G.D0 + 1], digits:[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => G.D0 + d) };
const SET_TEXT = { ascii:' .:-=+*#%@', dense:' .\'`^",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$' };
const LOOK_BASE = { charset:'signal', palette:'source', strokes:1, shimmer:1, outline:true, sat:1.5, contrast:1, glow:1, scan:0, grain:1, fringe:1, paper:false,
  hue:0, rainbow:0, drift:0, back:'#020205', c1:'#3a1c8f', c2:'#ff5fd2', c3:'#fff3b0', curve:0, glitch:0, rain:0, mirror:'off' };
/* each look's preset, by its key in GLYPH_LOOKS */
const LOOK_PRESETS = {
  signal: {},
  terminal: { charset:'ascii', palette:'phosphor', strokes:0.5, scan:0.7, glow:1.25, fringe:2 },
  matrix: { charset:'digits', palette:'phosphor', strokes:0, shimmer:2, glow:1.4, outline:false, rain:1 },
  amber: { charset:'dense', palette:'amber', strokes:0.4, scan:0.85, glow:1.3, fringe:2.5, grain:2, curve:0.7 },
  blueprint: { charset:'lines', palette:'night', strokes:1.5, glow:0.9, shimmer:0.5, back:'#04102a' },
  halftone: { charset:'dots', palette:'mono', strokes:0, shimmer:0, outline:false, glow:0.45, grain:0.5 },
  blocks: { charset:'blocks', strokes:0, shimmer:0.3, outline:false, glow:0.7, sat:1.8 },
  vapor: { palette:'vapor', charset:'ascii', strokes:0.8, scan:0.4, curve:0.5, glow:1.2, back:'#12042a' },
  glitch: { palette:'cyber', glitch:0.7, fringe:3, scan:0.5, shimmer:2, glow:1.2 },
  prism: { rainbow:1, drift:1, sat:2.2, glow:1.15 },
  thermal: { palette:'thermal', charset:'dots', strokes:0, outline:false, shimmer:0.2, glow:1.1 },
  gold: { palette:'gold', charset:'dense', strokes:0.6, glow:1.3, back:'#0a0703' },
  kaleido: { mirror:'four', palette:'cyber', drift:0.6, glow:1.2 },
  newsprint: { charset:'dots', strokes:0.3, shimmer:0, glow:0, paper:true, grain:2, sat:1.2, contrast:1.2, outline:false },
  typewriter: { charset:'dense', palette:'mono', strokes:0, shimmer:0, glow:0, paper:true, grain:1.5, contrast:1.3, outline:false },
};
const LOOKS = GLYPH_LOOKS.map(([key, label]) => [key, label, LOOK_PRESETS[key]]);

const V3 = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mul3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const hsv = (h, s, v) => { const f = n => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)]; };
function n3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), sm = q => q * q * (3 - 2 * q), u = sm(x - xi), v = sm(y - yi), w = sm(z - zi);
  const h = (a, b, c) => hash(a + c * 57, b + c * 113, 91);
  return lerp(lerp(lerp(h(xi, yi, zi), h(xi + 1, yi, zi), u), lerp(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
              lerp(lerp(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), lerp(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
}
function addSurf(M, f, nu, nv) {
  const b = M.v.length / 11, e = 1e-3;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = i / nu, v = j / nv, p = f(u, v); let n = V3.cross(V3.sub(f(u + e, v), p), V3.sub(f(u, v + e), p));
    if (Math.hypot(n[0], n[1], n[2]) < 1e-12) n = [p[0], p[1], p[2]];
    n = V3.norm(n); M.v.push(p[0], p[1], p[2], n[0], n[1], n[2], p[3], p[4], p[5], 0, 0);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = b + j * (nu + 1) + i; M.i.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1); }
}
function addFace(M, pts, col) {
  const b = M.v.length / 11, n = V3.norm(V3.cross(V3.sub(pts[1], pts[0]), V3.sub(pts[2], pts[0])));
  for (const p of pts) M.v.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], 0, 0);
  M.i.push(b, b + 1, b + 2); if (pts.length === 4) M.i.push(b, b + 2, b + 3);
}
const tube = (c, rad, col) => (s, v) => {
  const p = c(s), T = V3.norm(V3.sub(c(s + 1e-3), p)), ref = Math.abs(T[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
  const N = V3.norm(V3.cross(T, ref)), Bn = V3.cross(T, N), a = v * 6.28319, r = rad(s), k = col(s, v), ca = Math.cos(a) * r, sa = Math.sin(a) * r;
  return [p[0] + ca * N[0] + sa * Bn[0], p[1] + ca * N[1] + sa * Bn[1], p[2] + ca * N[2] + sa * Bn[2], k[0], k[1], k[2]];
};
const lathe = (prof, col) => (u, v) => { const q = prof(v), a = u * 6.28319, k = col(u, v, q); return [q[0] * Math.cos(a), q[1], q[0] * Math.sin(a), k[0], k[1], k[2]]; };
const moved = (f, fn) => (u, v) => { const p = f(u, v), q = fn(p); return [q[0], q[1], q[2], p[3], p[4], p[5]]; };
const rotZ = a => p => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a), p[2]];
const rotX = a => p => [p[0], p[1] * Math.cos(a) - p[2] * Math.sin(a), p[1] * Math.sin(a) + p[2] * Math.cos(a)];

const MESHES = {
  planet(M) {
    const tilt = p => mul3(rotX(0.3)(rotZ(0.4)(p)), 0.84);
    addSurf(M, moved((u, v) => {
      const th = u * 6.28319, ph = v * Math.PI, d = [Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)];
      const w = n3(d[0] * 3 + 5, d[1] * 9, d[2] * 3), b = 0.5 + 0.5 * Math.sin(d[1] * 17 + w * 5);
      let k = mix3([0.5, 0.24, 0.08], [1, 0.84, 0.56], b);
      const sp = Math.hypot(d[1] + 0.32, Math.atan2(d[2], d[0]) * 0.5 - 0.2); if (sp < 0.16) k = mix3([1, 0.5, 0.3], k, sp / 0.16);
      return [d[0] * 0.56, d[1] * 0.56, d[2] * 0.56, k[0], k[1], k[2]];
    }, tilt), 72, 48);
    addSurf(M, moved((u, v) => {
      const r = lerp(0.72, 1.16, v), a = u * 6.28319, gap = (r > 0.93 && r < 0.97) ? 0.04 : 1, b = 0.5 + 0.5 * Math.sin(r * 70);
      const k = mul3(mix3([0.42, 0.3, 0.2], [1, 0.9, 0.72], b), gap * (0.7 + 0.3 * n3(r * 30, 0, 0)));
      return [r * Math.cos(a), 0, r * Math.sin(a), k[0], k[1], k[2]];
    }, tilt), 120, 14);
  },
  jelly(M) {
    const up = p => [p[0], p[1] + 0.2, p[2]];
    addSurf(M, moved(lathe(v => { const a = v * 1.8; return [0.56 * Math.sin(a) * (1 - 0.08 * v * v), 0.2 + 0.44 * Math.cos(a)]; },
      (u, v) => mul3(mix3([1, 0.82, 0.95], [0.9, 0.22, 0.72], v), 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(u * 6.28319 * 22)) * (0.4 + 0.6 * v) + 0.2 * (1 - v))), up), 96, 30);
    for (let k = 0; k < 14; k++) {
      const a = k / 14 * 6.28319, ph = k * 2.4;
      addSurf(M, moved(tube(s => [(0.5 - 0.14 * s) * Math.cos(a) + 0.07 * Math.sin(s * 9 + ph) * s, 0.1 - 1.12 * s, (0.5 - 0.14 * s) * Math.sin(a) + 0.07 * Math.cos(s * 7 + ph) * s],
        s => 0.02 * (1 - 0.55 * s), s => mix3([0.95, 0.45, 0.9], [0.3, 0.9, 1], s)), up), 40, 6);
    }
    for (let k = 0; k < 4; k++) {
      const a = k / 4 * 6.28319 + 0.5;
      addSurf(M, moved(tube(s => [0.12 * Math.cos(a) * (1 + s) + 0.09 * Math.sin(s * 8 + k * 2) * s, 0.3 - 0.95 * s, 0.12 * Math.sin(a) * (1 + s) + 0.09 * Math.cos(s * 6 + k) * s],
        s => 0.065 * (1 - 0.6 * s), s => mul3(mix3([1, 0.86, 0.96], [0.62, 0.5, 1], s), 0.6 + 0.4 * Math.sin(s * 60))), up), 40, 8);
    }
  },
  helix(M) {
    const turn = s => s * 6.28319 * 2.4;
    for (let k = 0; k < 2; k++) addSurf(M, tube(s => [0.36 * Math.cos(turn(s) + k * Math.PI), -0.95 + 1.9 * s, 0.36 * Math.sin(turn(s) + k * Math.PI)],
      () => 0.06, s => mul3(k ? [1, 0.36, 0.76] : [0.3, 0.86, 1], 0.6 + 0.4 * Math.sin(s * 150))), 220, 10);
    const pairs = [[[1, 0.9, 0.3], [0.5, 1, 0.55]], [[1, 0.55, 0.3], [0.72, 0.62, 1]]];
    for (let i = 0; i < 22; i++) {
      const s = (i + 0.5) / 22, a = turn(s), y = -0.95 + 1.9 * s, A = [0.36 * Math.cos(a), y, 0.36 * Math.sin(a)], pr = pairs[i % 2];
      addSurf(M, tube(q => [A[0] * (1 - 2 * q), y, A[2] * (1 - 2 * q)], () => 0.03, q => (q < 0.5) === (i % 4 < 2) ? pr[0] : pr[1]), 8, 8);
    }
  },
  knot(M) {
    addSurf(M, tube(s => { const t = s * 6.28319, r = 2 + Math.cos(3 * t); return [r * Math.cos(2 * t) * 0.25, r * Math.sin(2 * t) * 0.25, Math.sin(3 * t) * 0.25]; },
      () => 0.115, (s, v) => mul3(hsv(0.52 + 0.34 * (0.5 + 0.5 * Math.sin(s * 6.28319)), 0.75, 1), 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(s * 6.28319 * 40 + v * 6.28319)))), 420, 16);
  },
  heart(M) {
    addSurf(M, (u, v) => {
      const U = u * 6.28319, Vv = v * Math.PI, sv = Math.sin(Vv), x = sv * (15 * Math.sin(U) - 4 * Math.sin(3 * U)), y = sv * (15 * Math.cos(U) - 5 * Math.cos(2 * U) - 2 * Math.cos(3 * U) - Math.cos(4 * U)), z = 9 * Math.cos(Vv);
      const w = n3(x * 0.35, y * 0.35, z * 0.35), vein = Math.pow(Math.abs(Math.sin(U * 7 + w * 4 + Vv * 3)), 6);
      const k = mix3(mix3([0.62, 0.04, 0.2], [1, 0.34, 0.42], clamp((y + 17) / 26, 0, 1)), [1, 0.8, 0.8], vein * 0.6);
      return [x / 22, (y + 3) / 22, z / 22, k[0] * (0.75 + 0.5 * w), k[1] * (0.75 + 0.5 * w), k[2] * (0.75 + 0.5 * w)];
    }, 96, 64);
  },
  crystal(M) {
    const shard = (R, h1, h2, fn, seed) => {
      const ring = y => Array.from({ length: 6 }, (_, k) => fn([R * Math.cos(k * Math.PI / 3), y, R * Math.sin(k * Math.PI / 3)]));
      const top = fn([0, h2, 0]), bot = fn([0, -h2 * 0.8, 0]);
      for (let k = 0; k < 6; k++) {
        const k2 = (k + 1) % 6, tone = mix3([0.45, 0.72, 1], [0.86, 0.95, 1], hash(k, seed, 5));
        for (let b = 0; b < 12; b++) { const y0 = lerp(-h1, h1, b / 12), y1 = lerp(-h1, h1, (b + 1) / 12), r0 = ring(y0), r1 = ring(y1); addFace(M, [r0[k], r0[k2], r1[k2], r1[k]], mul3(tone, (b % 2 ? 0.5 : 1) * (0.7 + 0.3 * hash(b, k, seed)))); }
        const rt = ring(h1), rb = ring(-h1);
        addFace(M, [rt[k], rt[k2], top], mul3(tone, 1.1)); addFace(M, [rb[k2], rb[k], bot], mul3(tone, 0.55));
      }
    };
    shard(0.26, 0.5, 0.92, p => p, 1);
    shard(0.15, 0.3, 0.56, p => { const q = rotZ(-0.62)(p); return [q[0] + 0.36, q[1] - 0.36, q[2] + 0.08]; }, 2);
    shard(0.12, 0.24, 0.46, p => { const q = rotX(0.5)(rotZ(0.7)(p)); return [q[0] - 0.32, q[1] - 0.44, q[2] - 0.05]; }, 3);
    shard(0.09, 0.16, 0.32, p => { const q = rotX(-0.8)(p); return [q[0] + 0.05, q[1] - 0.56, q[2] + 0.3]; }, 4);
  },
  amphora(M) {
    const P2 = [[-0.95, 0.001], [-0.94, 0.17], [-0.88, 0.2], [-0.8, 0.13], [-0.62, 0.3], [-0.3, 0.5], [0.08, 0.52], [0.36, 0.34], [0.52, 0.16], [0.7, 0.13], [0.84, 0.2], [0.9, 0.24], [0.9, 0.19]];
    const prof = v => { const x = v * (P2.length - 1), i = Math.min(P2.length - 2, Math.floor(x)), f = ease(x - i); return [lerp(P2[i][1], P2[i + 1][1], f), lerp(P2[i][0], P2[i + 1][0], f)]; };
    const clay = [0.92, 0.45, 0.2], ink = [0.1, 0.05, 0.04];
    addSurf(M, lathe(prof, (u, v, q) => {
      const y = q[1]; let k = mul3(clay, 0.8 + 0.25 * n3(u * 40, y * 12, 3));
      if (y > -0.22 && y < 0.22) { const row = Math.floor((y + 0.22) / 0.11), ph = (u * 14 + row * 0.5) % 1; if ((row % 2 ? ph < 0.5 : ph < 0.25 || ph > 0.75)) k = ink; }
      if (Math.abs(y - 0.3) < 0.025 || Math.abs(y + 0.3) < 0.025 || Math.abs(y + 0.55) < 0.02 || Math.abs(y - 0.6) < 0.015) k = ink;
      if (y > 0.36 && y < 0.5 && (u * 28) % 1 < 0.4) k = ink;
      return k;
    }), 160, 120);
    for (const sgn of [-1, 1]) addSurf(M, tube(s => { const a = 1 - s; return [sgn * (a * a * 0.15 + 2 * a * s * 0.62 + s * s * 0.4), a * a * 0.72 + 2 * a * s * 0.72 + s * s * 0.2, 0]; }, () => 0.04, () => clay), 30, 10);
  },
  mushroom(M) {
    const up = p => [p[0], p[1] + 0.1, p[2]];
    addSurf(M, moved(lathe(v => [0.62 * Math.sin(v * 1.5708), 0.22 + 0.4 * Math.cos(v * 1.5708)], (u, v) => {
      const a = u * 6.28319, d = [Math.sin(v * 1.57) * Math.cos(a), Math.cos(v * 1.57), Math.sin(v * 1.57) * Math.sin(a)];
      return n3(d[0] * 4.5 + 3, d[1] * 4.5, d[2] * 4.5 + 7) > 0.63 ? [1, 0.96, 0.88] : mul3([0.95, 0.12, 0.1], 1 - 0.45 * v * v);
    }), up), 96, 36);
    addSurf(M, moved(lathe(v => [lerp(0.62, 0.08, v), lerp(0.22, 0.14, v)], u => mul3([0.98, 0.92, 0.8], 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(u * 6.28319 * 46)))), up), 184, 6);
    addSurf(M, moved(lathe(v => [0.1 + 0.09 * Math.pow(v, 5) + 0.012 * Math.sin(v * 9), lerp(0.16, -0.88, v)], (u, v) => mul3([0.97, 0.93, 0.84], 0.7 + 0.3 * Math.sin(u * 6.28319 * 18 + v * 8))), up), 48, 40);
    addSurf(M, moved(lathe(v => [lerp(0.1, 0.24, v), lerp(-0.02, -0.16, v * v)], u => mul3([1, 0.96, 0.9], 0.6 + 0.4 * Math.sin(u * 6.28319 * 30))), up), 64, 6);
  },
};

function irisSource() {
  const w = 820, h = 1040;
  const layer = document.createElement('canvas'); layer.width = w; layer.height = h; const lx = layer.getContext('2d');
  const rnd = mulberry(0x35e3);
  const B = [400, 1032], H1 = [385, 300], C1 = [414, 690], H2 = [520, 552], C2 = [486, 850];
  const TONES = {
    std:   { g:['#e0e6ff', '#7f90ff', '#3f43d6', '#1a1a86'], vein:0.5, speck:0.5 },
    bright:{ g:['#ffffff', '#9fb0ff', '#4f55e4', '#22249c'], vein:0.4, speck:0.6 },
    fall:  { g:['#a3b2ff', '#5f68f0', '#2f33bc', '#151666'], vein:0.25, speck:1 },
    edge:  { g:['#dfe8ff', '#74a4ff', '#4450de', '#1e2088'], vein:0.5, speck:0.4 },
    dark:  { g:['#3d38a8', '#241f80', '#141052', '#0a0830'], vein:0.6, speck:0.2 },
    white: { g:['#ffffff', '#f3f5ff', '#cbd1ff', '#959df6'], vein:0, speck:0 },
  };
  const flowers = [
    { hub:H1, ctrl:C1, t0:3.4, bloom:8.3, turn:0, petals:[
      { a:84, L:150, W:140, tone:'dark' }, { a:131, L:330, W:214, tone:'fall' }, { a:27, L:330, W:64, tone:'edge' },
      { a:-107, L:251, W:228, tone:'std' }, { a:-43, L:112, W:36, tone:'white' } ] },
    { hub:H2, ctrl:C2, t0:5.0, bloom:9.0, turn:1.7, petals:[
      { a:103, L:320, W:235, tone:'fall' }, { a:26.6, L:328, W:100, tone:'edge' }, { a:170, L:150, W:30, tone:'white' },
      { a:-65, L:205, W:215, tone:'bright' } ] },
  ];
  for (const f of flowers) for (const p of f.petals) {
    p.veins = []; const n = 9 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) p.veins.push({ u: -1 + 2 * (i + 0.5) / n + (rnd() - 0.5) * 0.08, dark: i % 2 === 1 });
    p.specks = []; for (let i = 0; i < 280; i++) { const a = rnd() * 6.283, r = Math.sqrt(rnd()); p.specks.push({ x: Math.cos(a) * r * 0.5, y: 0.55 + Math.sin(a) * r * 0.46, r: 1.6 + rnd() * 3.4, l: rnd() }); }
  }
  const leaves = [
    { from:[397, 1026], to:[212, 566], ctrl:[330, 800], width:40, t0:3.2 },
    { from:[400, 1028], to:[296, 668], ctrl:[372, 850], width:34, t0:4.0 },
  ];
  const q = (a, c, b, u) => [(1 - u) * (1 - u) * a[0] + 2 * (1 - u) * u * c[0] + u * u * b[0], (1 - u) * (1 - u) * a[1] + 2 * (1 - u) * u * c[1] + u * u * b[1]];
  function stem(g, a, c, b, s, growing) {
    if (s <= 0) return;
    const seg = (u0, u1, alpha) => {
      if (u1 <= u0) return;
      g.globalAlpha = alpha;
      for (const [lw, col] of [[11, '#1c8a5a'], [4, '#a8f5cc']]) {
        g.lineWidth = lw; g.strokeStyle = col; g.lineCap = 'butt'; g.beginPath();
        for (let i = 0; i <= 24; i++) { const p = q(a, c, b, lerp(u0, u1, i / 24)); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }
        g.stroke();
      }
      g.globalAlpha = 1;
    };
    const tip = growing ? Math.min(s, 0.2) : 0;
    seg(0, s - tip, 1); seg(s - tip, s, 0.6);
  }
  function leaf(g, lf, grow) {
    if (grow <= 0) return;
    const N = 26, L = [], Rr = [], hw = u => lf.width / 2 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.55)), 0.9) * (0.35 + 0.65 * grow);
    const pt = u => q(lf.from, lf.ctrl, lf.to, u * grow);
    const side = k => { const out = []; for (let i = 0; i <= N; i++) { const u = i / N, p = pt(u), p2 = pt(Math.min(1, u + 0.02)), p1 = pt(Math.max(0, u - 0.02)); let nx = -(p2[1] - p1[1]), ny = p2[0] - p1[0]; const l = Math.hypot(nx, ny) || 1; out.push([p[0] + nx / l * hw(u) * k, p[1] + ny / l * hw(u) * k]); } return out; };
    const a = side(1), b = side(-1);
    g.beginPath(); a.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); for (let i = N; i >= 0; i--) g.lineTo(b[i][0], b[i][1]); g.closePath();
    const tipP = pt(1), gr = g.createLinearGradient(lf.from[0], lf.from[1], tipP[0], tipP[1]);
    gr.addColorStop(0, '#083524'); gr.addColorStop(0.6, '#125c3e'); gr.addColorStop(1, '#2f9a6c');
    g.fillStyle = gr; g.fill();
    g.strokeStyle = 'rgba(150,240,200,0.5)'; g.lineWidth = 1.5; g.stroke();
    g.lineWidth = 1.6; g.strokeStyle = 'rgba(160,245,205,0.34)';
    for (const k of [-0.62, -0.3, 0, 0.3, 0.62]) { const s = side(k); g.beginPath(); for (let i = 1; i < N; i++) i > 1 ? g.lineTo(s[i][0], s[i][1]) : g.moveTo(s[i][0], s[i][1]); g.stroke(); }
  }
  function petal(g, p, open, bud, t, i) {
    const e = ease(open), d = ((p.a + 90 + 540) % 360) - 180;
    const a = -90 + d * lerp(0.1, 1, e) + 1.6 * Math.sin(t * 1.1 + i * 1.7) * e;
    const L = p.L * bud * lerp(0.42, 1, e), Wd = p.W * bud * lerp(0.42, 1, e) * (1 + 0.035 * Math.sin(t * 0.9 + i * 2.3));
    if (L < 2) return;
    const T = TONES[p.tone];
    g.save(); g.rotate((a - 90) * RAD);
    g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(Wd * 0.9, L * 0.15, Wd * 0.75, L * 0.97, 0, L); g.bezierCurveTo(-Wd * 0.75, L * 0.97, -Wd * 0.9, L * 0.15, 0, 0); g.closePath();
    const gr = g.createRadialGradient(Wd * 0.08, L * 0.64, L * 0.03, 0, L * 0.52, L * 0.74);
    gr.addColorStop(0, T.g[0]); gr.addColorStop(0.3, T.g[1]); gr.addColorStop(0.68, T.g[2]); gr.addColorStop(1, T.g[3]);
    g.fillStyle = gr; g.fill();
    g.save(); g.clip();
    g.lineWidth = Math.max(1.2, Wd * 0.012);
    for (const v of p.veins) {
      g.strokeStyle = v.dark ? 'rgba(10,6,60,' + 0.7 * T.vein + ')' : 'rgba(225,230,255,' + 0.55 * T.vein + ')';
      g.beginPath(); g.moveTo(0, L * 0.03); g.quadraticCurveTo(v.u * Wd * 0.66, L * 0.42, v.u * Wd * 0.56, L * (0.97 - 0.36 * v.u * v.u)); g.stroke();
    }
    for (const s of p.specks) { g.fillStyle = s.l > 0.42 ? 'rgba(206,214,255,' + (0.25 + s.l * 0.6) * T.speck + ')' : 'rgba(10,6,58,' + 0.7 * T.speck + ')'; g.beginPath(); g.arc(s.x * Wd, s.y * L, s.r, 0, 7); g.fill(); }
    g.restore();
    g.strokeStyle = 'rgba(196,204,255,0.85)'; g.lineWidth = 2.4; g.stroke();
    g.restore();
  }
  return {
    kind:'iris', name:'IRIS', seed:'35E3', label:'GECE-MAVISI', w, h, selfGrow:true, digitAlpha:true, introLen:12.2, sway:false,
    draw(g, t, grow) {
      g.save();
      g.translate(B[0], B[1]); g.rotate((1.1 * Math.sin(t * 0.7) + 0.5 * Math.sin(t * 1.9 + 1)) * RAD); g.translate(-B[0], -B[1]);
      for (const lf of leaves) leaf(g, lf, ease((grow - lf.t0) / 3.6));
      const s1 = ease(grow / 4.2), s2 = ease((grow - 2.6) / 3.0);
      stem(g, B, C2, H2, s2, s2 < 1); stem(g, B, C1, H1, s1, s1 < 1);
      flowers.forEach((f, fi) => {
        const bud = ease((grow - f.t0) / 3.0), open = clamp((grow - f.bloom) / 3.1, 0, 1);
        if (bud <= 0) return;
        const hub = q(B, f.ctrl, f.hub, fi ? s2 : s1);
        lx.setTransform(1, 0, 0, 1, 0, 0); lx.clearRect(0, 0, w, h);
        lx.translate(hub[0], hub[1]); lx.scale(1 + 0.05 * Math.sin(t * 0.37 + f.turn) * ease(open), 1);
        f.petals.forEach((p, i) => petal(lx, p, open, bud, t, i + fi * 5));
        g.globalAlpha = open < 0.42 ? 0.6 : 1; g.drawImage(layer, 0, 0); g.globalAlpha = 1;
      });
      g.restore();
    },
  };
}
function cleanName(s) { return (s || 'IMAGE').replace(/\.[^.]*$/, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 14) || 'IMAGE'; }
function seedOf(s, n) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); h ^= n | 0; return ((h >>> 0) & 0xffff).toString(16).toUpperCase().padStart(4, '0'); }

function lzw(minCode, data, count) {
  const out = new Uint8Array(count), clear = 1 << minCode, eoi = clear + 1;
  const prefix = new Int16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i++) suffix[i] = i;
  let size = minCode + 1, mask = (1 << size) - 1, avail = clear + 2, old = -1, first = 0, sp = 0, bits = 0, datum = 0, i = 0, oi = 0;
  while (oi < count) {
    if (sp === 0) {
      if (bits < size) { if (i >= data.length) break; datum |= data[i++] << bits; bits += 8; continue; }
      let code = datum & mask; datum >>>= size; bits -= size;
      if (code > avail || code === eoi) break;
      if (code === clear) { size = minCode + 1; mask = (1 << size) - 1; avail = clear + 2; old = -1; continue; }
      if (old === -1) { stack[sp++] = suffix[code]; old = code; first = code; continue; }
      const inCode = code;
      if (code === avail) { stack[sp++] = first; code = old; }
      while (code > clear) { stack[sp++] = suffix[code]; code = prefix[code]; }
      first = suffix[code]; stack[sp++] = first;
      if (avail < 4096) { prefix[avail] = old; suffix[avail] = first; avail++; if ((avail & mask) === 0 && avail < 4096) { size++; mask = (1 << size) - 1; } }
      old = inCode;
    }
    out[oi++] = stack[--sp];
  }
  return out;
}
function decodeGif(buf) {
  const d = new Uint8Array(buf); let p = 13;
  const u16 = o => d[o] | d[o + 1] << 8;
  const w = u16(6), h = u16(8), gf = d[10];
  let gct = null; if (gf & 0x80) { const n = 3 << ((gf & 7) + 1); gct = d.subarray(p, p + n); p += n; }
  const frames = []; let delay = 10, disposal = 0, trans = -1;
  while (p < d.length) {
    const b = d[p++];
    if (b === 0x3B) break;
    if (b === 0x21) {
      const label = d[p++];
      if (label === 0xF9) { const pk = d[p + 1]; disposal = (pk >> 2) & 7; delay = u16(p + 2); trans = (pk & 1) ? d[p + 4] : -1; }
      while (d[p]) p += d[p] + 1; p++;
    } else if (b === 0x2C) {
      const x = u16(p), y = u16(p + 2), fw = u16(p + 4), fh = u16(p + 6), pk = d[p + 8]; p += 9;
      let ct = gct; if (pk & 0x80) { const n = 3 << ((pk & 7) + 1); ct = d.subarray(p, p + n); p += n; }
      const minCode = d[p++]; let len = 0, q0 = p; while (d[q0]) { len += d[q0]; q0 += d[q0] + 1; }
      const data = new Uint8Array(len); let o = 0; while (d[p]) { data.set(d.subarray(p + 1, p + 1 + d[p]), o); o += d[p]; p += d[p] + 1; } p++;
      if (!fw || !fh || !ct) continue;
      let idx = lzw(minCode, data, fw * fh);
      if (pk & 0x40) { const de = new Uint8Array(fw * fh); let r = 0; for (const [s0, st2] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let yy = s0; yy < fh; yy += st2) { de.set(idx.subarray(r * fw, r * fw + fw), yy * fw); r++; } idx = de; }
      const img = new ImageData(fw, fh), px = img.data;
      for (let k = 0; k < idx.length; k++) { const c = idx[k]; if (c === trans) continue; px[k * 4] = ct[c * 3]; px[k * 4 + 1] = ct[c * 3 + 1]; px[k * 4 + 2] = ct[c * 3 + 2]; px[k * 4 + 3] = 255; }
      frames.push({ x, y, w: fw, h: fh, img, delay: (delay < 2 ? 10 : delay) * 10, disposal });
      delay = 10; disposal = 0; trans = -1;
    } else break;
  }
  if (!frames.length || !w || !h) throw new Error('empty gif');
  return { w, h, frames };
}
function gifSource(gif, name, bytes) {
  const comp = document.createElement('canvas'); comp.width = gif.w; comp.height = gif.h; const cx = comp.getContext('2d', { willReadFrequently:true });
  const scratch = document.createElement('canvas'); const sx = scratch.getContext('2d');
  let total = 0; const ends = gif.frames.map(f => total += f.delay);
  let cur = -1, saved = null;
  const step = () => {
    if (cur >= 0) { const f = gif.frames[cur]; if (f.disposal === 2) cx.clearRect(f.x, f.y, f.w, f.h); else if (f.disposal === 3 && saved) cx.putImageData(saved, f.x, f.y); }
    cur++; const f = gif.frames[cur];
    saved = f.disposal === 3 ? cx.getImageData(f.x, f.y, f.w, f.h) : null;
    scratch.width = f.w; scratch.height = f.h; sx.putImageData(f.img, 0, 0); cx.drawImage(scratch, f.x, f.y);
  };
  return { kind:'gif', name:cleanName(name), seed:seedOf(name, bytes), w:gif.w, h:gif.h, animated:gif.frames.length > 1, sway:gif.frames.length < 2,
    info: gif.frames.length + ' frames', duration: total / 1000,
    draw(g, t) {
      const ms = (t * 1000) % total; let idx = 0; while (idx < ends.length - 1 && ends[idx] <= ms) idx++;
      if (idx < cur) { cx.clearRect(0, 0, gif.w, gif.h); cur = -1; saved = null; }
      while (cur < idx) step();
      g.drawImage(comp, 0, 0);
    } };
}

function findSubject(base) {
  const m = 176, w = Math.max(8, Math.round(base.w >= base.h ? m : m * base.w / base.h)), h = Math.max(8, Math.round(base.w >= base.h ? m * base.h / base.w : m)), n = w * h;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently:true });
  g.scale(w / base.w, h / base.h); base.draw(g, 0, 99);
  const d = g.getImageData(0, 0, w, h).data, edge = [];
  for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x); for (let y = 1; y < h - 1; y++) edge.push(y * w, y * w + w - 1);
  const bins = new Map(); let top = null;
  for (const i of edge) { const o = i * 4, k = (d[o] >> 5) << 6 | (d[o + 1] >> 5) << 3 | d[o + 2] >> 5; let b = bins.get(k); if (!b) bins.set(k, b = [0, 0, 0, 0]); b[0]++; b[1] += d[o]; b[2] += d[o + 1]; b[3] += d[o + 2]; if (!top || b[0] > top[0]) top = b; }
  const K = [top[1] / top[0], top[2] / top[0], top[3] / top[0]];
  const far = i => Math.hypot(d[i * 4] - K[0], d[i * 4 + 1] - K[1], d[i * 4 + 2] - K[2]) / 441.7;
  const step = (i, j) => Math.hypot(d[i * 4] - d[j * 4], d[i * 4 + 1] - d[j * 4 + 1], d[i * 4 + 2] - d[j * 4 + 2]) / 441.7;
  const bg = new Uint8Array(n), queue = new Int32Array(n); let qh = 0, qt = 0;
  for (const i of edge) if (!bg[i] && far(i) < 0.2) { bg[i] = 1; queue[qt++] = i; }
  while (qh < qt) {
    const i = queue[qh++], x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !bg[j] && step(i, j) < 0.05 && far(j) < 0.38) { bg[j] = 1; queue[qt++] = j; }
  }
  // drop specks: keep only pieces at least a tenth the size of the biggest one
  const lab = new Int32Array(n), sizes = [0]; let big = 0;
  for (let s0 = 0; s0 < n; s0++) {
    if (bg[s0] || lab[s0]) continue;
    const id = sizes.length; let cnt = 0; qh = qt = 0; queue[qt++] = s0; lab[s0] = id;
    while (qh < qt) { const i = queue[qh++], x = i % w; cnt++; for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !bg[j] && !lab[j]) { lab[j] = id; queue[qt++] = j; } }
    sizes.push(cnt); if (cnt > big) big = cnt;
  }
  const im = g.createImageData(w, h); let area = 0;
  for (let i = 0; i < n; i++) if (lab[i] && sizes[lab[i]] >= big * 0.1) { im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = im.data[i * 4 + 3] = 255; area++; }
  if (area < n * 0.03 || area > n * 0.9) return null;
  g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(im, 0, 0);
  return { can: c, part: area / n };
}
// The background with the subject painted out, so nothing of it shows from behind when the subject turns.
function emptyBackground(base, cr, sub, tw, th) {
  const mk = () => { const c = document.createElement('canvas'); c.width = tw; c.height = th; const g = c.getContext('2d', { willReadFrequently:true }); g.scale(tw / cr.w, th / cr.h); g.translate(-cr.x, -cr.y); return [c, g]; };
  const [bc, bx] = mk(), [, mx] = mk(); base.draw(bx, 0, 99); mx.drawImage(sub.can, 0, 0, base.w, base.h);
  const md = mx.getImageData(0, 0, tw, th).data, im = bx.getImageData(0, 0, tw, th), q = im.data, n = tw * th; let hole = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (md[i * 4 + 3] > 24) hole[i] = 1;
  for (let pass = 0; pass < 4; pass++) { const h2 = hole.slice(); for (let i = 0; i < n; i++) { const x = i % tw; if (!h2[i] && ((x > 0 && h2[i - 1]) || (x < tw - 1 && h2[i + 1]) || (i >= tw && h2[i - tw]) || (i < n - tw && h2[i + tw]))) hole[i] = 1; } }
  for (let y = 0; y < th; y++) for (let x = 0; x < tw;) {
    if (!hole[y * tw + x]) { x++; continue; }
    const x0 = x; while (x < tw && hole[y * tw + x]) x++;
    const L = x0 > 0 ? (y * tw + x0 - 1) * 4 : -1, R2 = x < tw ? (y * tw + x) * 4 : -1;
    for (let k = x0; k < x; k++) {
      const o = (y * tw + k) * 4;
      if (L < 0 && R2 < 0) { if (y > 0) for (let c = 0; c < 3; c++) q[o + c] = q[o - tw * 4 + c]; }
      else { const f = L < 0 ? 1 : R2 < 0 ? 0 : (k - x0 + 1) / (x - x0 + 1), a = L < 0 ? R2 : L, b = R2 < 0 ? L : R2; for (let c = 0; c < 3; c++) q[o + c] = q[a + c] * (1 - f) + q[b + c] * f; }
      q[o + 3] = 255;
    }
  }
  for (let pass = 0; pass < 8; pass++) { const src2 = q.slice(); for (let y = 1; y < th - 1; y++) for (let x = 1; x < tw - 1; x++) { const i = y * tw + x; if (!hole[i]) continue; for (let c = 0; c < 3; c++) { let v = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v += src2[(i + dy * tw + dx) * 4 + c]; q[i * 4 + c] = v / 9; } } }
  bx.setTransform(1, 0, 0, 1, 0, 0); bx.putImageData(im, 0, 0);
  return bc;
}

function textSource(text) {
  const raw = String(text).replace(/\s+/g, ' ').trim().slice(0, 40) || 'GLYPH';
  let lines = raw.split(/\s*\|\s*/).filter(Boolean);
  if (lines.length === 1 && raw.length > 9 && raw.includes(' ')) { const w = raw.split(' '), half = raw.length / 2; let a = '', i = 0; while (i < w.length - 1 && (a + w[i]).length < half) a += w[i++] + ' '; lines = [a.trim() || w[i++], w.slice(i).join(' ')].filter(Boolean); }
  lines = lines.slice(0, 3);
  const size = 280, pad = 36, lh = size * 1.02, c = document.createElement('canvas'), g = c.getContext('2d');
  const font = '800 ' + size + 'px "SF Pro Display",-apple-system,BlinkMacSystemFont,Inter,system-ui,sans-serif';
  g.font = font; const wide = Math.max(...lines.map(l => g.measureText(l).width));
  c.width = Math.ceil(wide + pad * 2); c.height = Math.ceil(lines.length * lh + pad * 2);
  g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  let hh = 0; for (let i = 0; i < raw.length; i++) hh = (hh * 31 + raw.charCodeAt(i)) % 360;
  const fill = g.createLinearGradient(0, 0, c.width * 0.3, c.height);
  fill.addColorStop(0, 'hsl(' + hh + ',95%,74%)'); fill.addColorStop(0.55, 'hsl(' + (hh + 40) % 360 + ',88%,56%)'); fill.addColorStop(1, 'hsl(' + (hh + 85) % 360 + ',80%,36%)');
  g.fillStyle = fill; lines.forEach((l, i) => g.fillText(l, c.width / 2, pad + lh * (i + 0.5)));
  // light and shade inside the letters, so the glyph texture has something to follow
  g.globalCompositeOperation = 'source-atop';
  const rnd = mulberry(hh * 97 + raw.length);
  for (let i = 0; i < 9; i++) { const x = rnd() * c.width, y = rnd() * c.height, r = size * (0.35 + rnd() * 0.6), rg = g.createRadialGradient(x, y, 0, x, y, r), lite = i % 3 !== 2; rg.addColorStop(0, lite ? 'rgba(255,255,255,.55)' : 'rgba(0,0,20,.5)'); rg.addColorStop(1, lite ? 'rgba(255,255,255,0)' : 'rgba(0,0,20,0)'); g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2); }
  g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,.14)'; for (let x = -c.height; x < c.width; x += 34) { g.beginPath(); g.moveTo(x, c.height); g.lineTo(x + c.height * 0.6, 0); g.stroke(); }
  g.globalCompositeOperation = 'source-over';
  const name = cleanName(lines.join('-'));
  return { kind:'image', key:'text', text: lines.join('|'), name: name === 'IMAGE' ? 'TEXT' : name, seed: seedOf(raw, raw.length), w: c.width, h: c.height, animated:false, sway:false, info:'text', draw(g2) { g2.drawImage(c, 0, 0); } };
}

/* ------------------------------------------------------------------ settings: the share-link encoding, validated */
// Keys a caller can never change: the readouts and the caption line stay off, the canvas stays transparent (the page shows through).
const FORCED = GLYPH_FORCED;
const ENUMS = GLYPH_ENUMS;
const RANGES = GLYPH_RANGES;
const HEX6 = /^#[0-9a-f]{6}$/i;
const settingOk = (k, v) => !FORCED.includes(k) && Object.prototype.hasOwnProperty.call(DEFAULTS, k) && typeof v === typeof DEFAULTS[k];

/* the built-in pictures by key, label and mesh arguments (iris is the one painted picture); TEMPLATES in createGlyphArt
   builds them. LazarusMUD: lifted out of createGlyphArt; keys and labels from GLYPH_TEMPLATES, mesh arguments here. */
const TEMPLATE_MESH = {
  planet: ['SATURN', '9A1F', 'RINGED-GAS'],
  jelly: ['MEDUSA', '7C02', 'DEEP-PINK', 0.014],
  helix: ['HELIX', 'DNA2', 'B-FORM'],
  knot: ['TREFOIL', '2B3C', '2-3 TORUS'],
  heart: ['HEART', 'C0DE', 'CARDIOID', 0.008],
  crystal: ['QUARTZ', '51O2', 'HEX-PRISM'],
  amphora: ['AMPHORA', '0530', 'TERRACOTTA'],
  mushroom: ['AMANITA', 'F1A6', 'FLY-AGARIC'],
};
const TEMPLATE_INFO = GLYPH_TEMPLATES.map(([key, label]) => [key, label, ...(TEMPLATE_MESH[key] ?? [])]);
/** The keys this file holds content for (see afterglyph.d.ts); LazarusMUD addition (banner-allow-list-one-module). */
export const CONTENT_KEYS = Object.freeze({ looks: Object.keys(LOOK_PRESETS), palettes: Object.keys(PALETTES), meshes: Object.keys(TEMPLATE_MESH) });

/** A settings object from the app's share-link text (base64url JSON); keeps only known keys of the same type, plus `_x` (text) and `_t` (template). */
export function parseSettings(str) {
  const out = {};
  try {
    const m = /(?:^|[#&])s=([\w-]+)/.exec(String(str));
    const b64 = (m ? m[1] : String(str)).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const o = JSON.parse(new TextDecoder().decode(bytes));
    if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
    for (const k of Object.keys(o)) if (settingOk(k, o[k])) out[k] = o[k];
    if (typeof o._x === 'string') out._x = o._x;
    if (typeof o._t === 'string') out._t = o._t;
  } catch (e) { /* a broken link just means the defaults */ }
  return out;
}

/** The share-link text for a settings object: only what differs from the defaults (and `_x` / `_t`), base64url JSON. */
export function encodeSettings(obj) {
  const o = {};
  for (const k of Object.keys(obj || {})) {
    if (k === '_x' || k === '_t') { if (typeof obj[k] === 'string') o[k] = obj[k]; }
    else if (settingOk(k, obj[k]) && k !== 'showMask' && obj[k] !== DEFAULTS[k]) o[k] = obj[k];
  }
  const bytes = new TextEncoder().encode(JSON.stringify(o));
  let bin = ''; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// a value the renderer can use for key k, or undefined
function cleanSetting(k, v) {
  if (!settingOk(k, v)) return undefined;
  if (ENUMS[k] && !ENUMS[k].includes(v)) return undefined;
  if (RANGES[k]) return clamp(v, RANGES[k][0], RANGES[k][1]);
  if ((k === 'back' || k === 'c1' || k === 'c2' || k === 'c3') && !HEX6.test(v)) return undefined;
  if (typeof v === 'number' && !Number.isFinite(v)) return undefined;
  return v;
}

/** '#rrggbb' from a computed CSS colour (rgb(), rgba(), color(srgb ...), #hex), or null. */
function cssToHex(css) {
  const s = String(css).trim().toLowerCase(), h2 = n => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  if (HEX6.test(s)) return s;
  let m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  if (m) return '#' + m[1] + m[1] + m[2] + m[2] + m[3] + m[3];
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(s);
  if (m) return '#' + h2(+m[1]) + h2(+m[2]) + h2(+m[3]);
  m = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(s);
  if (m) return '#' + h2(+m[1] * 255) + h2(+m[2] * 255) + h2(+m[3] * 255);
  return null;
}

export function createGlyphArt(canvas, options = {}) {
const gl = canvas.getContext('webgl2', { antialias:false, alpha:true, premultipliedAlpha:true, preserveDrawingBuffer:true });
if (!gl) return null;
let W0 = 1024, H0 = 1280, cols = 146, rows = 142, cellW = 7, cellH = 9, aw = 0, ah = 0;
let Pl, Pm, Cm, Cl, Ca, Cr, Cg, Cb, Jxx, Jyy, Jxy, Kxx, Kyy, Kxy, Dist, cellA, cellB, Vis;
const acan = document.createElement('canvas'); let actx = null;
const atlasCan = document.createElement('canvas');
let src = null, base = null, relief = null;
const P = Object.assign({}, DEFAULTS), PAL = Object.assign({}, PALETTES), rand = mulberry(0x4c5a);
const st = { light:false, time:0, R:0, lo:0, hi:1, levelsInit:false, bg:{ mode:'alpha', key:[0,0,0] }, revealDirty:true, crop:{ x:0, y:0, w:1, h:1 }, finalTop:0, finalBase:0,
  pulse:null, nextPulse:0, stats:null, picks:[], avg:[143,155,255], cs:{ mode:'signal' }, profile:{ l:0.5, e:0.4 } };
const VS = `#version 300 es
in vec2 aPos; uniform float uFlip; out vec2 vUv;
void main(){ vUv=aPos; gl_Position=vec4(aPos.x*2.-1., uFlip>.5 ? 1.-aPos.y*2. : aPos.y*2.-1., 0., 1.); }`;
const FS_GLYPH = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uA,uB,uAtlas; uniform vec2 uGrid;
void main(){
  vec2 g=vUv*uGrid; ivec2 c=ivec2(clamp(floor(g),vec2(0.),uGrid-1.)); vec2 f=fract(g);
  vec4 a=texelFetch(uA,c,0); float idx=floor(texelFetch(uB,c,0).r*255.+.5);
  vec2 tile=vec2(mod(idx,8.),floor(idx/8.));
  vec2 ts=vec2(8.,16.); float m=textureGrad(uAtlas,(tile+f)/ts,dFdx(g)/ts,dFdy(g)/ts).r;
  vec3 col=a.rgb*a.a*m*1.5;
  o=vec4(col,1.);
}`;
const FS_BLUR = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uT; uniform vec2 uDir;
void main(){
  vec3 c=texture(uT,vUv).rgb*.227027;
  c+=(texture(uT,vUv+uDir*1.384615).rgb+texture(uT,vUv-uDir*1.384615).rgb)*.316216;
  c+=(texture(uT,vUv+uDir*3.230769).rgb+texture(uT,vUv-uDir*3.230769).rgb)*.070270;
  o=vec4(c,1.);
}`;
const FS_COMP = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uBase,uB1,uB2,uB3,uB4; uniform float uGlow,uTime,uScan,uGrain,uFringe,uPaper,uRows,uAlpha,uCurve,uGlitch,uLight; uniform vec3 uBack;
float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
void main(){
  vec2 d=vUv-.5; float r2=dot(d,d), fr=uFringe, k=uCurve*.42;
  vec2 uv=.5+d*(1.+k*r2)/(1.+k*.25);
  if(uGlitch>0.){
    float band=floor(uv.y*26.), tt=floor(uTime*9.);
    if(h(vec2(band,tt))<uGlitch*.2){ uv.x+=(h(vec2(tt,band+3.))-.5)*.14*uGlitch; fr+=5.*uGlitch; }
  }
  float inside=step(0.,uv.x)*step(uv.x,1.)*step(0.,uv.y)*step(uv.y,1.);
  vec2 off=d*(.0005+.0018*r2)*fr+vec2(.0012,0.)*(fr-uFringe);
  vec3 base=vec3(texture(uBase,uv+off).r,texture(uBase,uv).g,texture(uBase,uv-off).b);
  vec3 b1=vec3(texture(uB1,uv+off*2.).r,texture(uB1,uv).g,texture(uB1,uv-off*2.).b);
  vec3 bl=b1*.34+texture(uB2,uv).rgb*.3+texture(uB3,uv).rgb*.24+texture(uB4,uv).rgb*.18;
  vec3 col=(base+bl*uGlow)*inside;
  col=1.-exp(-col*1.25);
  col*=(1.+uScan*.3)*(1.-uScan*.45*(.5+.5*cos(uv.y*uRows*2.0944)));
  float n=h(vUv*vec2(1387.,1931.)+fract(uTime)*7.)-.5;
  float al=1.;
  if(uPaper>.5){
    float mx=max(col.r,max(col.g,col.b)), a=clamp(mx*1.25,0.,1.);
    vec3 ink=col/max(mx,.001)*.2;
    if(uAlpha>.5){ col=ink*a; al=a; }
    else { vec3 paper=vec3(.93,.9,.84)*(1.-r2*.22)*inside; col=mix(paper,ink,a)+n*.03*uGrain; }
  } else if(uAlpha>.5 && uLight>.5){
    // LazarusMUD: a light page. Added light cannot show there, so the dark-page picture is drawn as it is (its bright strokes
    // over dim ones keep the highlights) and each letter is edged in a thin dark contour, drawn from the tight blur and the
    // strokes, which lets the bright strokes read against the light page. Owner pick 2026-12-18 (banner-light-pages-s845.md).
    float a0=clamp(max(col.r,max(col.g,col.b))*1.6,0.,1.); vec3 c0=min(col,vec3(a0));
    float mb=max(base.r,max(base.g,base.b)), mt=max(b1.r,max(b1.g,b1.b));
    float ha=clamp(max(smoothstep(.01,.08,mt)*.92,clamp(mb*4.,0.,1.)),0.,1.)*inside;
    vec3 halo=vec3(.035,.03,.06);
    al=a0+ha*(1.-a0); col=c0+halo*ha*(1.-a0);
  } else if(uAlpha>.5){
    al=clamp(max(col.r,max(col.g,col.b))*1.6,0.,1.); col=min(col,vec3(al));
  } else {
    col+=uBack*(1.-r2*1.6)*inside;
    col*=1.-r2*.55;
    col+=n*.012*uGrain;
  }
  o=vec4(max(col,0.),al);
}`;
function shader(type, s) { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; }
function program(fs) {
  const p = gl.createProgram(); gl.attachShader(p, shader(gl.VERTEX_SHADER, VS)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}
let progGlyph, progBlur, progComp, texA, texB, texAtlas, vbuf, fbBase, levels = [], halfFloat = false;
function tex(filter, wrap) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap || gl.CLAMP_TO_EDGE);
  return t;
}
function target(w, h) {
  const t = tex(gl.LINEAR);
  if (halfFloat) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  return { f, t, w, h };
}
function freeTarget(x) { if (x) { gl.deleteFramebuffer(x.f); gl.deleteTexture(x.t); } }
function initGL() {
  halfFloat = !!gl.getExtension('EXT_color_buffer_float');
  progGlyph = program(FS_GLYPH); progBlur = program(FS_BLUR); progComp = program(FS_COMP);
  vbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0, 1,0, 0,1, 0,1, 1,0, 1,1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  texAtlas = tex(gl.LINEAR_MIPMAP_LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buildAtlas(atlasCan));
  gl.generateMipmap(gl.TEXTURE_2D);
  texA = tex(gl.NEAREST); texB = tex(gl.NEAREST);
}
function pass(prog, tgt, flip) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? tgt.f : null);
  gl.viewport(0, 0, tgt ? tgt.w : canvas.width, tgt ? tgt.h : canvas.height);
  gl.useProgram(prog.p); gl.uniform1f(prog.u.uFlip, flip ? 1 : 0);
}
function bind(unit, t, loc) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc, unit); }
function setStage() {
  const f = { '4:5':[1024,1280], '1:1':[1024,1024], '9:16':[1024,1820], '16:9':[1280,720], '3:1':[1440,480] }[P.format];
  W0 = f[0]; H0 = f[1];
  cols = Math.round(P.density * W0 / 1024); cellW = W0 / cols;
  rows = Math.round(H0 / (cellW * 9 / 7)); cellH = H0 / rows;
  aw = cols * SSX; ah = rows * SSY;
  acan.width = aw; acan.height = ah; actx = acan.getContext('2d', { willReadFrequently:true });
  const np = aw * ah, nc = cols * rows, F = n => new Float32Array(n);
  Pl = F(np); Pm = F(np);
  Cm = F(nc); Cl = F(nc); Ca = F(nc); Cr = F(nc); Cg = F(nc); Cb = F(nc);
  Jxx = F(nc); Jyy = F(nc); Jxy = F(nc); Kxx = F(nc); Kyy = F(nc); Kxy = F(nc);
  Dist = F(nc); Vis = new Uint8Array(nc); cellA = new Uint8Array(nc * 4); cellB = new Uint8Array(nc * 4);
  canvas.width = W0 * P.res; canvas.height = H0 * P.res;
  gl.bindTexture(gl.TEXTURE_2D, texA); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindTexture(gl.TEXTURE_2D, texB); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  freeTarget(fbBase); levels.forEach(l => { freeTarget(l.a); freeTarget(l.b); }); levels = [];
  fbBase = target(canvas.width, canvas.height);
  let w = canvas.width, h = canvas.height;
  for (let i = 0; i < 4; i++) { w = Math.max(2, w >> 1); h = Math.max(2, h >> 1); levels.push({ a: target(w, h), b: target(w, h) }); }
  st.revealDirty = true; st.levelsInit = false;
}

let c3 = null, g3 = null, g3tried = false;
const orbit = { yaw:0, pitch:0.14, zoom:1, phase:0 };
let prog3 = null;
// the 3D context is made the first time a mesh template or a relief needs it
function ensure3() {
  if (!g3tried) { g3tried = true; c3 = document.createElement('canvas'); c3.width = 800; c3.height = 1000; g3 = c3.getContext('webgl2', { alpha:true, antialias:true, preserveDrawingBuffer:true }); }
  return g3;
}
function init3() {
  if (!ensure3() || prog3) return;
  const vs = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol; layout(location=3) in vec2 aUv;
uniform mat4 uMVP; uniform mat3 uRot; uniform float uTime,uBreath; out vec3 vN; out vec3 vCol; out vec2 vUv;
void main(){
  vec3 p=aPos+aNor*sin(uTime*1.6+aPos.y*5.)*uBreath;
  p.xz+=sin(uTime*1.1+aPos.y*3.+aPos.x*2.)*uBreath*vec2(1.,.6)*clamp(-aPos.y,0.,1.)*4.;
  vN=uRot*aNor; vCol=aCol; vUv=aUv; gl_Position=uMVP*vec4(p,1.);
}`;
  const fs = `#version 300 es
precision highp float; in vec3 vN; in vec3 vCol; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform float uUseTex;
void main(){
  vec4 c=uUseTex>.5?texture(uTex,vUv):vec4(vCol,1.); if(c.a<.5) discard;
  vec3 n=normalize(vN); if(n.z<0.) n=-n;
  float d=max(dot(n,normalize(vec3(.45,.55,.7))),0.), rim=pow(1.-n.z,2.5);
  o=vec4(c.rgb*(.3+.8*d)+c.rgb*rim*.45+vec3(pow(d,28.)*.22),1.);
}`;
  const sh = (type, s) => { const x = g3.createShader(type); g3.shaderSource(x, s); g3.compileShader(x); if (!g3.getShaderParameter(x, g3.COMPILE_STATUS)) throw new Error(g3.getShaderInfoLog(x)); return x; };
  const p = g3.createProgram(); g3.attachShader(p, sh(g3.VERTEX_SHADER, vs)); g3.attachShader(p, sh(g3.FRAGMENT_SHADER, fs)); g3.linkProgram(p);
  if (!g3.getProgramParameter(p, g3.LINK_STATUS)) throw new Error(g3.getProgramInfoLog(p));
  prog3 = { p, u: {} };
  for (const n of ['uMVP', 'uRot', 'uTime', 'uBreath', 'uTex', 'uUseTex']) prog3.u[n] = g3.getUniformLocation(p, n);
  g3.enable(g3.DEPTH_TEST);
}
function upload3(obj) {
  const M = obj.mesh, vao = g3.createVertexArray(); g3.bindVertexArray(vao);
  const vb = g3.createBuffer(); g3.bindBuffer(g3.ARRAY_BUFFER, vb); g3.bufferData(g3.ARRAY_BUFFER, M.v instanceof Float32Array ? M.v : new Float32Array(M.v), g3.STATIC_DRAW);
  const ib = g3.createBuffer(); g3.bindBuffer(g3.ELEMENT_ARRAY_BUFFER, ib); g3.bufferData(g3.ELEMENT_ARRAY_BUFFER, M.i instanceof Uint32Array ? M.i : new Uint32Array(M.i), g3.STATIC_DRAW);
  [[0, 3, 0], [1, 3, 12], [2, 3, 24], [3, 2, 36]].forEach(([loc, n, off]) => { g3.enableVertexAttribArray(loc); g3.vertexAttribPointer(loc, n, g3.FLOAT, false, 44, off); });
  obj.gpu = { vao, vb, ib, n: M.i.length }; obj.mesh = null;
}
function free3(obj) { if (obj && obj.gpu) { g3.deleteVertexArray(obj.gpu.vao); g3.deleteBuffer(obj.gpu.vb); g3.deleteBuffer(obj.gpu.ib); if (obj.tex) g3.deleteTexture(obj.tex); obj.gpu = null; } }
function render3(obj, t) {
  init3(); if (!obj.gpu) upload3(obj);
  const yaw = orbit.yaw + (obj.spinFull ? orbit.phase * 0.5 : 0.62 * Math.sin(orbit.phase * 0.55)), pitch = orbit.pitch;
  const c = Math.cos(yaw), s = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch);
  const R = [[c, 0, s], [sx * s, cx, -sx * c], [-cx * s, sx, cx * c]];
  const f = 1 / Math.tan(14 * RAD), near = 0.5, far = 20, A = (far + near) / (near - far), B = 2 * far * near / (near - far), dist = 4.5 * MESH_ROOM / orbit.zoom;
  const mvp = new Float32Array(16);
  for (let j = 0; j < 3; j++) { mvp[j * 4] = f / 0.8 * R[0][j]; mvp[j * 4 + 1] = f * R[1][j]; mvp[j * 4 + 2] = A * R[2][j]; mvp[j * 4 + 3] = -R[2][j]; }
  mvp[14] = -A * dist + B; mvp[15] = dist;
  g3.viewport(0, 0, c3.width, c3.height); g3.clearColor(0, 0, 0, 0); g3.clear(g3.COLOR_BUFFER_BIT | g3.DEPTH_BUFFER_BIT);
  g3.useProgram(prog3.p);
  g3.uniformMatrix4fv(prog3.u.uMVP, false, mvp);
  g3.uniformMatrix3fv(prog3.u.uRot, false, new Float32Array([R[0][0], R[1][0], R[2][0], R[0][1], R[1][1], R[2][1], R[0][2], R[1][2], R[2][2]]));
  g3.uniform1f(prog3.u.uTime, t); g3.uniform1f(prog3.u.uBreath, obj.breath || 0); g3.uniform1f(prog3.u.uUseTex, obj.tex ? 1 : 0);
  if (obj.tex) { g3.activeTexture(g3.TEXTURE0); g3.bindTexture(g3.TEXTURE_2D, obj.tex); g3.uniform1i(prog3.u.uTex, 0); }
  g3.bindVertexArray(obj.gpu.vao); g3.drawElements(g3.TRIANGLES, obj.gpu.n, g3.UNSIGNED_INT, 0);
  obj.yawNow = yaw;
}

/* mesh building */
function meshSource(key, name, seed, label, breath) {
  return { kind:'mesh', key, name, seed, label, w:800, h:1000, animated:true, sway:false, spinFull:true, breath:breath || 0, info:'3D template',
    draw(g, t) { if (!this.gpu && !this.mesh) { this.mesh = { v: [], i: [] }; MESHES[key](this.mesh); } render3(this, t); g.drawImage(c3, 0, 0); } };
}

/* any picture as a rounded relief: thickness from the distance to the outline, detail from brightness */
function maskAlpha(r, g, b, a, bg) {
  if (bg.mode !== 'key') return a;
  const dist = Math.hypot(r - bg.key[0], g - bg.key[1], b - bg.key[2]) / 441.7, t0 = P.tol * 0.55, t1 = P.tol * 1.45;
  return a * (dist <= t0 ? 0 : dist >= t1 ? 1 : (dist - t0) / (t1 - t0));
}
// Finds the subject of a picture that has no plain background: everything reachable from the frame edge
// through smoothly changing colour is background (so gradients count), whatever is left is the subject.
function reliefSource(base, info) {
  const cr = info.crop, asp = cr.w / cr.h, tw = Math.max(16, Math.round(asp >= 1 ? 384 : 384 * asp)) & ~1, th = Math.max(16, Math.round(asp >= 1 ? 384 / asp : 384)) & ~1;
  const tc = document.createElement('canvas'); tc.width = tw; tc.height = th; const tx = tc.getContext('2d', { willReadFrequently:true });
  const paint = (t, grow) => {
    tx.setTransform(1, 0, 0, 1, 0, 0); tx.clearRect(0, 0, tw, th); tx.scale(tw / cr.w, th / cr.h); tx.translate(-cr.x, -cr.y); base.draw(tx, t, grow);
    if (info.bg.mode === 'key') { const im = tx.getImageData(0, 0, tw, th), d = im.data; for (let o = 0; o < d.length; o += 4) d[o + 3] = maskAlpha(d[o], d[o + 1], d[o + 2], d[o + 3], info.bg); tx.putImageData(im, 0, 0); }
    if (sub) { tx.globalCompositeOperation = 'destination-in'; tx.drawImage(sub.can, 0, 0, base.w, base.h); tx.globalCompositeOperation = 'source-over'; }
  };
  const sub = info.sub, back = sub ? emptyBackground(base, cr, sub, tw, th) : null;
  paint(0, 99);
  const d = tx.getImageData(0, 0, tw, th).data, gw = tw >> 1, gh = th >> 1, n = gw * gh, full = info.bg.mode === 'none' && !sub;
  const inside = new Uint8Array(n), lum = new Float32Array(n), D = new Float32Array(n);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    let a = 0, l = 0; for (let k = 0; k < 4; k++) { const o = ((j * 2 + (k >> 1)) * tw + i * 2 + (k & 1)) * 4; a += d[o + 3]; l += 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2]; }
    inside[j * gw + i] = a > 510 ? 1 : 0; lum[j * gw + i] = l / 1020;
  }
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const c = j * gw + i; if (!inside[c]) { D[c] = 0; continue; } D[c] = Math.min(i > 0 ? D[c - 1] + 1 : 1, j > 0 ? D[c - gw] + 1 : 1, i > 0 && j > 0 ? D[c - gw - 1] + 1.414 : 1, i < gw - 1 && j > 0 ? D[c - gw + 1] + 1.414 : 1); }
  for (let j = gh - 1; j >= 0; j--) for (let i = gw - 1; i >= 0; i--) { const c = j * gw + i; if (!inside[c]) continue; D[c] = Math.min(D[c], i < gw - 1 ? D[c + 1] + 1 : 1, j < gh - 1 ? D[c + gw] + 1 : 1, i < gw - 1 && j < gh - 1 ? D[c + gw + 1] + 1.414 : 1, i > 0 && j < gh - 1 ? D[c + gw - 1] + 1.414 : 1); }
  const rr = (full ? 0.07 : 0.2) * Math.min(gw, gh), thick = full ? 0.07 : 0.19, det = full ? 0.1 : 0.06;
  let H = new Float32Array(n), T = new Float32Array(n);
  const blur = (src2, dst) => { for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { let s = 0, k = 0; for (let y = Math.max(0, j - 1); y <= Math.min(gh - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(gw - 1, i + 1); x++) { s += src2[y * gw + x]; k++; } dst[j * gw + i] = s / k; } };
  blur(lum, T); blur(T, lum); blur(lum, T);
  for (let c = 0; c < n; c++) { const q = 1 - Math.min(D[c] / rr, 1); H[c] = inside[c] ? thick * Math.sqrt(1 - q * q) + (T[c] - 0.5) * det * Math.min(1, D[c] / 4) : 0; }
  blur(H, T); blur(T, H);
  const kk = Math.min(0.895 / asp, 1.12), ax = kk * asp, ay = kk,   // the picture fills up to 95% of a 4:5 view, with room to turn
  dx = 2 * ax / (gw - 1), dy = 2 * ay / (gh - 1);
  const v = new Float32Array(n * 2 * 11), idx = [];
  for (let side = 0; side < 2; side++) for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const c = j * gw + i, o = (side * n + c) * 11, sg = side ? -1 : 1;
    const hx = (H[j * gw + Math.min(gw - 1, i + 1)] - H[j * gw + Math.max(0, i - 1)]) / (2 * dx), hy = (H[Math.max(0, j - 1) * gw + i] - H[Math.min(gh - 1, j + 1) * gw + i]) / (2 * dy), l = Math.hypot(hx, hy, 1);
    v[o] = -ax + i * dx; v[o + 1] = ay - j * dy; v[o + 2] = sg * H[c]; v[o + 3] = -hx / l; v[o + 4] = -hy / l; v[o + 5] = sg / l; v[o + 9] = (i + 0.5) / gw; v[o + 10] = (j + 0.5) / gh;
  }
  for (let side = 0; side < 2; side++) for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
    const c = j * gw + i; if (!(inside[c] | inside[c + 1] | inside[c + gw] | inside[c + gw + 1])) continue;
    const a = side * n + c; idx.push(a, a + 1, a + gw, a + 1, a + gw + 1, a + gw);
  }
  init3();
  const tex = g3.createTexture(); g3.bindTexture(g3.TEXTURE_2D, tex);
  for (const [k, val] of [[g3.TEXTURE_MIN_FILTER, g3.LINEAR], [g3.TEXTURE_MAG_FILTER, g3.LINEAR], [g3.TEXTURE_WRAP_S, g3.CLAMP_TO_EDGE], [g3.TEXTURE_WRAP_T, g3.CLAMP_TO_EDGE]]) g3.texParameteri(g3.TEXTURE_2D, k, val);
  g3.texImage2D(g3.TEXTURE_2D, 0, g3.RGBA, g3.RGBA, g3.UNSIGNED_BYTE, tc);
  const live = base.animated || base.kind === 'iris';
  return { kind:'mesh', relief:true, name:base.name, seed:base.seed, label:base.label, w:800, h:1000, animated:true, sway:false, spinFull:false, breath:0,
    selfGrow:base.selfGrow, introLen:base.introLen, info:base.info, mesh:{ v, i: new Uint32Array(idx) }, tex,
    draw(g, t, grow) {
      if (live && t > 0) { paint(t, grow); g3.bindTexture(g3.TEXTURE_2D, tex); g3.texImage2D(g3.TEXTURE_2D, 0, g3.RGBA, g3.RGBA, g3.UNSIGNED_BYTE, tc); }
      render3(this, t);
      if (back) { const k = 500 / Math.tan(14 * RAD) / (4.5 * MESH_ROOM) * orbit.zoom; g.drawImage(back, 400 - ax * k, 500 - ay * k, ax * k * 2, ay * k * 2); }
      g.drawImage(c3, 0, 0);
    } };
}
const TEMPLATES = TEMPLATE_INFO.map(([key, label, ...mesh]) => [key, label, () => (mesh.length ? meshSource(key, ...mesh) : irisSource())]);

function analyzeSource(src) {
  const n = 96, c = document.createElement('canvas'); c.width = n; c.height = n; const g = c.getContext('2d', { willReadFrequently:true });
  g.scale(n / src.w, n / src.h); src.draw(g, 0, 99);
  const d = g.getImageData(0, 0, n, n).data;
  let clear = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 245) clear++;
  let sr = 0, sg = 0, sb = 0, cnt = 0; const border = [];
  for (let i = 0; i < n; i++) for (const [x, y] of [[i, 0], [i, n - 1], [0, i], [n - 1, i]]) { const o = (y * n + x) * 4; border.push(o); sr += d[o]; sg += d[o + 1]; sb += d[o + 2]; cnt++; }
  sr /= cnt; sg /= cnt; sb /= cnt; let dev = 0;
  for (const o of border) dev += Math.abs(d[o] - sr) + Math.abs(d[o + 1] - sg) + Math.abs(d[o + 2] - sb);
  dev /= cnt * 3;
  let ar = 0, ag = 0, ab = 0, an = 0;
  for (let i = 0; i < d.length; i += 4) { const wgt = d[i + 3] / 255 * (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) + 8); ar += d[i] * wgt; ag += d[i + 1] * wgt; ab += d[i + 2] * wgt; an += wgt; }
  const out = { avg: [143, 155, 255], bg: { mode:'alpha', key:[0, 0, 0] }, crop: { x: 0, y: 0, w: src.w, h: src.h } };
  if (an > 0) { const m = Math.max(ar, ag, ab) / an || 1; out.avg = [ar / an / m * 255, ag / an / m * 255, ab / an / m * 255]; }
  if (src.kind === 'mesh') return out;
  const auto = clear > n * n * 0.02 ? { mode:'alpha', key:[0, 0, 0] } : dev < 14 ? { mode:'key', key:[sr, sg, sb] } : { mode:'none', key:[0, 0, 0] };
  out.bg = P.bg === 'auto' ? auto : P.bg === 'none' ? { mode:'none', key:[0, 0, 0] } : P.bg === 'dark' ? { mode:'key', key:[0, 0, 0] } : { mode:'key', key:[255, 255, 255] };
  if (src.kind === 'iris' || out.bg.mode === 'none') return out;
  let x0 = n, y0 = n, x1 = -1, y1 = -1;
  const scan = () => {
    const q = g.getImageData(0, 0, n, n).data, k = out.bg.key;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const o = (y * n + x) * 4; let on;
      if (out.bg.mode === 'alpha') on = q[o + 3] > 40;
      else on = q[o + 3] > 40 && Math.hypot(q[o] - k[0], q[o + 1] - k[1], q[o + 2] - k[2]) / 441.7 > P.tol;
      if (on) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  };
  scan();
  if (src.animated && src.duration) for (let i = 1; i < 6; i++) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, n, n); g.scale(n / src.w, n / src.h); src.draw(g, src.duration * i / 6, 99); scan(); }
  if (x1 < 0) return out;
  const pad = 1.5, k2 = src.w / n, k3 = src.h / n;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(n, x1 + 1 + pad); y1 = Math.min(n, y1 + 1 + pad);
  out.crop = { x: x0 * k2, y: y0 * k3, w: (x1 - x0) * k2, h: (y1 - y0) * k3 };
  return out;
}

function camZoom(t) {
  if (!P.camera) return 1;
  if (t < st.R) return 0.6;
  const tt = (t - st.R) % 46;
  for (let i = 1; i < CAM_KEYS.length; i++) if (tt <= CAM_KEYS[i][0]) { const a = CAM_KEYS[i - 1], b = CAM_KEYS[i]; return lerp(a[1], b[1], ease((tt - a[0]) / (b[0] - a[0]))); }
  return 0.6;
}
function drawSource(t, grow, zoom, still) {
  actx.setTransform(1, 0, 0, 1, 0, 0); actx.clearRect(0, 0, aw, ah);
  const full = st.bg.mode === 'none';
  const cr = st.crop;
  // everything is fitted inside the frame, never cropped: whole pictures are contained, a 3D object is rendered with spare room around it
  let fit = full ? Math.min(W0 / src.w, H0 / src.h) : Math.min(W0 * 0.9 / cr.w, H0 * 0.9 / cr.h) * (src.kind === 'mesh' ? 0.95 / 0.9 * MESH_ROOM : src.kind === 'iris' ? 0.95 / 0.9 : 1);
  let z = zoom, oy = (zoom - 0.6) / 0.4 * 0.04 * H0 - 0.02 * H0;
  if (full) { z = 0.8 + (zoom - 0.6) / 0.4 * 0.17; oy = 0; }
  if (!P.camera) oy = 0;
  actx.scale(aw / W0, ah / H0);
  actx.translate(W0 / 2, H0 / 2 + oy); actx.scale(z, z);
  if (src.sway && !still) { const py = full ? 0 : cr.h * fit * 0.48; actx.translate(0, py); actx.rotate((0.7 * Math.sin(t * 0.7) + 0.3 * Math.sin(t * 1.9 + 1)) * RAD); actx.translate(0, -py); const br = 1 + 0.006 * Math.sin(t * 0.5); actx.scale(br, br); }
  actx.scale(fit, fit); actx.translate(-(cr.x + cr.w / 2), -(cr.y + cr.h / 2));
  actx.imageSmoothingQuality = 'high';
  src.draw(actx, t, grow);
  if (P.mirror !== 'off') {
    const hw = aw >> 1, hh = ah >> 1, cv = actx.canvas;
    actx.setTransform(1, 0, 0, 1, 0, 0); actx.clearRect(hw, 0, aw - hw, ah);
    actx.setTransform(-1, 0, 0, 1, hw * 2, 0); actx.drawImage(cv, 0, 0, hw, ah, 0, 0, hw, ah);
    if (P.mirror === 'four') { actx.setTransform(1, 0, 0, 1, 0, 0); actx.clearRect(0, hh, aw, ah - hh); actx.setTransform(1, 0, 0, -1, 0, hh * 2); actx.drawImage(cv, 0, 0, aw, hh, 0, 0, aw, hh); }
    actx.setTransform(1, 0, 0, 1, 0, 0);
  }
}

function measure() {
  const d = actx.getImageData(0, 0, aw, ah).data, bg = st.bg, mode = bg.mode, kr = bg.key[0], kg = bg.key[1], kb = bg.key[2];
  const t0 = P.tol * 0.55, t1 = P.tol * 1.45, inv = P.invert, n = aw * ah;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const r = d[o], g = d[o + 1], b = d[o + 2], a = d[o + 3] / 255;
    let m;
    if (mode === 'alpha') m = a < 0.06 ? 0 : a > 0.3 ? 1 : (a - 0.06) / 0.24;
    else if (mode === 'key') { const dr = r - kr, dg = g - kg, db = b - kb; const dist = Math.sqrt(dr * dr + dg * dg + db * db) / 441.7; m = dist <= t0 ? 0 : dist >= t1 ? 1 : (dist - t0) / (t1 - t0); m *= a; }
    else m = a;
    let l = (0.299 * r + 0.587 * g + 0.114 * b) / 255; if (inv) l = 1 - l;
    Pl[i] = l; Pm[i] = m;
  }
  const N = SSX * SSY;
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    let sm = 0, sl = 0, sr = 0, sg = 0, sb = 0, sa = 0, xx = 0, yy = 0, xy = 0;
    for (let sy = 0; sy < SSY; sy++) {
      const py = cy * SSY + sy, yu = py > 0 ? -aw : 0, yd = py < ah - 1 ? aw : 0;
      for (let sx = 0; sx < SSX; sx++) {
        const px = cx * SSX + sx, i = py * aw + px, o = i * 4, m = Pm[i];
        if (m > 0) {
          sm += m; sl += Pl[i] * m; sr += d[o] * m; sg += d[o + 1] * m; sb += d[o + 2] * m; sa += d[o + 3] * m;
          const xl = px > 0 ? -1 : 0, xr = px < aw - 1 ? 1 : 0;
          const gx = (Pl[i + xr] - Pl[i + xl]) * Pm[i + xr] * Pm[i + xl], gy = (Pl[i + yd] - Pl[i + yu]) * Pm[i + yd] * Pm[i + yu];
          xx += gx * gx; yy += gy * gy; xy += gx * gy;
        }
      }
    }
    const c = cy * cols + cx;
    Cm[c] = sm / N;
    if (sm > 0) { Cl[c] = sl / sm; Cr[c] = sr / sm; Cg[c] = sg / sm; Cb[c] = sb / sm; Ca[c] = sa / sm / 255; } else { Cl[c] = 0; Cr[c] = Cg[c] = Cb[c] = 0; Ca[c] = 0; }
    Jxx[c] = xx / N; Jyy[c] = yy / N; Jxy[c] = xy / N;
  }
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    let a = 0, b = 0, e = 0;
    for (let dy = -1; dy <= 1; dy++) { const y = cy + dy; if (y < 0 || y >= rows) continue; for (let dx = -1; dx <= 1; dx++) { const x = cx + dx; if (x < 0 || x >= cols) continue; const k = y * cols + x, wgt = dx || dy ? 0.5 : 1; a += Jxx[k] * wgt; b += Jyy[k] * wgt; e += Jxy[k] * wgt; } }
    const c = cy * cols + cx; Kxx[c] = a / 5; Kyy[c] = b / 5; Kxy[c] = e / 5;
  }
}

function computeReveal() {
  st.revealDirty = false;
  drawSource(0, 99, P.intro && P.camera ? 0.6 : 1, true); measure();
  const nc = cols * rows; let top = rows, base = -1, seedX = 0, seedN = 0;
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) if (Cm[cy * cols + cx] >= 0.3) { if (cy < top) top = cy; if (cy > base) { base = cy; seedX = 0; seedN = 0; } if (cy === base) { seedX += cx; seedN++; } }
  if (base < 0) { top = 0; base = rows - 1; }
  st.finalTop = top; st.finalBase = base;
  { let l = 0, e = 0, k = 0; for (let c = 0; c < nc; c++) if (Cm[c] >= 0.3) { l += Cl[c]; e += Math.min(1, Math.sqrt(Kxx[c] + Kyy[c]) * 9); k++; } st.profile = k ? { l: l / k, e: e / k } : { l: 0.5, e: 0.4 }; }
  if (src.selfGrow) { Dist.fill(0); return; }
  Dist.fill(-1);
  let queue = new Int32Array(nc), qh = 0, qt = 0, maxD = 1;
  const sx = seedN ? Math.round(seedX / seedN) : cols >> 1;
  let seed = base * cols + sx; if (Cm[seed] < 0.3) for (let cx = 0; cx < cols; cx++) if (Cm[base * cols + cx] >= 0.3) { seed = base * cols + cx; break; }
  Dist[seed] = 0; queue[qt++] = seed;
  const flood = inside => {
    while (qh < qt) {
      const c = queue[qh++], cx = c % cols, cy = (c / cols) | 0, dd = Dist[c];
      for (let k = 0; k < 8; k++) {
        const dx = [1, -1, 0, 0, 1, 1, -1, -1][k], dy = [0, 0, 1, -1, 1, -1, 1, -1][k], x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
        const o = y * cols + x; if (Dist[o] >= 0 || (inside && Cm[o] < 0.3)) continue;
        Dist[o] = dd + (k < 4 ? 1 : 1.4) * (dy ? 1.25 : 1); queue[qt++] = o; if (inside && Dist[o] > maxD) maxD = Dist[o];
      }
    }
  };
  flood(true);
  qh = 0; flood(false);
  for (let c = 0; c < nc; c++) { if (Cm[c] >= 0.3 && Dist[c] > maxD) maxD = Dist[c]; }
  for (let c = 0; c < nc; c++) Dist[c] = Dist[c] < 0 ? 1 : Dist[c] / maxD;
  const sty = P.introStyle;
  if (sty !== 'grow') {
    const hgt = Math.max(1, base - top), cym = (top + base) / 2;
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
      const v = sty === 'scan' ? (cy - top) / hgt : sty === 'type' ? ((cy - top) * cols + cx) / ((hgt + 1) * cols) : sty === 'centre' ? Math.hypot((cx - cols / 2) / cols * 2, (cy - cym) / hgt * 2) / 1.42 : hash(cx, cy, 5);
      Dist[cy * cols + cx] = clamp(v, 0, 1);
    }
  }
}

function compose(t) {
  const nc = cols * rows, pal = PAL[P.palette], revealing = P.intro && t < st.R && !src.selfGrow;
  const p = revealing ? (t / st.R) * 1.14 : 9, band = 0.11;
  // levels from the visible subject
  const hist = new Uint32Array(64); let cnt = 0;
  for (let c = 0; c < nc; c++) if (Cm[c] >= 0.3) { hist[Math.min(63, (Cl[c] * 64) | 0)]++; cnt++; }
  let lo = 0, hi = 1;
  if (cnt > 20) { let acc = 0, i = 0; for (; i < 64; i++) { acc += hist[i]; if (acc >= cnt * 0.04) break; } lo = i / 64; acc = 0; for (i = 63; i >= 0; i--) { acc += hist[i]; if (acc >= cnt * 0.03) break; } hi = (i + 1) / 64; }
  let flat = false; if (hi - lo < 0.1) { flat = true; }
  if (!st.levelsInit) { st.lo = lo; st.hi = hi; st.levelsInit = cnt > 20; } else { st.lo = lerp(st.lo, lo, 0.06); st.hi = lerp(st.hi, hi, 0.06); }
  lo = st.lo; hi = Math.max(st.hi, lo + 0.1);
  const tickA = Math.floor(t * 7), tickD = Math.floor(t * 11);
  const rb = P.rainbow, hueBase = (P.hue + t * P.drift * 40) * RAD, hueOn = rb > 0 || P.hue !== 0 || P.drift !== 0, hC = Math.cos(hueBase), hS = Math.sin(hueBase);
  const pulse = st.pulse && t - st.pulse.t0 < 2.2 ? st.pulse : null, pr = pulse ? (t - pulse.t0) * 62 : 0;
  let sm = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, top = rows, topX = 0, topN = 0, base = -1, baseX = 0, baseN = 0, minX = cols, maxX = 0, maxL = 0, coh = 0, enSum = 0, lSum = 0;
  const picks = st.picks; picks.length = 0; let seen = 0;
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    const c = cy * cols + cx, o = c * 4, m = Cm[c];
    let glyph = 0, I = 0, stroke = false; Vis[c] = 0;
    if (m >= 0.3) {
      let vis = 1, digit = false;
      if (revealing) { const dd = p - Dist[c]; if (dd <= 0) vis = 0; else { vis = Math.min(1, dd / 0.025); digit = dd < band; } }
      if (src.digitAlpha && m > 0.96 && Ca[c] < 0.8) digit = true;
      if (vis > 0) {
        Vis[c] = 1;
        let L = flat ? 0.7 : clamp((Cl[c] - lo) / (hi - lo), 0, 1); L = Math.pow(clamp((L - 0.5) * P.contrast + 0.5, 0, 1), 0.85);
        if (pulse) { const dx = (cx - pulse.cx), dy = (cy - pulse.cy) * 1.28, w = 1 - Math.abs(Math.sqrt(dx * dx + dy * dy) - pr) / 7; if (w > 0) L = Math.min(1, L + w * 0.45 * (1 - (t - pulse.t0) / 2.2)); }
        const a = Kxx[c], b = Kyy[c], e = Kxy[c], tr = a + b, df = a - b;
        const en = Math.min(1, Math.sqrt(tr) * 9), ch = tr > 1e-7 ? Math.sqrt(df * df + 4 * e * e) / tr : 0;
        const hs = hash(cx, cy, 7), hv = hash(cx, cy, hs < 0.2 * P.shimmer ? Math.floor(t * 7 * Math.max(1, P.shimmer)) + 11 : 11), es = en * P.strokes, CS = st.cs;
        if (digit) { glyph = G.D0 + ((hash(cx, cy, tickD + ((hs * 5) | 0)) * 10) | 0); I = 0.32 + 0.68 * L; }
        else {
          const q = (Math.round((0.5 * Math.atan2(2 * e, df) + Math.PI / 2) / (Math.PI / 4)) % 4 + 4) % 4;
          if (CS.mode === 'lines') { if (L > 0.07 || es > 0.3) { glyph = L > 0.6 ? DIR_BOLD[q] : DIR_THIN[q]; I = 0.2 + 0.8 * L; stroke = true; } }
          else if (es > 0.5 && ch > 0.42) { glyph = L > 0.72 && (q === 0 || q === 2) ? (q ? G.BARV : G.BARH) : DIR_BOLD[q]; I = 0.38 + 0.62 * L; stroke = true; }
          else if (es > 0.2 && ch > 0.45 && L < 0.8) { glyph = (q === 0 && L > 0.42) ? G.EQ : (q === 2 && L > 0.42) ? G.VV : DIR_THIN[q]; I = 0.13 + 0.7 * L; stroke = true; }
          else if (CS.mode === 'signal') { const Lr = L + (hv - 0.5) * 0.14; let k = 0; while (k < 7 && Lr >= RAMP_AT[k]) k++; const R = RAMPS[k]; glyph = R[(hv * 977 % 1 * R.length) | 0]; I = 0.1 + 0.9 * Math.pow(L, 1.35); }
          else if (CS.mode === 'random') { if (L > 0.06) { glyph = CS.ramp[(hv * 977 % 1 * CS.ramp.length) | 0]; I = 0.12 + 0.88 * L; } }
          else { const Lr = clamp(L + (hv - 0.5) * 0.06, 0, 0.9999); glyph = CS.ramp[(Lr * CS.ramp.length) | 0]; I = Math.min(1, 0.42 + 0.78 * L); }
          coh += ch; enSum += en; lSum += L;
          if (P.showMask) { glyph = G.BLOCK; I = 0.7; }
        }
        let hot = 0;
        if (P.rain > 0 && !digit) {
          const head = (t * (7 + 11 * hash(cx, 3, 91)) + hash(cx, 5, 17) * rows * 1.7) % (rows * 1.7), dd = head - cy, tr = dd >= 0 && dd < 16 ? 1 - dd / 16 : 0;
          I *= lerp(1, 0.2 + 1.5 * tr, P.rain);
          if (dd >= 0 && dd < 1.3) { hot = P.rain; glyph = G.D0 + ((hash(cx, cy, tickD) * 10) | 0); I = Math.max(I, 0.95 * P.rain); }
        }
        I *= vis;
        let r = Cr[c], g = Cg[c], bb = Cb[c];
        if (pal) { const u = L * 2, A = pal.rampRGB[u < 1 ? 0 : 1], B2 = pal.rampRGB[u < 1 ? 1 : 2], f = u < 1 ? u : u - 1; r = lerp(A[0], B2[0], f); g = lerp(A[1], B2[1], f); bb = lerp(A[2], B2[2], f); if (stroke && L < 0.6) { r = lerp(r, pal.accentRGB[0], 0.7); g = lerp(g, pal.accentRGB[1], 0.7); bb = lerp(bb, pal.accentRGB[2], 0.7); } }
        else {
          const mx = Math.max(r, g, bb, 1), k = 255 / mx; r *= k; g *= k; bb *= k;
          const gray = 0.299 * r + 0.587 * g + 0.114 * bb; r = clamp(gray + (r - gray) * P.sat, 0, 255); g = clamp(gray + (g - gray) * P.sat, 0, 255); bb = clamp(gray + (bb - gray) * P.sat, 0, 255);
          const wv = clamp((L - 0.78) / 0.22, 0, 1) * 0.55; r = lerp(r, 255, wv); g = lerp(g, 255, wv); bb = lerp(bb, 255, wv);
        }
        if (hueOn) {
          let cs = hC, sn = hS; if (rb) { const ang = hueBase + rb * (cx / cols + cy / rows) * 3.1416; cs = Math.cos(ang); sn = Math.sin(ang); }
          const r0 = r, g0 = g, b0 = bb;
          r = clamp(r0 * (0.299 + 0.701 * cs + 0.168 * sn) + g0 * (0.587 - 0.587 * cs + 0.330 * sn) + b0 * (0.114 - 0.114 * cs - 0.497 * sn), 0, 255);
          g = clamp(r0 * (0.299 - 0.299 * cs - 0.328 * sn) + g0 * (0.587 + 0.413 * cs + 0.035 * sn) + b0 * (0.114 - 0.114 * cs + 0.292 * sn), 0, 255);
          bb = clamp(r0 * (0.299 - 0.300 * cs + 1.250 * sn) + g0 * (0.587 - 0.588 * cs - 1.050 * sn) + b0 * (0.114 + 0.886 * cs - 0.203 * sn), 0, 255);
        }
        if (hot) { r = lerp(r, 255, 0.8 * hot); g = lerp(g, 255, 0.8 * hot); bb = lerp(bb, 255, 0.8 * hot); }
        cellA[o] = r; cellA[o + 1] = g; cellA[o + 2] = bb; cellA[o + 3] = clamp(I, 0, 1) * 255; cellB[o] = glyph;
        sm++; sx += cx; sy += cy; sxx += cx * cx; syy += cy * cy; sxy += cx * cy;
        if (cy < top) { top = cy; topX = 0; topN = 0; } if (cy === top) { topX += cx; topN++; }
        if (cy > base) { base = cy; baseX = 0; baseN = 0; } if (cy === base) { baseX += cx; baseN++; }
        if (cx < minX) minX = cx; if (cx > maxX) maxX = cx; if (L > maxL) maxL = L;
        if (!digit && (L > 0.72 || en > 0.5)) { seen++; if (picks.length < 40) picks.push(c); else if (hash(cx, cy, tickA) < 40 / seen) picks[(hash(cy, cx, tickA + 3) * 40) | 0] = c; }
        continue;
      }
    }
    cellA[o + 3] = 0; cellB[o] = 0;
  }
  // thin outline just outside the subject
  if (P.outline && !P.showMask) for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    const c = cy * cols + cx; if (Vis[c]) continue;
    const L1 = cx > 0 ? c - 1 : c, R1 = cx < cols - 1 ? c + 1 : c, U1 = cy > 0 ? c - cols : c, D1 = cy < rows - 1 ? c + cols : c;
    let nb = -1; if (Vis[L1]) nb = L1; else if (Vis[R1]) nb = R1; else if (Vis[U1]) nb = U1; else if (Vis[D1]) nb = D1;
    if (nb < 0) continue;
    const gx = Cm[R1] * Vis[R1] - Cm[L1] * Vis[L1] + 0.5 * ((Vis[R1] ? 1 : 0) - (Vis[L1] ? 1 : 0)), gy = Cm[D1] * Vis[D1] - Cm[U1] * Vis[U1] + 0.5 * ((Vis[D1] ? 1 : 0) - (Vis[U1] ? 1 : 0));
    let dxn = 0, dyn = 0;
    for (let k = 0; k < 4; k++) { const x = cx + [1, 1, -1, -1][k], y = cy + [1, -1, 1, -1][k]; if (x >= 0 && y >= 0 && x < cols && y < rows && Vis[y * cols + x]) { dxn += [1, 1, -1, -1][k] * 0.5; dyn += [1, -1, 1, -1][k] * 0.5; } }
    const q = (Math.round((Math.atan2(gy + dyn, gx + dxn) + Math.PI / 2) / (Math.PI / 4)) % 4 + 4) % 4;
    const o = c * 4, n = nb * 4;
    cellA[o] = cellA[n]; cellA[o + 1] = cellA[n + 1]; cellA[o + 2] = cellA[n + 2]; cellA[o + 3] = 62; cellB[o] = DIR_THIN[q];
  }
  const S = st.stats = { n: sm };
  if (sm > 0) {
    S.cx = sx / sm; S.cy = sy / sm; S.top = top; S.topX = topX / topN; S.base = base; S.baseX = baseX / baseN; S.minX = minX; S.maxX = maxX; S.maxL = maxL; S.coh = coh / sm; S.meanL = lSum / sm;
    const mxx = (sxx / sm - S.cx * S.cx) * cellW * cellW, myy = (syy / sm - S.cy * S.cy) * cellH * cellH, mxy = (sxy / sm - S.cx * S.cy) * cellW * cellH;
    let th = 0.5 * Math.atan2(2 * mxy, mxx - myy) / RAD; if (th < 0) th += 180; S.theta = 180 - th;
  }
}

function setCharset() {
  const k = P.charset;
  if (k === 'signal' || k === 'lines') st.cs = { mode: k };
  else if (SET_SLOTS[k]) st.cs = { mode: k === 'blocks' || k === 'dots' ? 'ramp' : 'random', ramp: SET_SLOTS[k] };
  else {
    const chars = [...new Set([...(k === 'custom' ? P.custom : SET_TEXT[k])])].filter(ch => ch !== ' ').slice(0, 64);
    const g = atlasCan.getContext('2d', { willReadFrequently:true }), found = [];
    chars.forEach((ch, i) => {
      const slot = 64 + i, x = (slot % 8) * TW, y = Math.floor(slot / 8) * TH;
      g.fillStyle = '#000'; g.fillRect(x, y, TW, TH); g.save(); g.beginPath(); g.rect(x, y, TW, TH); g.clip();
      g.fillStyle = '#fff'; g.font = '600 29px ui-monospace,"SF Mono",Menlo,Consolas,"Geist Mono",monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, x + TW / 2, y + TH / 2 + 1); g.restore();
      const d = g.getImageData(x, y, TW, TH).data; let ink = 0; for (let o = 0; o < d.length; o += 4) ink += d[o];
      found.push([slot, ink]);
    });
    found.sort((a, b) => a[1] - b[1]);
    st.cs = { mode:'ramp', ramp: [0].concat(found.filter(f => f[1] > 0).map(f => f[0])) };
    if (st.cs.ramp.length < 2) st.cs = { mode:'signal' };
    gl.bindTexture(gl.TEXTURE_2D, texAtlas); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCan); gl.generateMipmap(gl.TEXTURE_2D);
  }
}

/* ------------------------------------------------------------------ frame */
// the glyph brightness ripple that used to start from the tracker: now from a random bright cell, every 9-16 s
function updatePulse(t) {
  const S = st.stats;
  if (t < st.R + 3 || !S || !(S.n > 0) || t < st.nextPulse || !st.picks.length) return;
  st.nextPulse = t + 9 + rand() * 7;
  const c = st.picks[(rand() * st.picks.length) | 0];
  st.pulse = { t0: t, cx: c % cols, cy: (c / cols) | 0 };
}
function advance(dt) {
  st.time += dt; const t = st.time;
  if (P.spin) orbit.phase += dt;
  if (st.revealDirty) computeReveal();
  drawSource(t, P.intro ? t : 99, camZoom(t), false);
  measure(); compose(t); updatePulse(t);
}
function render() {
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.bindTexture(gl.TEXTURE_2D, texA); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, cellA);
  gl.bindTexture(gl.TEXTURE_2D, texB); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, cellB);
  pass(progGlyph, fbBase, false);
  bind(0, texA, progGlyph.u.uA); bind(1, texB, progGlyph.u.uB); bind(2, texAtlas, progGlyph.u.uAtlas);
  gl.uniform2f(progGlyph.u.uGrid, cols, rows); gl.drawArrays(gl.TRIANGLES, 0, 6);
  let prev = fbBase;
  for (const l of levels) {
    pass(progBlur, l.b, false); bind(0, prev.t, progBlur.u.uT); gl.uniform2f(progBlur.u.uDir, 1 / l.a.w, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
    pass(progBlur, l.a, false); bind(0, l.b.t, progBlur.u.uT); gl.uniform2f(progBlur.u.uDir, 0, 1 / l.a.h); gl.drawArrays(gl.TRIANGLES, 0, 6);
    prev = l.a;
  }
  pass(progComp, null, true);
  bind(0, fbBase.t, progComp.u.uBase); bind(1, levels[0].a.t, progComp.u.uB1); bind(2, levels[1].a.t, progComp.u.uB2); bind(3, levels[2].a.t, progComp.u.uB3); bind(4, levels[3].a.t, progComp.u.uB4);
  gl.uniform1f(progComp.u.uGlow, P.glow); gl.uniform1f(progComp.u.uTime, st.time); gl.uniform1f(progComp.u.uScan, P.scan); gl.uniform1f(progComp.u.uGrain, P.grain); gl.uniform1f(progComp.u.uFringe, P.fringe); gl.uniform1f(progComp.u.uPaper, P.paper ? 1 : 0); gl.uniform1f(progComp.u.uRows, H0 / 3); gl.uniform1f(progComp.u.uAlpha, P.alpha ? 1 : 0); gl.uniform1f(progComp.u.uLight, st.light ? 1 : 0); gl.uniform1f(progComp.u.uCurve, P.curve); gl.uniform1f(progComp.u.uGlitch, P.glitch); { const bk = hex(P.back); gl.uniform3f(progComp.u.uBack, bk[0] / 255 * 0.9, bk[1] / 255 * 0.9, bk[2] / 255 * 0.9); } gl.drawArrays(gl.TRIANGLES, 0, 6);
}
function restart() {
  st.time = 0; st.R = P.intro ? (src.introLen || 8) : 0; st.pulse = null; st.nextPulse = st.R + 8; st.levelsInit = false; st.revealDirty = true;
}
function applySource(fresh) {
  const info = analyzeSource(base); st.avg = info.avg;
  if (relief) { free3(relief); relief = null; }
  const whole = { mode:'alpha', key:[0, 0, 0] };
  const want3 = base.kind !== 'mesh' && P.three && ensure3();
  info.sub = want3 && P.lift && info.bg.mode === 'none' ? findSubject(base) : null;
  if (info.sub) orbit.pitch = 0;
  if (want3) { src = relief = reliefSource(base, info); st.bg = whole; st.crop = { x: 0, y: 0, w: src.w, h: src.h }; }
  else { src = base; st.bg = base.kind === 'mesh' ? whole : info.bg; st.crop = info.crop; }
  st.revealDirty = true; st.levelsInit = false;
  if (fresh) restart();
}
function setSource(s) {
  if (base && base !== s) free3(base);
  base = s; orbit.yaw = 0; orbit.pitch = 0.14; orbit.zoom = 1; orbit.phase = 0;
  applySource(true);
}

/* ------------------------------------------------------------------ public handle */
let alive = true, running = false, raf = 0, last = 0;
function loop(now) {
  if (!running) return;
  raf = requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now;
  advance(dt * P.speed); render();
}
function applyLook(key) {
  const look = LOOKS.find(l => l[0] === key); if (!look) return false;
  Object.assign(P, LOOK_BASE, look[2], { back: P.back }); P.look = key; // a look never recolours the backdrop
  return true;
}
// sets the keys that pass the allow-list; returns whether each kind of key changed
function takeSettings(obj) {
  const hit = new Set();
  if (!obj || typeof obj !== 'object') return hit;
  if (typeof obj.look === 'string' && applyLook(obj.look)) hit.add('look');
  for (const k of Object.keys(obj)) {
    if (k === 'look') continue;
    const v = cleanSetting(k, obj[k]);
    if (v !== undefined) { P[k] = v; hit.add(k); }
  }
  return hit;
}
function setCustomPalette() {
  PAL.custom = { ramp:[P.c1, P.c2, P.c3], rampRGB:[hex(P.c1), hex(P.c2), hex(P.c3)], accent:P.c3, accentRGB:hex(P.c3), label:'CUSTOM' };
}
function refresh(hit) {
  if (hit.has('look') || hit.has('charset') || hit.has('custom')) setCharset();
  if (hit.has('look') || ['palette', 'c1', 'c2', 'c3'].some(k => hit.has(k))) setCustomPalette();
  if (['density', 'format', 'res'].some(k => hit.has(k))) setStage();
  if (['bg', 'tol', 'three', 'lift'].some(k => hit.has(k))) applySource(false);
  if (['invert', 'contrast', 'mirror', 'look'].some(k => hit.has(k))) st.levelsInit = false;
  if (hit.has('camera') || hit.has('mirror') || hit.has('look')) st.revealDirty = true;
  if (hit.has('intro') || hit.has('introStyle')) restart();
}
function fresh(s) { if (alive) setSource(s); }
function release() {
  alive = false; running = false; cancelAnimationFrame(raf);
  try {
    if (base) free3(base);
    if (relief) free3(relief);
    for (const x of [texA, texB, texAtlas]) if (x) gl.deleteTexture(x);
    freeTarget(fbBase); levels.forEach(l => { freeTarget(l.a); freeTarget(l.b); }); levels = []; fbBase = null;
    for (const p of [progGlyph, progBlur, progComp]) if (p) gl.deleteProgram(p.p);
    if (vbuf) gl.deleteBuffer(vbuf);
    const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    if (g3) { const l3 = g3.getExtension('WEBGL_lose_context'); if (l3) l3.loseContext(); }
  } catch (e) { /* the context may already be gone */ }
  acan.width = acan.height = atlasCan.width = atlasCan.height = 0;
  if (c3) c3.width = c3.height = 0;
}

try {
  const given = options.settings || {};
  takeSettings(given);
  if (typeof options.back === 'string') { const b = cssToHex(options.back); if (b) P.back = b; }
  initGL(); setCustomPalette(); setCharset(); setStage();
  const text = typeof options.text === 'string' ? options.text : typeof given._x === 'string' ? given._x : null;
  const tpl = TEMPLATES.find(x => x[0] === (options.template || given._t));
  if (text !== null) setSource(textSource(text));
  else if (tpl && (tpl[0] === 'iris' || ensure3())) setSource(tpl[2]());
  else setSource(irisSource());
} catch (e) {
  release();
  return null;
}

return {
  /** Starts (or resumes) the animation loop. */
  start() { if (!alive || running) return; running = true; last = performance.now(); raf = requestAnimationFrame(loop); },
  /** Pauses the loop; the last frame stays on the canvas. */
  stop() { running = false; cancelAnimationFrame(raf); },
  /** The backdrop behind the glyphs, any CSS colour that computes to rgb(); applied on the next frame. */
  setBack(css) { const b = cssToHex(css); if (b && alive) P.back = b; },
  /** LazarusMUD: the page behind is light, so each letter gets a thin dark outline; applied on the next frame. */
  setLight(on) { st.light = !!on; },
  /** Changes allow-listed settings (see parseSettings) live; `look` applies a look preset first. */
  setParams(partial) { if (alive) refresh(takeSettings(partial)); },
  setText(text) { fresh(textSource(text)); },
  /** A still picture: an loaded <img> or an ImageBitmap. */
  setImage(source) {
    const w = source && (source.naturalWidth || source.width), h = source && (source.naturalHeight || source.height);
    if (!w || !h) return;
    fresh({ kind:'image', name:'IMAGE', seed:seedOf('image', w * h), w, h, animated:false, sway:true, info:'image', draw(g) { g.drawImage(source, 0, 0); } });
  },
  /** A picture file as a Blob: a GIF (animated, decoded here) or any image the browser reads. */
  async setFile(blob) {
    const head = new Uint8Array(await blob.slice(0, 6).arrayBuffer());
    const isGif = head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46;
    const name = blob.name || 'image';
    if (isGif) { fresh(gifSource(decodeGif(await blob.arrayBuffer()), name, blob.size)); return; }
    const bmp = await createImageBitmap(blob);
    fresh({ kind:'image', name:cleanName(name), seed:seedOf(name, blob.size), w:bmp.width, h:bmp.height, animated:false, sway:true, info:'image', draw(g) { g.drawImage(bmp, 0, 0); } });
  },
  /** A built-in template (iris, planet, jelly, helix, knot, heart, crystal, amphora, mushroom); false when unknown or without a 3D context. */
  setTemplate(key) {
    const t = TEMPLATES.find(x => x[0] === key);
    if (!alive || !t || (key !== 'iris' && !ensure3())) return false;
    setSource(t[2]()); return true;
  },
  /** Plays from the start to `seconds` in 1/30 s steps, then draws one frame (poster frames, tests). */
  renderAt(seconds) {
    if (!alive) return;
    restart(); orbit.phase = 0;
    const n = Math.min(900, Math.max(0, Math.round(seconds * 30)));
    for (let i = 0; i < n; i++) advance(1 / 30 * P.speed);
    advance(0.0001); render();
  },
  /** The current frame as a PNG. */
  snapshot() {
    return new Promise((ok, no) => {
      if (!alive) { no(new Error('destroyed')); return; }
      render(); canvas.toBlob(b => b ? ok(b) : no(new Error('snapshot failed')), 'image/png');
    });
  },
  /** Stops the loop and frees the GL contexts, textures and canvases. Safe to call twice. */
  destroy() { if (alive) release(); },
};
}
