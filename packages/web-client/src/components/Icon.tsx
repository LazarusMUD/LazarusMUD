/**
 * The one shared icon set (project rule: every UI icon is an inline SVG, never an emoji or a text symbol).
 * 24 viewBox, stroke `currentColor`, so an icon takes the colour of its button. Decorative: the button around it
 * carries the accessible name (`aria-label`), so the SVG is `aria-hidden`.
 */
const PATHS = {
  bank: <path d="M3 10 12 4l9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />,
  shop: <path d="M6 8h12l-1 12H7L6 8Zm3 0a3 3 0 0 1 6 0" />,
  trainer: <path d="m2 9 10-5 10 5-10 5L2 9Zm5 3v5c2 2 8 2 10 0v-5" />,
  temple: <path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7V3Z" />,
  guild: <><path d="m4 20 10-10M14 10l4-6 2 2-6 4m-9 10-2-2 3-1 1 3" /><path d="m4 4 4 0 8 8" /></>,
  square: <path d="M12 3c3 4 6 6 6 10a6 6 0 0 1-12 0c0-4 3-6 6-10Z" />,
  loop: <path d="M20 12a8 8 0 1 1-2.5-5.8M20 4v5h-5" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  /** The large map's turn keys (s748: icons, not ⟲ ⟳ text). */
  turnLeft: <><path d="M5.5 9A7.5 7.5 0 1 1 4.6 14" /><path d="M5 4v5h5" /></>,
  turnRight: <><path d="M18.5 9A7.5 7.5 0 1 0 19.4 14" /><path d="M19 4v5h-5" /></>,
  pin: <path d="M9 3h6l-1 6 3 3H7l3-3-1-6ZM12 12v9" />,
  spark: <path d="M12 3c.8 5 4 8.2 9 9-5 .8-8.2 4-9 9-.8-5-4-8.2-9-9 5-.8 8.2-4 9-9Z" />,
  chev: <path d="m9 6 6 6-6 6" />,
  other: <circle cx="12" cy="12" r="3" />,
  skull: <path d="M12 3a8 8 0 0 0-5 14v3h10v-3a8 8 0 0 0-5-14ZM9 12v.01M15 12v.01M10 20v-3m4 3v-3" />,
  up: <path d="M12 19V5m-6 6 6-6 6 6" />,
  down: <path d="M12 5v14m-6-6 6 6 6-6" />,
  left: <path d="M19 12H5m6-6-6 6 6 6" />,
  right: <path d="M5 12h14m-6-6 6 6-6 6" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  person: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5c.6-3.6 3.6-5.5 7.5-5.5s6.9 1.9 7.5 5.5" /></>,
  /** A drag handle (Settings → Actions rows). */
  grip: <><circle cx="9" cy="6" r="1" /><circle cx="15" cy="6" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="9" cy="18" r="1" /><circle cx="15" cy="18" r="1" /></>,
  target: <><circle cx="12" cy="12" r="3" /><path d="M12 3v4m0 10v4M3 12h4m10 0h4" /></>,
  warn: <path d="M12 4 2.5 20h19L12 4Zm0 6v4m0 3v.01" />,
  play: <path d="M7 5v14l12-7L7 5Z" />,
  dot: <circle cx="12" cy="12" r="5" fill="currentColor" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  /** The top bar's text buttons (ux-hud-topbar-text-buttons, canvas Modern- and Ironbound-Game). */
  message: <path d="M4 5h16v11H9l-5 4z" />,
  bell: <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2Zm4 4a2 2 0 0 0 4 0" />,
  people: <><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.8-3.4 3.2-5 6-5s5.2 1.6 6 5M16 5.5a3 3 0 0 1 0 5.6M18 14c1.6.7 2.6 2.3 3 5" /></>,
  signpost: <path d="M12 3v18M12 5h7l2 2.5-2 2.5h-7M12 12H5l-2 2.5L5 17h7" />,
  sword: <><path d="M14.5 4H20v5.5L10 19.5 4.5 14z" /><path d="M4 20l3-3M7.5 13.5l3 3" /></>,
  leave: <path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10" />,
  /** The game menu's rows (ux-menu-row-icons, canvas Modern-Game): Settings, Manual, Report a bug, Reload the app. */
  sliders: <path d="M4 7h10M18 7h2M4 17h4M12 17h8M14 4v6M8 14v6" />,
  book: <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM19 19v2H6" />,
  search: <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5 20 20" />,
  bug: <path d="M8 9a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0zM12 9v10M4 13h4M16 13h4" />,
  reload: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />,
  /** Save a file (Save Game Text): an arrow down onto a line. */
  save: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  /** A pop-up menu's chevron (Start From, Copy From…). */
  chevDown: <path d="m6 9 6 6 6-6" />,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`icon${className ? ` ${className}` : ""}`} viewBox="0 0 24 24" width={size} height={size} fill="none"
      stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
