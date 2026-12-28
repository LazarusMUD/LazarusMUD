/**
 * SYS-platform-beta/sysop-banner-animated-effects (owner s630, candidate page picks B-E, H-K; the lightning pair was dropped):
 * an effect drawn over an animated banner's letters. The banner's GL canvas is drawn again onto a second, 2D canvas in front
 * of it; every effect is painted and then cut with `destination-in` against a hard-edged letter mask made from the GL
 * canvas's own alpha (alpha pushed to 0 or 255, so the soft glow round the glyphs is not part of it), so nothing paints outside
 * a glyph pixel. The spotlight draws only the letters (source-in), so it never needs the cut.
 *
 * Free of React and of browser globals: `runBannerEffect` takes the page hooks (BannerEnv gating, `FxHost` clock, random,
 * frame timer, canvas maker) so a node test drives it with fakes. Ambient effects run at 24-30 fps; the spotlight at display
 * rate in short bursts. Colours come from the skin's CSS custom properties `--fx1` / `--fx2`. Client branding (ADR-0021).
 */
import type { BannerEnv } from "./glyphBanner.js";

/** The effect names and their check live in `@lazarus/automation/model/brand/bannerEffects` (SYS-platform-beta/pkg-automation). */
export { checkEffectName, EFFECT_NAMES, type EffectName } from "@lazarus/automation/model/brand/bannerEffects";

export const FX_W = 960;
export const FX_H = 320;


type Kind = "spot" | "glow" | "fire" | "stars";
export interface EffectSpec { kind: Kind; bold: boolean }

/** `none` and anything unknown (an older or newer server) = null: no effect, no second canvas. */
export function parseEffect(name: unknown): EffectSpec | null {
  switch (name) {
    case "spotlight-soft": return { kind: "spot", bold: false };
    case "spotlight-bold": return { kind: "spot", bold: true };
    case "backlight-glow": return { kind: "glow", bold: false };
    case "backlight-two": return { kind: "glow", bold: true };
    case "flames-low": return { kind: "fire", bold: false };
    case "flames-tall": return { kind: "fire", bold: true };
    case "stars-glints": return { kind: "stars", bold: false };
    case "stars-night": return { kind: "stars", bold: true };
    default: return null;
  }
}


/** Owner s861 pick (banner-light-still-and-spotlight, "Gold band"): on a light page the spotlight's band is warm gold, since
 *  the dark pages' cream band is nearly the page's own colour there. Dark pages keep the cream band. */
export const SPOT_GOLD: RGB = [236, 172, 48];

/** Minimum frame gap in ms for the ambient effects (about 30, 30 and 24 fps); bursts run at display rate. */
export const FRAME_GAP: Readonly<Partial<Record<Kind, number>>> = { glow: 33, fire: 33, stars: 41 };

type RGB = [number, number, number];
/** `#rgb` / `#rrggbb` to numbers; anything else is white. */
export function hexRgb(c: string): RGB {
  let s = c.trim();
  if (s[0] !== "#") return [255, 255, 255];
  if (s.length === 4) s = "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  if (s.length !== 7) return [255, 255, 255];
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
}
const rgba = (a: RGB, al: number): string => `rgba(${a[0]},${a[1]},${a[2]},${al})`;
const ease = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/** The mask's alpha rule: under 70 is out, over 140 is in, the band between ramps (so the soft glow is not in the mask). */
export const maskAlpha = (a: number): number => (a < 70 ? 0 : a > 140 ? 255 : ((a - 70) * 255) / 70);

export interface Box { x0: number; x1: number; y0: number; y1: number }
/**
 * Turns the GL canvas's pixels into the letter mask in place (white, alpha 0 or 255), and returns the letters' bounding box
 * and a sparse list of fully lit points (every 4th pixel each way; x, y pairs) where glints may land.
 */
export function buildMask(data: Uint8ClampedArray, w: number, h: number): { bb: Box | null; lit: number[] } {
  const lit: number[] = [];
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = maskAlpha(data[i + 3]!);
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = a;
      if (a > 0) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (a === 255 && (x & 3) === 0 && (y & 3) === 0) lit.push(x, y);
      }
    }
  }
  return { bb: x1 < 0 ? null : { x0, x1: x1 + 1, y0, y1: y1 + 1 }, lit };
}

/** What a canvas needs to be for the effects (a fake in a test). */
export interface FxCanvas { width: number; height: number; getContext(kind: "2d", opts?: unknown): FxCtx | null }
export type FxCtx = CanvasRenderingContext2D;

/** The page hooks beyond BannerEnv's gating. */
export interface FxHost {
  now(): number;
  random(): number;
  raf(cb: (t: number) => void): number;
  caf(id: number): void;
  makeCanvas(w: number, h: number): FxCanvas;
  /** A CSS custom property's value on an element ("" when unset). */
  css(el: Element, name: string): string;
}

export const browserFx: FxHost = {
  now: () => performance.now(),
  random: () => Math.random(),
  raf: (cb) => requestAnimationFrame(cb),
  caf: (id) => cancelAnimationFrame(id),
  makeCanvas: (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c as unknown as FxCanvas; },
  css: (el, name) => getComputedStyle(el).getPropertyValue(name),
};

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number }
interface Glint { x: number; y: number; t: number; life: number; r: number; hue: boolean }
interface Star { x: number; y: number; r: number; sp: number; ph: number; big: boolean; hue: boolean }

/** One running effect: `step(now)` paints one frame onto the front canvas. */
export interface Effect { step(now: number): void; clear(): void }

export function createEffect(spec: EffectSpec, gl: FxCanvas, front: FxCanvas, host: FxHost, frontEl: Element | null, isLight: () => boolean = () => false): Effect {
  const W = FX_W, H = FX_H, bold = spec.bold;
  const f = front.getContext("2d") as FxCtx;
  const rnd = (a: number, b: number): number => a + host.random() * (b - a);
  const t0 = host.now();
  let mask: FxCanvas | null = null;
  let maskCtx: FxCtx | null = null;
  let maskAt = -1e9;
  let bb: Box | null = null;
  let lit: number[] = [];
  let last = 0;
  let acc = 0;
  let nextAt = 0;
  let ev: { t: number } | null = null;
  let parts: Particle[] = [];
  let glints: Glint[] = [];
  let stars: Star[] | null = null;
  let shoot: { t: number; x: number; y: number } | null = null;
  let flame: FxCanvas | null = null;
  let col: { a: RGB; b: RGB; at: number } | null = null;

  /* The skin's two accent colours; re-read about once a second, so a skin change shows. */
  const colours = (now: number): { a: RGB; b: RGB } => {
    if (!col || now - col.at > 1000) {
      const read = (n: string, fb: RGB): RGB => (frontEl ? (host.css(frontEl, n).trim() ? hexRgb(host.css(frontEl, n)) : fb) : fb);
      col = { a: read("--fx1", [255, 255, 255]), b: read("--fx2", [255, 255, 255]), at: now };
    }
    return col;
  };

  /* The letter mask, refreshed every 150 ms while the intro plays and every 700 ms after. */
  const updateMask = (now: number): void => {
    if (now - maskAt < (now - t0 < 9000 ? 150 : 700)) return;
    maskAt = now;
    if (!mask) { mask = host.makeCanvas(W, H); maskCtx = mask.getContext("2d", { willReadFrequently: true }); }
    const g = maskCtx;
    if (!g) return;
    g.clearRect(0, 0, W, H);
    g.drawImage(gl as unknown as CanvasImageSource, 0, 0, W, H);
    const im = g.getImageData(0, 0, W, H);
    const built = buildMask(im.data, W, H);
    g.putImageData(im, 0, 0);
    bb = built.bb;
    lit = built.lit;
  };
  const cut = (): void => {
    if (!mask) return;
    f.globalCompositeOperation = "destination-in";
    f.drawImage(mask as unknown as CanvasImageSource, 0, 0);
    f.globalCompositeOperation = "source-over";
  };
  const blob = (x: number, y: number, r: number, c: RGB, al: number): void => {
    const g = f.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(c, al));
    g.addColorStop(1, rgba(c, 0));
    f.fillStyle = g;
    f.fillRect(x - r, y - r, r * 2, r * 2);
  };

  /* B, C: the letters drawn again through a moving band of light (bursts of about 2 s every 6-10 s) */
  const spot = (now: number): void => {
    const dur = bold ? 2000 : 1800;
    if (!ev) {
      if (!nextAt) nextAt = now + rnd(1200, 2200);
      if (now < nextAt) return;
      ev = { t: now };
      nextAt = 0;
    }
    const p = (now - ev.t) / dur;
    if (p >= 1) { ev = null; nextAt = now + (bold ? rnd(6000, 9000) : rnd(7000, 10000)); f.clearRect(0, 0, W, H); return; }
    const x = -0.3 + 1.6 * ease(p), bw = bold ? 0.3 : 0.2;
    f.globalCompositeOperation = "source-over";
    f.clearRect(0, 0, W, H);
    f.drawImage(gl as unknown as CanvasImageSource, 0, 0, W, H);
    f.globalCompositeOperation = "source-in";
    const cx = x * W, half = bw * W;
    const gr = f.createLinearGradient(cx - half, 0, cx + half, H * 0.5);
    gr.addColorStop(0, "rgba(255,255,255,0)");
    gr.addColorStop(0.5, isLight() ? rgba(SPOT_GOLD, bold ? 1 : 0.9) : rgba([255, 250, 235], bold ? 0.98 : 0.8));
    gr.addColorStop(1, "rgba(255,255,255,0)");
    f.fillStyle = gr;
    f.fillRect(0, 0, W, H);
    f.globalCompositeOperation = "source-over";
  };

  /* D, E: light moving through the letters */
  const glow = (now: number): void => {
    const c = colours(now), t = now / 1000;
    f.clearRect(0, 0, W, H);
    if (!bb) return;
    const w = bb.x1 - bb.x0, cy = (bb.y0 + bb.y1) / 2, r = (bb.y1 - bb.y0) * (bold ? 1.5 : 1.3);
    if (bold) {
      f.fillStyle = rgba(c.a, 0.1 + 0.05 * Math.sin(t * 1.3));
      f.fillRect(0, 0, W, H);
      blob(bb.x0 + w * (0.5 + 0.5 * Math.sin(t * 0.55)), cy, r, c.a, 0.85 + 0.15 * Math.sin(t * 1.9));
      blob(bb.x0 + w * (0.5 - 0.5 * Math.sin(t * 0.43 + 1.2)), cy, r, c.b, 0.8 + 0.2 * Math.sin(t * 1.5 + 2));
    } else {
      blob(bb.x0 + w * (0.5 + 0.5 * Math.sin(t * 0.4)), cy, r, c.a, 0.55 + 0.2 * Math.sin(t * 1.1));
    }
    cut();
  };

  /* H, I: flames rising inside the letters from their base, with embers */
  const flameSprite = (): FxCanvas => {
    if (flame) return flame;
    flame = host.makeCanvas(1, 64);
    const g = flame.getContext("2d");
    if (g) {
      const gr = g.createLinearGradient(0, 0, 0, 64);
      gr.addColorStop(0, "rgba(200,30,10,0)");
      gr.addColorStop(0.12, "rgba(235,50,10,0.85)");
      gr.addColorStop(0.5, "rgba(255,120,20,1)");
      gr.addColorStop(0.85, "rgba(255,200,70,1)");
      gr.addColorStop(1, "rgba(255,250,220,1)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 1, 64);
    }
    return flame;
  };
  const fire = (now: number, dt: number): void => {
    const t = now / 1000;
    f.clearRect(0, 0, W, H);
    if (!bb) return;
    const lh = bb.y1 - bb.y0, base = bold ? 0.5 : 0.2, amp = bold ? 0.5 : 0.25, cw = 5, spr = flameSprite();
    f.globalAlpha = 0.92;
    for (let x = bb.x0; x < bb.x1; x += cw) {
      const n = 0.5 + 0.5 * (Math.sin(x * 0.045 + t * 6) * 0.45 + Math.sin(x * 0.13 - t * 9.5) * 0.35 + Math.sin(x * 0.31 + t * 15) * 0.2);
      const h = lh * (base + amp * n * n);
      f.drawImage(spr as unknown as CanvasImageSource, 0, 0, 1, 64, x, bb.y1 - h, cw + 1, h + 2);
    }
    f.globalAlpha = 1;
    acc += (bold ? 40 : 14) * dt;
    while (acc >= 1) {
      acc -= 1;
      parts.push({ x: rnd(bb.x0, bb.x1), y: bb.y1 - lh * 0.1, vx: rnd(-8, 8), vy: -lh * rnd(bold ? 0.5 : 0.3, bold ? 1.1 : 0.6), life: 0, max: rnd(0.6, 1.2) });
    }
    f.globalCompositeOperation = "lighter";
    const keep: Particle[] = [];
    for (const p of parts) {
      p.life += dt;
      if (p.life > p.max) continue;
      const k = p.life / p.max;
      p.x += (p.vx + Math.sin(now / 130 + p.y * 0.2) * 14) * dt;
      p.y += p.vy * dt;
      blob(p.x, p.y, lh * 0.035 * (1 - 0.6 * k) * 2.5, [255, 200, 90], (1 - k) * 0.9);
      keep.push(p);
    }
    parts = keep;
    f.globalCompositeOperation = "source-over";
    cut();
  };

  /* J, K: glints, or a night sky with a shooting star */
  const sparkle = (x: number, y: number, r: number, a: number, c: RGB): void => {
    f.fillStyle = rgba(c, a);
    f.beginPath(); f.moveTo(x, y - r); f.quadraticCurveTo(x, y, x + r * 0.2, y); f.quadraticCurveTo(x, y, x, y + r); f.quadraticCurveTo(x, y, x - r * 0.2, y); f.quadraticCurveTo(x, y, x, y - r); f.fill();
    f.beginPath(); f.moveTo(x - r * 0.7, y); f.quadraticCurveTo(x, y, x, y - r * 0.2); f.quadraticCurveTo(x, y, x + r * 0.7, y); f.quadraticCurveTo(x, y, x, y + r * 0.2); f.quadraticCurveTo(x, y, x - r * 0.7, y); f.fill();
    blob(x, y, r * 0.5, c, a * 0.7);
  };
  const starsFx = (now: number, dt: number): void => {
    const c = colours(now), t = now / 1000;
    f.clearRect(0, 0, W, H);
    if (!bb) return;
    if (!bold) {
      acc += 5 * dt;
      while (acc >= 1 && lit.length) {
        acc -= 1;
        const k = Math.floor(host.random() * (lit.length / 2)) * 2;
        glints.push({ x: lit[k]!, y: lit[k + 1]!, t: now, life: rnd(600, 1100), r: rnd(0.07, 0.13) * H, hue: host.random() < 0.3 });
      }
      glints = glints.filter((g) => (now - g.t) / g.life < 1);
      for (const g of glints) {
        const s = Math.sin(Math.PI * ((now - g.t) / g.life));
        sparkle(g.x, g.y, g.r * (0.4 + 0.6 * s), s, g.hue ? c.a : [255, 255, 255]);
      }
    } else {
      if (!stars) {
        stars = [];
        for (let j = 0; j < 90; j++) stars.push({ x: rnd(0, 1), y: rnd(0, 1), r: rnd(0.8, 2.2), sp: rnd(0.8, 2.6), ph: rnd(0, 6.3), big: j < 14, hue: host.random() < 0.3 });
      }
      f.fillStyle = "rgba(8,14,48,0.6)";
      f.fillRect(0, 0, W, H);
      const bw = bb.x1 - bb.x0, bh = bb.y1 - bb.y0;
      for (const s of stars) {
        let tw = 0.5 + 0.5 * Math.sin(t * s.sp + s.ph);
        tw *= tw;
        const cc: RGB = s.hue ? c.a : [255, 255, 255], x = bb.x0 + s.x * bw, y = bb.y0 + s.y * bh;
        if (s.big) sparkle(x, y, bh * 0.12 * (0.5 + 0.5 * tw), 0.3 + 0.7 * tw, cc);
        else { f.fillStyle = rgba(cc, 0.25 + 0.75 * tw); f.beginPath(); f.arc(x, y, s.r * (H / 240) * (0.7 + 0.5 * tw), 0, 6.3); f.fill(); }
      }
      if (!shoot && now > (nextAt || (nextAt = now + rnd(2500, 5000)))) { shoot = { t: now, x: bb.x1 - bw * rnd(0, 0.3), y: bb.y0 + bh * rnd(0, 0.3) }; nextAt = 0; }
      if (shoot) {
        const q = (now - shoot.t) / 900;
        if (q >= 1) { shoot = null; nextAt = now + rnd(5500, 9000); }
        else {
          const hx = shoot.x - q * bw * 0.6, hy = shoot.y + q * bh * 0.7, tl = bw * 0.14, ty = tl * 0.6;
          const gr = f.createLinearGradient(hx, hy, hx + tl, hy - ty);
          gr.addColorStop(0, `rgba(255,255,255,${1 - q * 0.5})`);
          gr.addColorStop(1, "rgba(255,255,255,0)");
          f.strokeStyle = gr; f.lineWidth = 4; f.lineCap = "round";
          f.beginPath(); f.moveTo(hx, hy); f.lineTo(hx + tl, hy - ty); f.stroke();
        }
      }
    }
    cut();
  };

  return {
    step(now) {
      const gap = FRAME_GAP[spec.kind];
      if (gap && now - last < gap - 2) return;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.033;
      last = now;
      if (spec.kind !== "spot") updateMask(now);
      if (spec.kind === "spot") spot(now);
      else if (spec.kind === "glow") glow(now);
      else if (spec.kind === "fire") fire(now, dt);
      else starsFx(now, dt);
    },
    clear() {
      f.clearRect(0, 0, W, H);
      ev = null; parts = []; glints = []; shoot = null;
    },
  };
}

/**
 * Runs an effect on `front` over `gl` (the banner's GL canvas) while the banner is on screen and the tab is visible: one
 * frame timer, started and stopped by the same gates as the renderer. Returns the cleanup. `none` or an unknown name does no
 * work at all (the caller does not even make the second canvas).
 */
export function runBannerEffect(
  gl: HTMLCanvasElement,
  front: HTMLCanvasElement,
  name: string,
  env: BannerEnv,
  host: FxHost = browserFx,
): () => void {
  const spec = parseEffect(name);
  if (!spec) return () => {};
  front.width = FX_W;
  front.height = FX_H;
  let light = false;
  const fx = createEffect(spec, gl as unknown as FxCanvas, front as unknown as FxCanvas, host, front, () => light);
  let inView = true;
  let timer = 0;
  let disposed = false;
  const active = (): boolean => inView && !env.docHidden() && !disposed;
  const frame = (t: number): void => {
    timer = 0;
    if (!active()) return;
    fx.step(t);
    timer = host.raf(frame);
  };
  const sync = (): void => {
    if (active()) { if (!timer) timer = host.raf(frame); }
    else if (timer) { host.caf(timer); timer = 0; }
  };
  const offs = [env.onVisibility(sync), env.onInView(gl, (v) => { inView = v; sync(); }), env.onLight(gl, (v) => { light = v; })];
  sync();
  return () => {
    disposed = true;
    if (timer) host.caf(timer);
    timer = 0;
    for (const off of offs) off();
    fx.clear();
  };
}
