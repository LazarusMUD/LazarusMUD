import type { ManualSection } from "./types.js";

/**
 * Section 11 of the client manual (SYS-platform-beta/client-manual). This describes what the client shows and offers. The
 * game's own Help covers what death does to a character. Every claim, and the code that does it:
 * - The death sheet (the character-is-gone notice) with the one button Back to characters; the text stays readable behind it;
 *   nothing else dismisses it; commands do not reach the server while it is open: components/DeathSheet.tsx, shown when the
 *   server sends `characterLost` (stream/useStreamTap.ts, `transcriptHold`; pages/CharacterView.tsx `userCommand` guard).
 * - Back to characters clears the transcript and returns to the list with the same notice as its heading:
 *   CharacterView.tsx (`backToLobby("death")`), pages/LobbyScreen.tsx `lobbyHeading`. The slot is shown empty with a note:
 *   LobbyScreen.tsx `renderRow` (`c.retained`).
 * - The look after a respawn (SYS-platform-beta/client-respawn-auto-look, owner s561): the game shows no room there (F-068), so
 *   the client sends `look` once at the prompt after the respawn line; others in the room see the look: stream/streamCore.ts
 *   `respawnLook`, pages/CharacterView.tsx `respawnLookRef`. It is the only thing the client sends on its own after a death.
 * - A death with the character still playing: death/recovery.ts `useRecoveryDriver` writes a death marker (room, room name,
 *   gear seen at the last `i`) and adds the room to the danger list as "where you died" (nav/danger.ts, routes go round it).
 *   The gear snapshot is taken from each `i` listing while no death is waiting.
 * - On the Ground panel: "You died here" / "You died at <room>", Forget Death Spot (only removes the client's marker, per
 *   its title text), Pick Up All, Wear All (only when marker gear is carried unworn): modules/room.tsx `GroundModule`.
 *   Lines go one at a time and the buttons end with `i`: death/recovery.ts `RecoveryQueue`, `pickupCommands`,
 *   `wearCommands` (wield for weapon slots, wear otherwise).
 * - Travel: the Your Body group's "(your body)" destination ends one room short of the death room, and the route avoids
 *   it: components/TravelOverlay.tsx, nav/useTravel.ts `body`, death/recovery.ts `approachRooms`. Nothing walks into the
 *   death room.
 * - The marker and gear follow you to other devices: storage/serverSettings.ts `PARTS` ("death", "gear"). A new character
 *   made under the same name clears an old marker: death/recovery.ts `forgetDeath`.
 */
export const DEATH: ManualSection = {
  id: "death",
  title: "When a Character Dies",
  summary: "The death sheet, and the buttons that help you get your things back.",
  blocks: (ctx) => [
    { kind: "h", text: "The Death Sheet" },
    { kind: "p", text: "When your character is lost for good, a sheet says Your character is gone. Press Back to Characters to return to the list, where the slot shows as empty with a note on what it kept for your next character." },
    { kind: "h", text: "If Your Character Comes Back" },
    { kind: "p", text: "Some deaths leave the character in the game, in a room the game doesn't show you. If the client doesn't know the room yet, it looks once for you, so the map and the room fill in." },
    { kind: "p", text: "The client remembers where you died and the gear your last inventory (`i`) showed you wearing. Trips go around that room when they can." },
    { kind: "h", text: ctx.lazarus ? "On the Ground" : "On the Ground Panel" },
    ...(ctx.lazarus ? [{ kind: "p", text: "On the Ground is under the room on the Place leaf." } as const] : []),
    { kind: "list", items: [
      "A line tells you where you died.",
      "Pick Up All tries to pick up every item on the floor, and as many coins as you can carry.",
      "Wear All puts your old gear back on. It shows only when you carry some of it.",
      "Forget Death Spot removes the marker from the map.",
    ] },
    { kind: "h", text: "If Your Connection Drops" },
    { kind: "p", text: "If the game takes gear and Hits when your connection drops, the client marks the room, and the line says you hung up there. The same buttons help you get your gear back, and Forget Hang-Up Spot removes that marker." },
    { kind: "h", text: "Getting Back to the Place" },
    { kind: "p", text: "Open Travel and choose your body under Your Body. The trip stops one room short of the death room, so you decide whether to go in." },
    { kind: "see", id: "map-and-travel", text: "Map and Travel" },
    { kind: "p", text: "The death marker and remembered gear follow you to other devices." },
    { kind: "see", id: "settings-and-devices", text: "Settings and Devices" },
  ],
};
