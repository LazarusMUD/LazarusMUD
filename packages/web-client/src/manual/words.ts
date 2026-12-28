import type { ManualSection } from "./types.js";

/** Section 13: the glossary, moved here from the Help overview (its traces stay with `CLIENT_WORDS`, ClientWords.tsx). */
export const WORDS: ManualSection = {
  id: "words",
  title: "Words",
  summary: "What the words this app uses mean.",
  blocks: () => [
    { kind: "p", text: "These are the app's own words. The game's words are in the game's Help." },
    { kind: "words" },
  ],
};
