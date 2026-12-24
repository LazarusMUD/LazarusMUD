import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { loadGameData, useGameDataVersion } from "../../../gameData.js";
import { areaOf, useRoomAreas } from "../../../nav/areaLabels.js";
import type { CSSProperties, ReactNode } from "react";
import { FRAME_SLICE, KEY_PX, TOKEN_SIZE, frameSrc, keyIcon, tokenArt, tokenKindOf, type TokenKind } from "./chrome.js";
import { ICON_PX, tabIcon, type TabLeaf } from "./icons.js";
import { PLATE_SIZES, TABLE_PATH, platesFor, type PlateTable } from "./plates.js";
import { useEscapeLayer } from "../../../components/escapeLayer.js";
import "./art.css";

/**
 * SYS-platform-beta/vellum-art-plates: the Place leaf's picture and the tab tiles, as components. The rules are in
 * `plates.ts` and `icons.ts`; nothing here runs per tick (a picture changes when the area does).
 */

const NO_TABLE: PlateTable = { areas: {} };

/** The local area table, fetched once per data version; empty when the sysop has built no area pictures. */
export function usePlateTable(): PlateTable {
  const [table, setTable] = useState<PlateTable>(NO_TABLE);
  const dataVersion = useGameDataVersion();
  useEffect(() => {
    let live = true;
    loadGameData<PlateTable>(TABLE_PATH, NO_TABLE).then((t) => live && setTable(t?.areas ? t : NO_TABLE));
    return () => { live = false; };
  }, [dataVersion]);
  return table;
}

const [FULL, PHONE] = PLATE_SIZES;

/**
 * The picture for a room: its special place's when `mark` names one, else its area's. Decoration: the area's name is already on the leaf, so the image has no alt text. A file that
 * does not load gives way to the next choice (the kind's picture), then to nothing; the leaf never shows a broken image.
 */
export function Plate({ area, table, mark, dark, overlay }: { area: string | null | undefined; table?: PlateTable | null; mark?: string | null; dark?: boolean; overlay?: ReactNode }) {
  const choices = platesFor(area, table, mark);
  const [failed, setFailed] = useState<{ key: string; n: number }>({ key: "", n: 0 });
  const key = `${mark ?? ""}|${area ?? ""}`;
  const n = failed.key === key ? failed.n : 0;
  const ref = choices[n];
  if (!ref) return null;
  const picture = (
    <picture className="vl-plate" data-from={ref.from} data-kind={ref.kind ?? undefined}>
      <source media={`(max-width: ${PHONE.width}px)`} srcSet={ref.small} type="image/webp" />
      <img src={ref.src} alt="" width={FULL.width} height={FULL.height} decoding="async" draggable={false} onError={() => setFailed({ key, n: n + 1 })} />
    </picture>
  );
  // V's hook-in (s780): the drawn frame goes round a picture that is there, never round an empty space.
  // `overlay` (the Place markers) sits over the picture, never without one.
  const body = overlay ? <div className="vl-plate-box">{picture}{overlay}</div> : picture;
  return dark === undefined ? body : <PictureFrame dark={dark} className="vl-plate-frame">{body}</PictureFrame>;
}

/**
 * The Place leaf's picture for the room the character stands in (`state.currentRoomId`). `mark` is that room's map mark
 * (`roomMarkOf(roomTracker, here)`, modules/controls.tsx): a shop, bank, trainer, healer's temple or town square shows its own
 * picture; any other room shows its area's.
 */
export function PlacePlate({ here, mark, dark, overlay }: { here: string | null | undefined; mark?: string | null; dark?: boolean; overlay?: ReactNode }) {
  const roomAreas = useRoomAreas();
  const table = usePlateTable();
  return <Plate area={here ? areaOf(roomAreas, here) : null} table={table} mark={mark} dark={dark} overlay={overlay} />;
}

/** A tab's painted tile: pewter on the standard page, chalk on Slate and Dark. Decoration beside the tab's name; nothing for a leaf with no drawing. */
export function TabIcon({ leaf, dark }: { leaf: TabLeaf; dark: boolean }) {
  const src = tabIcon(leaf, dark);
  return src ? <img className="vl-tabicon" src={src} alt="" width={ICON_PX} height={ICON_PX} decoding="async" draggable={false} /> : null;
}

/**
 * The drawn frame round a picture: pewter on the standard page, chalk on Slate and Dark. A nine-slice border, so it fits any
 * size; its width is `--vl-frame` (default 12px). The child fills the opening.
 */
export function PictureFrame({ dark, children, className }: { dark: boolean; children?: ReactNode; className?: string }) {
  const style: CSSProperties = { borderImageSource: `url(${frameSrc(dark)})`, borderImageSlice: FRAME_SLICE };
  return <div className={className ? `vl-frame ${className}` : "vl-frame"} style={style}>{children}</div>;
}

/** A key's painting with its rim. Decoration: the key carries its own name. Nothing for a key with no drawing. Size: `--vl-keyicon` (default 36px). */
export function KeyIcon({ name, dark }: { name: string; dark: boolean }) {
  const src = keyIcon(name, dark);
  return src ? <img className="vl-keyicon" src={src} alt="" width={KEY_PX} height={KEY_PX} decoding="async" draggable={false} /> : null;
}

/** The token beside a name: a ringed shield or round. Decoration: the name is written next to it. Width: `--vl-token` (default 30px). */
export function Token({ kind, dark }: { kind: TokenKind; dark: boolean }) {
  return <img className="vl-token" src={tokenArt(kind, dark)} alt="" width={TOKEN_SIZE.width} height={TOKEN_SIZE.height} decoding="async" draggable={false} />;
}

/**
 * The book's name tokens (V's hook-in, s780): the book provides its page colour, so a name list shared with the other
 * interfaces (Here) draws a token beside each name only inside the book. `null` outside it: no token.
 */
export const BookTokens = createContext<boolean | null>(null);

/** What the keeper mark means, by the place's map mark (owner s863: the mark gets a tooltip). Only the kinds `keeperMark` draws. */
export const KEEPER_TIPS: Record<"shop" | "bank" | "trainer", string> = {
  shop: "Shop: buy and sell",
  bank: "Bank: deposit and withdraw",
  trainer: "Training hall: train here",
};

/**
 * The keeper mark beside the place name (place.ts `keeperMark`): the place's, drawn as the keeper token. Its meaning shows on
 * hover (title) and on a tap or click (a small bubble under it), so a phone, with no hover, reads it too. A second tap, Escape
 * (the app's one Esc rule) or a press anywhere else closes the bubble.
 */
export function KeeperMark({ dark, kind }: { dark: boolean; kind: keyof typeof KEEPER_TIPS }) {
  const [open, setOpen] = useState(false);
  const tip = KEEPER_TIPS[kind];
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!(e.target instanceof Node) || !(e.target as Element).closest?.(".vl-keeper")) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  useEscapeLayer(() => setOpen(false), { open, focus: false }); // Esc: the app's one rule (components/escapeLayer.ts)
  useEffect(() => setOpen(false), [kind]);
  // Keep the bubble on screen wherever the mark sits (head, place heading, the sideways command line): open upward when there
  // is no room below, and slide it back inside the screen's sides. Measured once per opening, never per tick.
  const tipRef = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<{ up: boolean; dx: number }>({ up: false, dx: 0 });
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!open || !el) { setPlace({ up: false, dx: 0 }); return; }
    const vw = window.visualViewport?.width ?? window.innerWidth, vh = window.visualViewport?.height ?? window.innerHeight;
    const margin = 8; // cap: screen  the gap kept between the bubble and the screen's edge
    const r = el.getBoundingClientRect();
    const up = r.bottom > vh - margin;
    const dx = r.right > vw - margin ? vw - margin - r.right : r.left < margin ? margin - r.left : 0;
    setPlace({ up, dx });
  }, [open]);
  return (
    <button type="button" className="vl-keeper" title={tip} aria-label={tip} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      <Token kind="keeper" dark={dark} />
      {open && (
        <span ref={tipRef} className="vl-keeper-tip" role="tooltip" data-up={place.up ? "1" : undefined}
          style={{ "--tip-dx": `${place.dx}px` } as CSSProperties}>{tip}</span>
      )}
    </button>
  );
}

/**
 * A name's token inside the book, else nothing. `cls` is the class the game printed for that name (`par`); a stranger's class
 * is never guessed, so anyone not in the party gets the plain shield, a creature the round token.
 */
export function NameToken({ cls, creature = false }: { cls?: string | null; creature?: boolean }) {
  const dark = useContext(BookTokens);
  return dark === null ? null : <Token kind={tokenKindOf(cls, creature)} dark={dark} />;
}
