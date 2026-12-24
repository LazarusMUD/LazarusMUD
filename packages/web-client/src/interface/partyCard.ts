import type { HoverCard } from "./hoverCard.js";

/** Where a party member stands toward your Help Target: theirs ("on", "away") or choosable ("can"); null = neither. */
export type PartyHelp = "on" | "away" | "can" | null;

/**
 * SYS-platform-beta/v15-party-row-help-target-longpress (filed U s756): a phone has no hover, so holding a party row shows
 * the words a desktop hover gives (the row's title): the full name, class, flags, and the Help Target line. The same card a
 * held Action Bar key shows (KeyCard.tsx). Only what the PARTY push and your own Help Target pick already say.
 */
export function partyCard(name: string, className: string, flags: string, help: PartyHelp): HoverCard {
  const rows: HoverCard["rows"] = [
    { k: "Class", v: className },
    { k: "Status", v: flags },
  ];
  if (help === "on") rows.push({ k: null, v: "Your Help Target" });
  else if (help === "away") rows.push({ k: null, v: "Your Help Target, not here", warn: true });
  else if (help === "can") rows.push({ k: null, v: "Tap: Set as Help Target" });
  return { title: name, rows };
}
