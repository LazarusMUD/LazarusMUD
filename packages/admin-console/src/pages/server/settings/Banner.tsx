// Server › Settings › General: System name and Banner (old System tab; SYS-platform-beta/sysop-system-name,
// sysop-banner, sysop-banner-ansi, sysop-banner-animated-console). The animated preview is the client's own renderer,
// bundled into this page (SYS-platform-beta/banner-allow-list-one-module), so it is the picture players see; it loads and
// runs only while its section is open. Its styles and pictures come from @lazarus/protocol/glyphAllowList.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, cli, cliAs, errText } from "../../../lib/api";
import { isBool, isNum, isStr, nul, opt, optNul, parsedAs, replyError, shape, type Guard } from "../../../lib/reply";
import { useLoad } from "../../../app/useLoad";
import { Button, Card, ErrorLine, Field, Select, TextInput, toast, type HelpEntry } from "../../../kit";
import { effectLayerOn, reducedMotionNow, startPreviewEffect } from "./bannerPreviewEffect";
import { GLYPH_LOOKS, GLYPH_TEMPLATES } from "@lazarus/protocol/glyphAllowList";
import "../../../styles/server.css";

export const help = {
  systemName: {
    guide: "system-name",
    what: <>
      <p>The system name is what you call your server. Players see it in the browser tab, at the top of the game screen and in the welcome line when they connect.</p>
      <p>A change shows on the sign-in page within a minute, and players already in the game see it the next time they load the page.</p>
    </>,
    blank: <p>Players see the LazarusMUD name and logo.</p>,
  },
  banner: {
    guide: "banner",
    what: <>
      <p>The banner is your server's picture. Players see it on the sign-in page and the character list, in place of the LazarusMUD logo.</p>
      <p>Use a PNG, JPG, WebP, or GIF image, at most 1 MB and 1440 by 480 pixels. The game shrinks a big banner to fit and never stretches or crops it.</p>
      <p>You can also use ANSI art: a .ANS file, as drawn in PabloDraw or Moebius, at most 80 columns by 25 rows. It shows in the classic 16 colours, always as pixel art.</p>
      <p>Tick <b><i>Pixel art</i></b> for a small, blocky picture: the game then enlarges it with sharp edges instead of blurring it.</p>
      <p>A short line under the banner, or under the logo when there is no banner, says the server runs LazarusMUD. You can hide it.</p>
      <p>Animated Banner draws a word or a picture in moving symbols. Players see it move only on the sign-in page and the character list. Everywhere else, and on devices that reduce motion, they see a still picture of it.</p>
      <p>To choose the still, pause the preview at a moment you like. Press <b><i>Pick This Frame</i></b>, then <b><i>Use This Banner</i></b> to save it. <b><i>Stop Animating</i></b> saves at once and keeps the still as an ordinary banner.</p>
      <p>Effect adds light, flames or stars over the letters of any animated banner, including the LazarusMUD banner. It saves when you pick it. The preview plays it in the default skin's colours, and players see it in their own skin's colours.</p>
    </>,
    blank: <p>If no banner is set, players see the LazarusMUD logo.</p>,
  },
} satisfies Record<string, HelpEntry>;

interface BannerStatus { effect?: string; banner?: { width: number; height: number; pixelArt?: boolean; animated?: string } | null; poweredBy?: boolean }
const isBannerStatus: Guard<BannerStatus> = shape({
  effect: opt(isStr), banner: optNul(shape({ width: isNum, height: isNum, pixelArt: opt(isBool), animated: opt(isStr) })), poweredBy: opt(isBool),
});
/** engine adminCommands.ts `banner image`: `{ mime: null, base64: "" }` when no banner is stored. */
const isBannerImage = shape({ base64: isStr, mime: nul(isStr) });
const isAnsiPreview = shape({ base64: isStr, mime: isStr, width: isNum, height: isNum, cols: isNum, rows: isNum });
const isSystemName = shape({ name: opt(isStr) });
interface Pick { base64: string; ansi?: boolean; animated?: string; url: string; w: number; h: number }
interface Shot { url: string; w: number; h: number; pixel: boolean }
interface CodeReply { code: number; stdout: string; stderr: string }
const isCodeReply: Guard<CodeReply> = shape({ code: isNum, stdout: isStr, stderr: isStr });

const MB = 1024 * 1024;
const toBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const readBase64 = (blob: Blob) => new Promise<string>((ok, no) => {
  const rd = new FileReader();
  rd.onload = () => ok(String(rd.result).split(",")[1] ?? "");
  rd.onerror = no;
  rd.readAsDataURL(blob);
});
/** The game server's reply to /api/banner, or the plain-words error. */
function bannerReply(r: CodeReply, fallback: string): string {
  if (r.code === 2) throw new Error("The game server is older than this console and cannot change the banner. Update it on Server › Updates so they match.");
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || fallback).trim());
  return r.stdout;
}

export function SystemName() {
  const { data: st, error, reload, first } = useLoad(() => cliAs(isSystemName, "system-name"));
  const [name, setName] = useState("");
  const [state, setState] = useState<string>();
  const paint = (s: { name?: string }) => {
    setName(s.name || "");
    setState(s.name ? `Players see: ${s.name}` : "Not set. Players see the LazarusMUD name and logo.");
  };
  useEffect(() => { if (st) paint(st); }, [st]);
  return (
    <Card loading={first} title="System Name" help={help.systemName} about="system name" id="sn-card" hint="What players see your server called.">
      <ErrorLine text={error} />
      {!error && <p className="small muted">{state ?? "Loading…"}</p>}
      <Field label="System Name" htmlFor="sn-name" hint="Up to 40 characters.">
      <div className="actions">
        <TextInput id="sn-name" value={name} maxLength={40} /* cap: input server name length */ placeholder="Midnight Tavern" onChange={(e) => setName(e.target.value)} />
        <Button onClick={async () => {
          const t = name.trim();
          // the text is one argument (the CLI joins it back); empty = clear
          try { paint(await cliAs(isSystemName, "system-name", t || "clear")); toast(t ? "System Name saved." : "System Name cleared."); }
          catch (e) { toast(errText(e), true); void reload(); }
        }}>Save Name</Button>
      </div>
      </Field>
    </Card>
  );
}

const SOURCES: [string, string][] = [["text", "A word you type"], ...GLYPH_TEMPLATES.map(([k, l]): [string, string] => [k, l])];
const LOOKS: [string, string][] = GLYPH_LOOKS.map(([k, l]) => [k, l]);
/** The preview's renderer is a separate chunk of this page; it fails to load only when the page is out of date. */
export const PREVIEW_MISSING = "This console could not load the preview. Reload the page and try again.";
/** What each style looks like, in a few words, from its preset in web-client/src/brand/glyph/afterglyph.js (LOOK_PRESETS). */
export const LOOK_WORDS: Record<string, string> = {
  signal: "Coloured symbols with a glowing outline. The plain style.",
  terminal: "Green letters on an old screen, with scan lines.",
  matrix: "Green digits that rain down the picture.",
  amber: "Orange letters on a curved old screen.",
  blueprint: "Thin blue lines on a dark blue sheet.",
  halftone: "Grey dots, like a printed photo.",
  blocks: "Bright solid squares.",
  vapor: "Pink and purple letters on a curved screen.",
  glitch: "Neon colours that jump and split.",
  prism: "Rainbow colours that slowly shift.",
  thermal: "Dots in heat-camera colours.",
  gold: "Gold letters on a near-black background.",
  kaleido: "Neon colours mirrored four ways, like a kaleidoscope.",
  newsprint: "Dots on paper, like a newspaper photo.",
  typewriter: "Black letters on paper.",
};
const COLOURS: [string, string][] = [["", "Match the style"], ["night", "Night"], ["phosphor", "Phosphor"], ["amber", "Amber"], ["rose", "Rose"], ["mono", "Mono"],
  ["cyber", "Cyber"], ["vapor", "Vapor"], ["sunset", "Sunset"], ["ice", "Ice"], ["gold", "Gold"], ["forest", "Forest"], ["thermal", "Thermal"], ["blood", "Blood"]];

interface GlyphArt { start(): void; stop(): void; destroy(): void; snapshot(): Promise<Blob> }
interface GlyphMod { createGlyphArt(canvas: HTMLCanvasElement, o: { settings: Record<string, unknown> }): GlyphArt | null; encodeSettings(s: Record<string, unknown>): string }

/** Settings the renderer draws from the section's controls. */
export function animSettings(c: { source: string; text: string; look: string; colour: string; intro: boolean }): Record<string, unknown> {
  const o: Record<string, unknown> = c.source === "text" ? { _x: c.text.trim() || "LazarusMUD" } : { _t: c.source };
  o.look = c.look;
  if (c.colour) o.palette = c.colour;
  o.intro = c.intro;
  return o;
}
/** The controls a saved settings string (base64url JSON) sets, or null when it cannot be read. */
export function animControls(str: string): { source: string; text?: string; look: string; colour: string; intro: boolean } | null {
  let o: Record<string, unknown> | null;
  try { o = JSON.parse(new TextDecoder().decode(toBytes(str.replace(/-/g, "+").replace(/_/g, "/")))) as Record<string, unknown> | null; } catch { return null; }
  if (!o || typeof o !== "object") return null;
  const isWord = typeof o._t !== "string";
  return {
    source: isWord ? "text" : String(o._t),
    text: isWord && typeof o._x === "string" ? o._x : undefined,
    look: typeof o.look === "string" ? o.look : "signal",
    colour: typeof o.palette === "string" ? o.palette : "",
    intro: o.intro !== false,
  };
}

function Animated({ saved, effect, onPick, onStopped }: { saved?: string; effect?: string; onPick: (p: Pick) => void; onStopped: () => void }) {
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState<string>();
  const [source, setSource] = useState("text");
  const [text, setText] = useState("LazarusMUD");
  const [look, setLook] = useState("prism");
  const [colour, setColour] = useState("");
  const [intro, setIntro] = useState(true);
  const [paused, setPaused] = useState(false);
  const [run, setRun] = useState(0); // a new canvas each run: a WebGL canvas keeps its first context
  const mod = useRef<GlyphMod | null>(null);
  const art = useRef<GlyphArt | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const touched = useRef(false);
  const stop = () => { try { art.current?.destroy(); } catch { /* already gone */ } art.current = null; };
  const controls = { source, text, look, colour, intro };

  // load the saved animated banner's settings into the controls until the sysop touches them
  useEffect(() => {
    if (!saved || touched.current) return;
    const c = animControls(saved);
    if (!c) return;
    setSource(c.source);
    if (c.text !== undefined) setText(c.text);
    setLook(c.look); setColour(c.colour); setIntro(c.intro);
  }, [saved]);

  // (re)draw while the section is open, a moment after any control changes
  useEffect(() => {
    if (!open) { stop(); return; }
    const t = setTimeout(() => void (async () => {
      stop();
      try {
        mod.current ??= (await import("@lazarus/web-client/brand/glyph/afterglyph")) as GlyphMod;
      } catch { setOff(PREVIEW_MISSING); return; }
      setRun((n) => n + 1);
    })(), 300);
    return () => clearTimeout(t);
  }, [open, source, text, look, colour, intro]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!run || !open || !mod.current || !canvas.current) return;
    art.current = mod.current.createGlyphArt(canvas.current, { settings: animSettings(controls) });
    if (!art.current) { setOff("This browser cannot draw the preview, because it needs WebGL 2."); return; }
    setPaused(false);
    art.current.start();
    return stop;
  }, [run]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const vis = () => { if (!art.current || paused) return; if (document.hidden) art.current.stop(); else art.current.start(); };
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
  }, [paused]);
  useEffect(() => stop, []);
  // The chosen Effect plays over the preview with the players' own effect code; a new canvas (run) or a new Effect restarts it.
  const fxCanvas = useRef<HTMLCanvasElement>(null);
  const [reduced, setReduced] = useState(reducedMotionNow);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const fxOn = effectLayerOn(effect, reduced);
  useEffect(() => {
    if (!run || !open || !fxOn || !canvas.current || !fxCanvas.current) return;
    return startPreviewEffect(canvas.current, fxCanvas.current, effect, reduced);
  }, [run, open, effect, fxOn]); // eslint-disable-line react-hooks/exhaustive-deps

  const touch = <T,>(set: (v: T) => void) => (v: T) => { touched.current = true; set(v); };
  const useFrame = async () => {
    if (!art.current || !mod.current) return;
    const settings = animSettings(controls);
    if (source === "text" && !text.trim()) { toast("Type the word to draw.", true); return; }
    try {
      let blob: Blob | null = await art.current.snapshot();
      // The banner can be at most 1 MB: a busy frame goes as WebP, which keeps the clear background.
      if (blob.size > MB) blob = await new Promise<Blob | null>((ok) => canvas.current!.toBlob(ok, "image/webp", 0.9));
      if (!blob || blob.size > MB) throw new Error("That frame is too detailed to store. Try another frame or a lower density.");
      toast("Frame picked. Press Use This Banner at the top of the card to save it.");
      onPick({ base64: await readBase64(blob), animated: mod.current.encodeSettings(settings), url: URL.createObjectURL(blob), w: canvas.current!.width, h: canvas.current!.height });
    } catch (e) { toast(errText(e) || "The preview could not save a frame.", true); }
  };
  return (
    <details className="bn-an" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Animated Banner</summary>
      {off && <p className="small muted">{off}</p>}
      <p className="small muted">The preview changes as you pick, so try each choice. Pause on a frame you like and press Pick This Frame, which saves nothing yet, then press Use This Banner, at the top of the card, to save it.</p>
      <Field label="Subject" htmlFor="bn-an-source" hint="A word you type, or one of the ready-made pictures.">
        <Select id="bn-an-source" value={source} onChange={(e) => touch(setSource)(e.target.value)}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
      </Field>
      {source === "text" && (
        <Field label="Word" htmlFor="bn-an-word" hint="Up to 40 characters. Blank draws LazarusMUD.">
          <TextInput id="bn-an-word" value={text} maxLength={40} /* cap: input banner word length */ placeholder="LazarusMUD" onChange={(e) => touch(setText)(e.target.value)} />
        </Field>
      )}
      <Field label="Style" htmlFor="bn-an-look" hint={LOOK_WORDS[look] ?? "Each style draws with its own symbols and effects. The preview shows each one."}>
        <Select id="bn-an-look" value={look} onChange={(e) => touch(setLook)(e.target.value)}>{LOOKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
      </Field>
      <Field label="Palette" htmlFor="bn-an-colour" hint="The colours the banner uses. With Match the style, it uses the palette made for that style.">
        <Select id="bn-an-colour" value={colour} onChange={(e) => touch(setColour)(e.target.value)}>{COLOURS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
      </Field>
      <div className="row"><label><input type="checkbox" checked={intro} onChange={(e) => touch(setIntro)(e.target.checked)} /> Play a short intro when the page opens: the picture draws itself in, then keeps moving</label></div>
      <div className="bn-an-stage bn-dark" data-effect={fxOn ? effect : undefined}>
        <canvas key={run} ref={canvas} aria-label="Preview of the animated banner" />
        {fxOn && <canvas key={`fx${run}-${effect}`} ref={fxCanvas} className="bn-an-fx" aria-hidden="true" />}
      </div>
      <div className="row">
        <Button onClick={() => setRun((n) => n + 1)}>Play from the Start</Button>
        <Button onClick={() => { if (!art.current) return; if (paused) art.current.start(); else art.current.stop(); setPaused(!paused); }}>{paused ? "Play" : "Pause"}</Button>
        <Button onClick={() => void useFrame()}>Pick This Frame</Button>
      </div>
      <div className="row">
        <Button disabled={!saved} onClick={async () => {
          try { await cli("banner", "animated", "off"); toast("The banner no longer moves, and players see its still."); onStopped(); }
          catch (e) { toast(errText(e), true); onStopped(); }
        }}>Stop Animating</Button>
        <span className="small muted">Saves at once. Players see the still, without movement.</span>
      </div>
    </details>
  );
}

/** Owner s630 (sysop-banner-animated-effects): the effects players can see over an animated banner (names mirror the engine's list). */
export const EFFECTS: ReadonlyArray<readonly [string, string, string]> = [
  ["none", "None", "The banner plays as it is."],
  ["spotlight-soft", "Spotlight, soft", "A soft band of light slides across the letters every few seconds."],
  ["spotlight-bold", "Spotlight, bold", "A brighter, wider band of light sweeps across the letters."],
  ["backlight-glow", "Backlight, slow glow", "A warm glow drifts through the letters from inside."],
  ["backlight-two", "Backlight, two colours", "Two glows in the skin's two accent colours drift through the letters."],
  ["flames-low", "Flames, low", "Low flames lick up inside the letters, with a few embers."],
  ["flames-tall", "Flames, tall", "Tall flames burn up through the letters, with rising sparks."],
  ["stars-glints", "Stars, glints", "Small glints flash on the letters, like light on metal."],
  ["stars-night", "Stars, night sky", "The letters darken and fill with twinkling stars. This changes the banner's look the most."],
];

export function Banner() {
  const [st, setSt] = useState<BannerStatus>();
  const [note, setNote] = useState("Loading…");
  const [noteBad, setNoteBad] = useState(false); // a failed read: the note shows as an error (console-failures-loud)
  const [shot, setShot] = useState<Shot | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [pixel, setPixel] = useState(false);
  const [powered, setPowered] = useState(true);
  const [effect, setEffect] = useState("none");
  const [busy, setBusy] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const urlRef = useRef<string | null>(null);
  const pickRef = useRef<Pick | null>(null);
  pickRef.current = pick;

  const paint = useCallback((s: BannerStatus) => {
    const b = s.banner;
    setSt(s);
    setPixel(!!b?.pixelArt);
    setPowered(s.poweredBy !== false);
    setEffect(EFFECTS.some(([v]) => v === s.effect) ? (s.effect as string) : "none");
    setNoteBad(false);
    setNote(!b ? "Not set. Players see the LazarusMUD logo." : b.animated ? "Players see your animated banner. The pictures below show its still picture on dark and light pages, on a computer and a phone." : `Players see your banner, ${b.width} by ${b.height} pixels.`);
  }, []);
  const load = useCallback(async () => {
    try {
      const s = await cliAs(isBannerStatus, "banner", "status");
      paint(s);
      if (pickRef.current) return;
      if (!s.banner) { setShot(null); return; }
      const im = await cliAs(isBannerImage, "banner", "image");
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = URL.createObjectURL(new Blob([toBytes(im.base64) as BlobPart], { type: im.mime ?? "" }));
      setShot({ url: urlRef.current, w: s.banner.width, h: s.banner.height, pixel: !!s.banner.pixelArt });
    } catch (e) { setNote(errText(e)); setNoteBad(true); }
  }, [paint]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const onFile = (f: File | undefined) => {
    // Cleared at once so picking the same file again (after a refusal) fires change again.
    setFileKey((k) => k + 1);
    setPick(null);
    if (!f) return;
    if (f.size > MB) { toast("The image can be at most 1 MB.", true); return; }
    if (/\.ans$/i.test(f.name)) { void ansi(f); return; }
    const url = URL.createObjectURL(f);
    const probe = new Image();
    probe.onload = () => {
      void readBase64(f).then((base64) => {
        setPick({ base64, url, w: probe.naturalWidth, h: probe.naturalHeight });
        setShot({ url, w: probe.naturalWidth, h: probe.naturalHeight, pixel });
        setNoteBad(false); setNote(`Preview of ${f.name} (${probe.naturalWidth} x ${probe.naturalHeight} pixels). Press Use This Banner to show it to players.`);
      });
    };
    probe.onerror = () => toast("That file is not an image the console can show.", true);
    probe.src = url;
  };
  // A .ANS file is drawn by the game server (`banner preview-ansi`), so the preview is the exact picture players will see.
  const ansi = async (f: File) => {
    try {
      const base64 = await readBase64(f);
      const im = parsedAs(bannerReply(await api(isCodeReply, "/api/banner", { ansi: base64, preview: true }), "The game server could not read that file."), isAnsiPreview, "banner preview-ansi");
      if (!im) throw new Error(replyError("banner preview-ansi"));
      const url = URL.createObjectURL(new Blob([toBytes(im.base64) as BlobPart], { type: im.mime ?? "" }));
      setPick({ base64, ansi: true, url, w: im.width, h: im.height });
      setShot({ url, w: im.width, h: im.height, pixel: true });
      setNoteBad(false); setNote(`Preview of ${f.name} (${im.cols} columns by ${im.rows} rows). Press Use This Banner to show it to players.`);
    } catch (e) { toast(errText(e), true); }
  };
  const upload = async () => {
    if (!pick) return;
    setBusy(true);
    try {
      bannerReply(await api(isCodeReply, "/api/banner", pick.ansi ? { ansi: pick.base64 } : pick.animated ? { image: pick.base64, animated: pick.animated } : { image: pick.base64 }), "The upload failed. Check Logs.");
      const animated = !!pick.animated;
      setPick(null);
      setFileKey((k) => k + 1);
      toast(animated ? "Animated banner saved. The sign-in page shows it within a minute." : "Banner saved. The sign-in page shows it within a minute.");
    } catch (e) { toast(errText(e), true); setBusy(false); return; }
    setBusy(false);
    void load();
  };
  const run = async (args: string[], done?: string) => {
    try { paint(await cliAs(isBannerStatus, ...(args as [string, ...string[]]))); if (done) toast(done); } catch (e) { toast(errText(e), true); void load(); }
  };
  return (
    <Card loading={!st && note === "Loading…"} title="Banner" help={help.banner} about="the banner" id="bn-card" hint="The picture players see on the sign-in page and the character list.">
      <p className={noteBad ? "bad small" : "small muted"} role={noteBad ? "alert" : undefined}>{note}</p>
      {shot && (
        <div className="bn-preview">
          <p className="small muted">On a computer</p>
          <div className="bn-frames">
            {(["bn-dark", "bn-light"] as const).map((t) => <div key={t} className={`bn-frame bn-desk ${t}`}><img alt="" src={shot.url} width={shot.w} height={shot.h} className={pixel ? "bn-pixel" : undefined} /></div>)}
          </div>
          <p className="small muted">On a phone</p>
          <div className="bn-frames">
            {(["bn-dark", "bn-light"] as const).map((t) => <div key={t} className={`bn-frame bn-phone ${t}`}><img alt="" src={shot.url} width={shot.w} height={shot.h} className={pixel ? "bn-pixel" : undefined} /></div>)}
          </div>
        </div>
      )}
      <Field label="Banner File" htmlFor="bn-file" hint="Upload from this device: a PNG, JPG, WebP, or GIF picture up to 1 MB and 1440 by 480 pixels, or an ANSI art .ANS file up to 80 by 25.">
        <input key={fileKey} id="bn-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,.ans" onChange={(e) => onFile(e.target.files?.[0])} />
      </Field>
      <div className="row">
        <Button kind="primary" disabled={!pick || busy} onClick={() => void upload()}>Use This Banner</Button>
        <Button disabled={!st?.banner} onClick={async () => {
          try { paint(await cliAs(isBannerStatus, "banner", "clear")); setPick(null); setShot(null); toast("Banner removed. Players see the LazarusMUD logo."); }
          catch (e) { toast(errText(e), true); void load(); }
        }}>Remove Banner</Button>
      </div>
      <div className="row">
        <label><input type="checkbox" checked={pixel} onChange={(e) => { setPixel(e.target.checked); void run(["banner", "pixel-art", e.target.checked ? "on" : "off"]); }} /> Pixel art</label>
        <label><input type="checkbox" checked={powered} onChange={(e) => {
          setPowered(e.target.checked);
          void run(["banner", "powered-by", e.target.checked ? "on" : "off"], e.target.checked ? "The LazarusMUD line shows under the banner." : "The LazarusMUD line is hidden.");
        }} /> Show the LazarusMUD line under it</label>
      </div>
      <Field label="Effect" htmlFor="bn-effect" hint={`${EFFECTS.find(([v]) => v === effect)?.[2] ?? ""} It plays on any animated banner, including the LazarusMUD banner. The preview below plays it in the default skin's colours; players see it in their own skin's colours. Players whose device is set to reduce motion see the still picture.`}>
        <Select id="bn-effect" value={effect} onChange={(e) => {
          const v = e.target.value;
          setEffect(v);
          void run(["banner", "effect", v], v === "none" ? "The effect is off." : "The effect is set. The sign-in page shows it within a minute.");
        }}>{EFFECTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
      </Field>
      <Animated saved={st?.banner?.animated} effect={effect}
        onStopped={() => void load()}
        onPick={(p) => {
          setPick(p);
          setFileKey((k) => k + 1);
          setShot({ url: p.url, w: p.w, h: p.h, pixel: false });
          setNoteBad(false); setNote("Preview of the still. Press Use This Banner to show the animated banner to players.");
        }} />
    </Card>
  );
}
