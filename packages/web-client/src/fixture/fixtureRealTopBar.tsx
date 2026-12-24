import { createRef } from "react";
import { Icon } from "../components/Icon.js";
import { topBarParts, type TopBarInputs } from "../pages/characterView/topBar.js";
import { routeOpeners } from "../interface/settingsPlaces.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { fixtureTravelOf } from "./travelStub.js";

const noop = () => {};

/**
 * `topbar=real` (SYS-platform-beta/parity-matrix-rig-followups A1): the client's own top-bar wiring (characterView/topBar.tsx
 * `topBarParts`, as CharacterView calls it) with no-op handlers, in place of the fixture's stand-ins (FixtureBar, the book's
 * Travel / Auto-Combat / Buffs buttons). The parity matrix reads the top bar from here, so a difference it lists there is the
 * real client's, not the fixture's. Auto-Combat is on; no buff rule, so Buffs is hidden in every layout, as for a character
 * without a castable buff (the same `hasCastableBuff` gate everywhere).
 */
export function fixtureRealTopBar(state: GameState, opts: { phone: boolean; lazarus: boolean; book: boolean; chars?: boolean }) {
  const { phone, lazarus, book, chars } = opts;
  // `bar=chars`: three characters on, so the head carries TerminalPage's Characters (3) button (its word kept in the book's head)
  const charactersButton = chars ? (
    <button type="button" className="tbtn tb-chars" aria-haspopup="dialog" aria-label="Characters (3)">
      <Icon name="people" size={16} className="tb-ico" />
      <span className="tb-word">Characters</span> (3)
    </button>
  ) : null;
  const stub = { open: noop, show: noop, close: noop } as unknown;
  const inputs: TopBarInputs = {
    connected: true,
    travel: fixtureTravelOf({ status: null, offline: { status: null } }),
    autoCombat: { on: true, status: null, start: noop, stop: noop, dismissStatus: noop, userCommand: noop } as unknown as TopBarInputs["autoCombat"],
    buffProfile: { buffs: [], buffsMode: "on" } as unknown as TopBarInputs["buffProfile"],
    setBuffProfile: noop as TopBarInputs["setBuffProfile"],
    gameState: state,
    leaveRealm: noop,
    commandInputRef: createRef<HTMLInputElement>(),
    help: stub as TopBarInputs["help"],
    // as CharacterView builds them: Controls is a computer-only window
    openers: routeOpeners(lazarus, noop, { automation: noop, actions: noop, keys: phone ? undefined : noop }) as TopBarInputs["openers"],
    rawMode: false,
    setRawMode: noop,
    phone,
    book,
    layoutUnlocked: false,
    setLayoutUnlocked: noop,
    chatShown: false,
    setChatShown: noop,
    ignore: { names: [], error: null, ready: true, add: noop, remove: noop, clearError: noop },
    manual: stub as TopBarInputs["manual"],
    startTour: noop,
    lazarus,
    saveGameText: noop,
    screens: stub as TopBarInputs["screens"],
    setContacting: noop,
    unreadReplies: 0,
    setReporting: noop,
    characterChips: null,
    charactersButton,
    queryDeaths: noop,
    setAutomateOpen: noop,
  };
  return topBarParts(inputs);
}
