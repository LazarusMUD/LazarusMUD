/**
 * The console's inline SVG icons (project rule: no emoji or text symbols as icons). Same shapes as the game client's
 * `components/Icon.tsx`; 24 viewBox, stroke `currentColor`, decorative (`aria-hidden`), so the control carries the name.
 */
const PATHS = {
  x: <path d="M6 6l12 12M18 6 6 18" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  dot: <circle cx="12" cy="12" r="5" fill="currentColor" />,
  up: <path d="M12 19V5m-6 6 6-6 6 6" />,
  down: <path d="M12 5v14m-6-6 6 6 6-6" />,
  warn: <path d="M12 4 2.5 20h19L12 4Zm0 6v4m0 3v.01" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  ring: <circle cx="12" cy="12" r="7" />,
  half: <><circle cx="12" cy="12" r="7" /><path d="M12 5a7 7 0 0 1 0 14Z" fill="currentColor" /></>,
  minus: <path d="M6 12h12" />,
  external: <path d="M14 4h6v6m0-6-9 9M18 14v5H5V6h5" />,
  search: <path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.6-1.9L20 20" />,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ verticalAlign: "-0.15em" }}>
      {PATHS[name]}
    </svg>
  );
}
