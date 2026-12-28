import { useContext, type ReactNode } from "react";
import { Glyph } from "./glyphs.js";
import type { GlyphId } from "./glyphIds.js";
import { BookTokens, KeyIcon } from "../vellum/art/VellumArt.js";
import { GLYPH_PAINTING } from "../vellum/art/chrome.js";

/**
 * A key's face: the effect-tinted tile with its glyph, or, inside the Vellum book, the key's painting
 * (SYS-platform-beta/vellum-painted-keys, owner s791 "painted ones for everything"). One face for the bar's keys, the drag
 * ghost and the Key Editor (its icon picker and preview), so a key looks the same wherever the player meets it. The effect
 * colour stays on the tile (`fx-<fx>` sets `--c`) for the lit ring and the who-tag.
 */
export function KeyFace({ glyph, fx, className, children }: { glyph: GlyphId; fx: string; className?: string; children?: ReactNode }) {
  const book = useContext(BookTokens);
  const paint = book !== null ? GLYPH_PAINTING[glyph] : undefined;
  const cls = ["lz-tile", paint ? "painted" : "", `fx-${fx}`, className ?? ""].filter(Boolean).join(" ");
  return (
    <span className={cls} data-glyph={glyph} aria-hidden="true">
      {paint ? <KeyIcon name={paint} dark={book!} /> : <Glyph id={glyph} className="lz-glyph" />}
      {children}
    </span>
  );
}
