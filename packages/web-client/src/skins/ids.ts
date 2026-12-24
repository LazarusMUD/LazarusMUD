/**
 * The launch skin ids, without their CSS, so Node-side tests can import them. `ironbound` is the
 * default and the parity reference (client-ui-spec §8.2). `skins/index.ts` checks it matches SKINS.
 */
export const SKIN_IDS = ["ironbound", "ansi", "hud"] as const;
export const REFERENCE_SKIN = "ironbound";

/**
 * Each skin's terminal font size and cell width per px of size (measured in chromium s320), CSS-free so the layout
 * e2e can size the terminal box as `desktopWidths()` does. VT323 (ansi) is narrow: 8px a cell at 20px.
 */
export const TERMINAL_FONTS: Readonly<Record<(typeof SKIN_IDS)[number], { size: number; cellEm: number }>> = {
  ironbound: { size: 15, cellEm: 0.6017 },
  ansi: { size: 20, cellEm: 0.4 },
  hud: { size: 14, cellEm: 0.6018 },
};

/** Each skin's text row pitch in a side panel (row + 3px gap, measured s321), for the panels' min/max rows (`layout/registry.ts` SIZING). */
export const ROW_PITCH: Readonly<Record<(typeof SKIN_IDS)[number], number>> = {
  ironbound: 18.5,
  hud: 23.5,
  ansi: 21,
};
