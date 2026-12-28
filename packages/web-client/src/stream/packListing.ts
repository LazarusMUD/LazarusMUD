import type { GameState } from "@lazarus/automation/model/stream/game-state";

/**
 * SYS-platform-beta/key-editor-pack-silent: what the lists of carried items read (the key editor's Items, Give, the Automation
 * pickers): the engine's `pack` frame, else the last `i` typed. Each of them asks for a fresh frame as it opens (`useQuery`
 * "pack"), so the frame is the newer of the two. `seen` is false before either. Runs and the hang-up watch keep to
 * `state.inventory`: the last `i`, the frame a run's own silent read got (automation-inventory-silent), or the one the stream asked for itself when a light went out or was missing in the dark
 * (streamCore.ts `askPack`, SYS-platform-beta/loop-waits-in-the-dark). A frame a screen asked for doesn't touch it.
 */
export function packListing(state: Pick<GameState, "pack" | "inventory" | "inventorySeen">): { items: readonly { name: string; slot: string | null }[]; seen: boolean } {
  return state.pack ? { items: state.pack.items, seen: true } : { items: state.inventory, seen: state.inventorySeen > 0 };
}
