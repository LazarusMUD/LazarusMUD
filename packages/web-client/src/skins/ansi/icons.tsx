import { iconSet } from "../iconPaths.js";

/**
 * ANSI Revival's icons: square caps and mitred joins, closer to a text-mode glyph. Mockup v2 hides
 * them on the action buttons (the label is the button), so only the sigil shows by default.
 */
export const ansiIcons = iconSet({ width: 2, cap: "square", join: "miter" });
