import type { ManualSection } from "./types.js";
import { WORDS } from "./words.js";
import { GETTING_STARTED } from "./gettingStarted.js";
import { THE_SCREEN } from "./theScreen.js";
import { CONTROLS } from "./controls.js";
import { MAP_AND_TRAVEL } from "./mapAndTravel.js";
import { PATHS_AND_LOOPS } from "./pathsAndLoops.js";
import { AUTO_COMBAT } from "./autoCombat.js";
import { PARTY } from "./party.js";
import { AVATARS } from "./avatars.js";
import { SETTINGS_AND_DEVICES } from "./settingsAndDevices.js";
import { ACCOUNT } from "./account.js";
import { DEATH } from "./death.js";
import { MESSAGES } from "./messages.js";
import { DIFFERENCES_SECTION } from "./differences.js";
import { CREDITS } from "./credits.js";
import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";

/**
 * The manual's sections in reading order. Every planned section (mmud/docs/ideas/client-manual.md) is written and traced.
 */
export const MANUAL_SECTIONS: readonly ManualSection[] = [
  GETTING_STARTED, THE_SCREEN, CONTROLS, MAP_AND_TRAVEL, PATHS_AND_LOOPS, AUTO_COMBAT, PARTY, ...(AVATARS_AVAILABLE ? [AVATARS] : []), // avatars parked, owner s869
  SETTINGS_AND_DEVICES, ACCOUNT, DEATH, MESSAGES, CREDITS, DIFFERENCES_SECTION, WORDS,
];

/** Every section the plan has (mmud/docs/ideas/client-manual.md), written or not: links may name only these. */
export const MANUAL_PLAN_IDS: readonly string[] = [
  "getting-started", "the-screen", "controls", "map-and-travel", "paths-and-loops", "auto-combat", "party", "avatars",
  "settings-and-devices", "account", "death", "messages", "credits", "differences", "words",
];

export function manualSection(id: string): ManualSection | undefined {
  return MANUAL_SECTIONS.find((s) => s.id === id);
}

export type { ManualBlock, ManualContext, ManualSection } from "./types.js";
